import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { makeAuthGuard, requireUser, type JwtService } from "../../platform/auth/jwt.js";
import type { AppConfig } from "../../config.js";
import { ORDER_STATUSES } from "../orders/orders.state.js";
import { DELAY_REASONS } from "./support.delays.js";
import type { SupportService } from "./support.service.js";
import { supportAskSchema } from "./support.schema.js";

const supportResponseSchema = z.object({
  answer: z.string(),
  status: z.enum(ORDER_STATUSES),
  delay_reason: z.enum(DELAY_REASONS),
  eta_seconds: z.number().nullable(),
  source: z.enum(["llm", "template"]),
});

export interface SupportRoutesDeps {
  supportService: SupportService;
  jwt: JwtService;
  config: AppConfig;
}

export const supportRoutes: FastifyPluginAsync<SupportRoutesDeps> = async (fastify, deps) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const authGuard = makeAuthGuard(deps.jwt);

  app.post(
    "/api/support/ask",
    {
      preHandler: [authGuard],
      config: {
        rateLimit: {
          max: deps.config.RATE_LIMIT_SUPPORT_MAX,
          timeWindow: deps.config.RATE_LIMIT_WINDOW_MS,
        },
      },
      schema: {
        tags: ["Support"],
        summary: "Ask a grounded AI support question about an owned order",
        security: [{ bearerAuth: [] }],
        body: supportAskSchema,
        response: { 200: supportResponseSchema },
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.supportService.ask(user, request.body.order_id, request.body.question);
    }
  );
};
