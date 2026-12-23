import { createHash } from "node:crypto";
import type { DbPool } from "../../platform/db/pool.js";
import { isPgUniqueViolation, withTransaction } from "../../platform/db/pool.js";
import { Errors } from "../../platform/errors/app-error.js";
import type { AuthUser } from "../../platform/auth/jwt.js";
import type { RedisClient } from "../../platform/redis/redis.js";
import { REDIS_KEYS } from "../../platform/redis/redis.js";
import { OrdersRepo, type OrderItemRow, type OrderRow, type OrderWithContextRow } from "./orders.repo.js";
import type { CreateOrderInput } from "./orders.schema.js";
import { evaluateTransition, type OrderStatus } from "./orders.state.js";

function computeRequestHash(input: CreateOrderInput): string {
  const canonical = {
    restaurant_id: input.restaurant_id,
    items: input.items.map((item) => ({
      menuItemId: item.menuItemId ?? null,
      name: item.name,
      qty: item.qty,
      price: item.price ?? null,
    })),
    dropoff: input.dropoff ? { lat: input.dropoff.lat, lng: input.dropoff.lng } : null,
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function paiseToRupees(paise: number): number {
  return Number((paise / 100).toFixed(2));
}

export function formatOrder(order: OrderRow, items?: OrderItemRow[]) {
  return {
    id: order.id,
    customer_id: order.customer_id,
    restaurant_id: order.restaurant_id,
    rider_id: order.rider_id,
    status: order.status,
    total: paiseToRupees(order.total_paise),
    dropoff: { lat: order.dropoff_lat, lng: order.dropoff_lng },
    paid_at: order.paid_at ? order.paid_at.toISOString() : null,
    refund_required: order.refund_required,
    accepted_at: order.accepted_at ? order.accepted_at.toISOString() : null,
    ready_at: order.ready_at ? order.ready_at.toISOString() : null,
    picked_up_at: order.picked_up_at ? order.picked_up_at.toISOString() : null,
    delivered_at: order.delivered_at ? order.delivered_at.toISOString() : null,
    cancelled_at: order.cancelled_at ? order.cancelled_at.toISOString() : null,
    created_at: order.created_at.toISOString(),
    updated_at: order.updated_at.toISOString(),
    ...(items
      ? {
          items: items.map((i) => ({
            id: i.id,
            menuItemId: i.menu_item_id,
            name: i.name,
            qty: i.qty,
            price: paiseToRupees(i.price_paise),
          })),
        }
      : {}),
  };
}

export function formatOrderWithContext(order: OrderWithContextRow, items?: OrderItemRow[]) {
  return {
    ...formatOrder(order, items),
    restaurant_name: order.restaurant_name,
    restaurant_location:
      order.restaurant_lat !== null && order.restaurant_lng !== null
        ? { lat: order.restaurant_lat, lng: order.restaurant_lng }
        : null,
    restaurant_prep_minutes: order.restaurant_prep_minutes,
    customer_name: order.customer_name,
    rider_name: order.rider_name,
  };
}

export class OrdersService {
  private onOutboxWrite: (() => void) | null = null;

  constructor(
    private readonly pool: DbPool,
    private readonly redis: RedisClient,
    private readonly repo: OrdersRepo
  ) {}

  setOutboxWakeup(fn: () => void): void {
    this.onOutboxWrite = fn;
  }

  async createOrder(actor: AuthUser, idempotencyKey: string, input: CreateOrderInput) {
    if (actor.role !== "customer") {
      throw Errors.forbidden("Only customers can create orders");
    }
    const cleanKey = idempotencyKey.trim();
    if (!cleanKey || cleanKey.length > 200) {
      throw Errors.validation("Idempotency-Key header is required (1-200 characters)");
    }

    const requestHash = computeRequestHash(input);

    const existingFast = await this.repo.findByIdempotencyKey(this.pool, actor.id, cleanKey);
    if (existingFast) {
      if (existingFast.request_hash !== requestHash) {
        throw Errors.conflict(
          "IDEMPOTENCY_CONFLICT",
          "Idempotency-Key was already used with a different request payload"
        );
      }
      const items = await this.repo.getItemsByOrderId(this.pool, existingFast.id);
      return { order: formatOrder(existingFast, items), replayed: true };
    }

    try {
      const result = await withTransaction(this.pool, async (client) => {
        const restRes = await client.query<{
          id: string;
          role: string;
          is_eval: boolean;
          lat: number | null;
          lng: number | null;
        }>("SELECT id, role, is_eval, lat, lng FROM users WHERE id = $1", [input.restaurant_id]);
        const restaurant = restRes.rows[0];
        if (!restaurant || restaurant.role !== "restaurant") {
          throw Errors.notFound("Restaurant not found");
        }

        const custRes = await client.query<{ lat: number | null; lng: number | null }>(
          "SELECT lat, lng FROM users WHERE id = $1",
          [actor.id]
        );
        const customer = custRes.rows[0];
        const dropoffLat = input.dropoff?.lat ?? customer?.lat ?? restaurant.lat ?? 17.385;
        const dropoffLng = input.dropoff?.lng ?? customer?.lng ?? restaurant.lng ?? 78.4867;

        const pricedItems: Array<{
          menuItemId: string | null;
          name: string;
          qty: number;
          pricePaise: number;
        }> = [];
        let totalPaise = 0;

        for (const item of input.items) {
          let pricePaise: number;
          let resolvedName = item.name;
          let resolvedMenuItemId: string | null = item.menuItemId ?? null;

          if (item.menuItemId) {
            const miRes = await client.query<{
              id: string;
              name: string;
              price_paise: number;
              restaurant_id: string;
              available: boolean;
            }>(
              "SELECT id, name, price_paise, restaurant_id, available FROM menu_items WHERE id = $1",
              [item.menuItemId]
            );
            const mi = miRes.rows[0];
            if (!mi || mi.restaurant_id !== restaurant.id || !mi.available) {
              throw Errors.validation(`Menu item ${item.menuItemId} is not available for this restaurant`);
            }
            pricePaise = mi.price_paise;
            resolvedName = mi.name;
          } else if (restaurant.is_eval && typeof item.price === "number") {
            pricePaise = Math.round(item.price * 100);
            resolvedMenuItemId = null;
          } else {
            throw Errors.validation(
              "Each item must include a valid menuItemId (client prices are only allowed for eval restaurants)"
            );
          }

          pricedItems.push({
            menuItemId: resolvedMenuItemId,
            name: resolvedName,
            qty: item.qty,
            pricePaise,
          });
          totalPaise += pricePaise * item.qty;
        }

        const order = await this.repo.insertOrder(client, {
          customerId: actor.id,
          restaurantId: restaurant.id,
          totalPaise,
          dropoffLat,
          dropoffLng,
          idempotencyKey: cleanKey,
          requestHash,
        });

        const insertedItems = await this.repo.insertOrderItems(client, order.id, pricedItems);
        await this.repo.insertEvent(client, order.id, "ORDER_PLACED", actor.id, {
          total_paise: totalPaise,
          item_count: pricedItems.length,
        });
        await this.repo.insertOutbox(client, "order.status", {
          orderId: order.id,
          status: "PLACED",
        });

        return { order, items: insertedItems };
      });

      return { order: formatOrder(result.order, result.items), replayed: false };
    } catch (err) {
      if (isPgUniqueViolation(err, "orders_customer_idempotency_unique")) {
        const winner = await this.repo.findByIdempotencyKey(this.pool, actor.id, cleanKey);
        if (!winner) throw err;
        if (winner.request_hash !== requestHash) {
          throw Errors.conflict(
            "IDEMPOTENCY_CONFLICT",
            "Idempotency-Key was already used with a different request payload"
          );
        }
        const items = await this.repo.getItemsByOrderId(this.pool, winner.id);
        return { order: formatOrder(winner, items), replayed: true };
      }
      throw err;
    }
  }

  async transitionStatus(actor: AuthUser, orderId: string, nextStatus: OrderStatus) {
    const result = await withTransaction(this.pool, async (client) => {
      const order = await this.repo.findByIdForUpdate(client, orderId);
      if (!order) throw Errors.notFound("Order not found");

      const decision = evaluateTransition(order.status, nextStatus, actor, {
        customerId: order.customer_id,
        restaurantId: order.restaurant_id,
        riderId: order.rider_id,
        paidAt: order.paid_at,
      });

      if (!decision.ok) {
        if (decision.code === "FORBIDDEN") throw Errors.forbidden(decision.reason);
        throw Errors.conflict(decision.code, decision.reason);
      }

      const updated = await this.repo.updateOrderStatus(client, order.id, nextStatus);
      await this.repo.insertEvent(client, order.id, `ORDER_${nextStatus}`, actor.id, {
        from: order.status,
        to: nextStatus,
      });

      if (nextStatus === "READY") {
        await this.repo.insertOutbox(client, "dispatch.order", { orderId: order.id });
      }

      if (nextStatus === "CANCELLED") {
        const cancelledOffers = await this.repo.cancelPendingOffers(client, order.id);
        if (order.paid_at) {
          await client.query("UPDATE orders SET refund_required = true WHERE id = $1", [order.id]);
          updated.refund_required = true;
        }
        if (cancelledOffers > 0) {
          await this.repo.insertEvent(client, order.id, "OFFERS_CANCELLED", actor.id, {
            count: cancelledOffers,
          });
        }
      }

      await this.repo.insertOutbox(client, "order.status", {
        orderId: order.id,
        status: nextStatus,
        riderId: updated.rider_id,
      });

      return updated;
    });

    if (
      (nextStatus === "DELIVERED" || nextStatus === "CANCELLED") &&
      result.rider_id
    ) {
      await this.syncRiderActiveOrdersCache(result.rider_id);
    }

    // Wake outbox publisher immediately after commit so READY orders dispatch in milliseconds
    this.onOutboxWrite?.();

    const items = await this.repo.getItemsByOrderId(this.pool, result.id);
    return formatOrder(result, items);
  }

  async getOrder(actor: AuthUser, orderId: string) {
    const order = await this.repo.findWithContext(this.pool, orderId);
    if (!order) throw Errors.notFound("Order not found");
    this.assertCanViewOrder(actor, order);
    const items = await this.repo.getItemsByOrderId(this.pool, order.id);
    return formatOrderWithContext(order, items);
  }

  async getOrderEvents(actor: AuthUser, orderId: string) {
    const order = await this.repo.findById(this.pool, orderId);
    if (!order) throw Errors.notFound("Order not found");
    this.assertCanViewOrder(actor, order);
    const events = await this.repo.getEventsByOrderId(this.pool, order.id);
    return events.map((e) => ({
      id: e.id,
      type: e.type,
      actor_id: e.actor_id,
      at: e.at.toISOString(),
      data: e.data,
    }));
  }

  async listOrders(actor: AuthUser) {
    const rows = await this.repo.listOrdersForUser(this.pool, actor.role, actor.id, 100);
    return rows.map((r) => formatOrderWithContext(r));
  }

  assertCanViewOrder(actor: AuthUser, order: OrderRow): void {
    const allowed =
      actor.role === "admin" ||
      order.customer_id === actor.id ||
      order.restaurant_id === actor.id ||
      (order.rider_id !== null && order.rider_id === actor.id);
    if (!allowed) {
      throw Errors.forbidden("You do not have access to this order");
    }
  }

  async syncRiderActiveOrdersCache(riderId: string): Promise<string[]> {
    const activeIds = await this.repo.getActiveOrderIdsForRider(this.pool, riderId);
    const key = `rider:active_orders:${riderId}`;
    const pipe = this.redis.pipeline();
    pipe.del(key);
    if (activeIds.length > 0) {
      pipe.sadd(key, ...activeIds);
      pipe.expire(key, 3600);
    }
    await pipe.exec();
    return activeIds;
  }

  async publishOrderEvent(orderId: string, event: string, payload: Record<string, unknown>): Promise<void> {
    await this.redis.publish(
      `${REDIS_KEYS.orderChannelPrefix}${orderId}`,
      JSON.stringify({ event, data: payload })
    );
  }
}
