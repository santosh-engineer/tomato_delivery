import { createHash, randomUUID } from "node:crypto";
import type { DbPool } from "../../platform/db/pool.js";
import { withTransaction } from "../../platform/db/pool.js";
import { Errors } from "../../platform/errors/app-error.js";
import type { AuthUser } from "../../platform/auth/jwt.js";
import type { AppConfig } from "../../config.js";
import { OrdersRepo } from "../orders/orders.repo.js";
import { paiseToRupees } from "../orders/orders.service.js";
import { buildSignatureHeader, verifyWebhookSignature } from "./payments.signature.js";
import { paymentWebhookSchema } from "./payments.schema.js";

export class PaymentsService {
  constructor(
    private readonly pool: DbPool,
    private readonly ordersRepo: OrdersRepo,
    private readonly config: AppConfig
  ) {}

  async handleSignedWebhook(
    signatureHeader: string | undefined,
    rawBody: Buffer
  ): Promise<{ duplicate?: boolean; ok: boolean; order_id?: string; refund_required?: boolean }> {
    const verification = verifyWebhookSignature(
      this.config.WEBHOOK_SECRET,
      signatureHeader,
      rawBody
    );

    if (!verification.ok) {
      if (verification.reason === "STALE_TIMESTAMP") {
        throw Errors.validation("Webhook timestamp is outside the 300 second tolerance window");
      }
      throw Errors.invalidSignature("Missing or invalid X-Signature header");
    }

    let json: unknown;
    try {
      json = JSON.parse(rawBody.toString("utf8"));
    } catch {
      throw Errors.validation("Webhook body must be valid JSON");
    }

    const parsed = paymentWebhookSchema.safeParse(json);
    if (!parsed.success) {
      throw Errors.validation(
        "Invalid payment webhook payload",
        parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }))
      );
    }

    const payload = parsed.data;
    const payloadHash = createHash("sha256").update(rawBody).digest("hex");
    const amountPaise = Math.round(payload.data.amount * 100);

    return withTransaction(this.pool, async (client) => {
      const insertEvent = await client.query<{ id: string }>(
        `INSERT INTO webhook_events (id, payload_hash)
         VALUES ($1, $2)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [payload.id, payloadHash]
      );

      if (insertEvent.rowCount === 0) {
        return { ok: true, duplicate: true };
      }

      const order = await this.ordersRepo.findByIdForUpdate(client, payload.data.order_id);
      if (!order) {
        throw Errors.notFound("Order not found for payment webhook");
      }

      if (amountPaise !== order.total_paise) {
        throw Errors.conflict(
          "AMOUNT_MISMATCH",
          `Payment amount (${paiseToRupees(amountPaise)}) does not match order total (${paiseToRupees(order.total_paise)})`
        );
      }

      const isCancelled = order.status === "CANCELLED";
      await client.query(
        `UPDATE orders
         SET paid_at = COALESCE(paid_at, now()),
             refund_required = refund_required OR $2,
             updated_at = now()
         WHERE id = $1`,
        [order.id, isCancelled]
      );

      await this.ordersRepo.insertEvent(
        client,
        order.id,
        isCancelled ? "PAYMENT_RECEIVED_AFTER_CANCEL" : "PAYMENT_SUCCEEDED",
        null,
        {
          webhook_event_id: payload.id,
          amount_paise: amountPaise,
          refund_required: isCancelled,
        }
      );

      await this.ordersRepo.insertOutbox(client, "order.status", {
        orderId: order.id,
        status: order.status,
        paid: true,
        refundRequired: isCancelled,
      });

      return { ok: true, order_id: order.id, refund_required: isCancelled };
    });
  }

  async triggerMockPayment(actor: AuthUser, orderId: string) {
    const order = await this.ordersRepo.findById(this.pool, orderId);
    if (!order) throw Errors.notFound("Order not found");
    if (actor.role !== "admin" && order.customer_id !== actor.id) {
      throw Errors.forbidden("Only the owning customer can pay for this order");
    }

    const bodyObj = {
      id: `evt_mock_${randomUUID()}`,
      type: "payment.succeeded" as const,
      data: {
        order_id: order.id,
        amount: paiseToRupees(order.total_paise),
      },
    };
    const rawBody = Buffer.from(JSON.stringify(bodyObj), "utf8");
    const ts = Math.floor(Date.now() / 1000);
    const sigHeader = buildSignatureHeader(this.config.WEBHOOK_SECRET, ts, rawBody);

    return this.handleSignedWebhook(sigHeader, rawBody);
  }
}
