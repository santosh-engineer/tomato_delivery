import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { makeAuthGuard, type JwtService } from "../../platform/auth/jwt.js";
import { ORDER_STATUSES } from "../orders/orders.state.js";
import type { OpsService } from "./ops.service.js";

export interface OpsRoutesDeps {
  opsService: OpsService;
  jwt: JwtService;
}

const latencyStatsSchema = z.object({
  count: z.number().int(),
  p50: z.number(),
  p95: z.number(),
  avg: z.number(),
});

export const opsRoutes: FastifyPluginAsync<OpsRoutesDeps> = async (fastify, deps) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const adminGuard = makeAuthGuard(deps.jwt, ["admin"]);

  app.get(
    "/api/ops/delays",
    {
      preHandler: [adminGuard],
      schema: {
        tags: ["Ops"],
        summary: "List currently delayed orders with deterministic delay reasons and counts",
        security: [{ bearerAuth: [] }],
        response: {
          200: z.object({
            total_delayed: z.number().int(),
            counts: z.record(z.number().int()),
            orders: z.array(
              z.object({
                order_id: z.string().uuid(),
                status: z.enum(ORDER_STATUSES),
                reason: z.string(),
                elapsed_minutes: z.number(),
                restaurant_name: z.string(),
                customer_name: z.string(),
                rider_name: z.string().nullable(),
              })
            ),
          }),
        },
      },
    },
    async () => deps.opsService.getDelays()
  );

  app.get(
    "/api/ops/overview",
    {
      preHandler: [adminGuard],
      schema: {
        tags: ["Ops"],
        summary: "Get live operations dashboard counts and dispatch metrics",
        security: [{ bearerAuth: [] }],
        response: {
          200: z.object({
            orders_by_status: z.record(z.number().int()),
            unassigned_ready_orders: z.number().int(),
            active_pending_offers: z.number().int(),
            online_riders: z.number().int(),
            delayed_orders: z.number().int(),
            delay_counts: z.record(z.number().int()),
            metrics: z.object({
              time_to_offer_ms: latencyStatsSchema,
              time_to_accept_ms: latencyStatsSchema,
              offers_created: z.number().int(),
              offers_accepted: z.number().int(),
              offers_expired: z.number().int(),
              offers_cancelled: z.number().int(),
              location_pings: z.number().int(),
              reconciler_reenqueued: z.number().int(),
            }),
          }),
        },
      },
    },
    async () => deps.opsService.getOverview()
  );
};
