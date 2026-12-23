import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { makeAuthGuard, requireUser, type JwtService } from "../../platform/auth/jwt.js";
import type { AppConfig } from "../../config.js";
import type { SupportService } from "./support.service.js";
import { supportAskSchema } from "./support.schema.js";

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
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.supportService.ask(user, request.body.order_id, request.body.question);
    }
  );
};
