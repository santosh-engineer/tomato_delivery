import type { FastifyPluginAsync } from "fastify";
import { makeAuthGuard, type JwtService } from "../../platform/auth/jwt.js";
import type { OpsService } from "./ops.service.js";

export interface OpsRoutesDeps {
  opsService: OpsService;
  jwt: JwtService;
}

export const opsRoutes: FastifyPluginAsync<OpsRoutesDeps> = async (fastify, deps) => {
  const adminGuard = makeAuthGuard(deps.jwt, ["admin"]);

  fastify.get(
    "/api/ops/delays",
    {
      preHandler: [adminGuard],
      schema: {
        tags: ["Ops"],
        summary: "List currently delayed orders with deterministic delay reasons and counts",
        security: [{ bearerAuth: [] }],
      },
    },
    async () => deps.opsService.getDelays()
  );

  fastify.get(
    "/api/ops/overview",
    {
      preHandler: [adminGuard],
      schema: {
        tags: ["Ops"],
        summary: "Get live operations dashboard counts and dispatch metrics",
        security: [{ bearerAuth: [] }],
      },
    },
    async () => deps.opsService.getOverview()
  );
};
