import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { makeAuthGuard, requireUser, type JwtService } from "../../platform/auth/jwt.js";
import type { PaymentsService } from "./payments.service.js";

const webhookResponseSchema = z.object({
  ok: z.boolean(),
  duplicate: z.boolean().optional(),
  order_id: z.string().uuid().optional(),
  refund_required: z.boolean().optional(),
});

export interface PaymentsRoutesDeps {
  paymentsService: PaymentsService;
  jwt: JwtService;
}

export const paymentsRoutes: FastifyPluginAsync<PaymentsRoutesDeps> = async (fastify, deps) => {
  // Scoped plugin so raw bytes are preserved strictly for webhook signature verification
  await fastify.register(async (scoped) => {
    scoped.removeAllContentTypeParsers();
    scoped.addContentTypeParser(
      "application/json",
      { parseAs: "buffer" },
      (_req, body, done) => {
        done(null, body);
      }
    );
    scoped.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => {
      done(null, body);
    });

    scoped.post(
      "/api/payments/webhook",
      {
        schema: {
          tags: ["Payments"],
          summary: "Verify HMAC-signed payment webhook and mark order paid (idempotent)",
          headers: {
            type: "object",
            properties: {
              "x-signature": {
                type: "string",
                description: "t=<unix_seconds>,v1=<hex HMAC-SHA256(secret, '<t>.<raw body>')>",
              },
            },
          },
          body: {
            type: "object",
            required: ["id", "type", "data"],
            properties: {
              id: { type: "string" },
              type: { type: "string", enum: ["payment.succeeded"] },
              data: {
                type: "object",
                required: ["order_id", "amount"],
                properties: {
                  order_id: { type: "string", format: "uuid" },
                  amount: { type: "number" },
                },
              },
            },
          },
          response: {
            200: {
              type: "object",
              properties: {
                ok: { type: "boolean" },
                duplicate: { type: "boolean" },
                order_id: { type: "string", format: "uuid" },
                refund_required: { type: "boolean" },
              },
            },
          },
        },
        validatorCompiler: () => (data) => ({ value: data }),
      },
      async (request, reply) => {
        const rawHeader = request.headers["x-signature"];
        const signatureHeader = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
        const rawBody = Buffer.isBuffer(request.body)
          ? request.body
          : Buffer.from(
              typeof request.body === "string" ? request.body : JSON.stringify(request.body ?? {})
            );
        const result = await deps.paymentsService.handleSignedWebhook(signatureHeader, rawBody);
        return reply.status(200).send(result);
      }
    );
  });

  const app = fastify.withTypeProvider<ZodTypeProvider>();
  app.post(
    "/api/payments/mock/:orderId/pay",
    {
      preHandler: [makeAuthGuard(deps.jwt, ["customer", "admin"])],
      schema: {
        tags: ["Payments"],
        summary: "UI helper: trigger a server-signed mock payment through webhook verification",
        security: [{ bearerAuth: [] }],
        params: z.object({ orderId: z.string().uuid() }),
        response: { 200: webhookResponseSchema },
      },
    },
    async (request, reply) => {
      const user = requireUser(request);
      const result = await deps.paymentsService.triggerMockPayment(user, request.params.orderId);
      return reply.status(200).send(result);
    }
  );
};
