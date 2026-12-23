import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { makeAuthGuard, requireUser, type JwtService } from "../../platform/auth/jwt.js";
import type { RidersService } from "./riders.service.js";
import {
  locationPingSchema,
  riderIdParamSchema,
  riderOfferParamSchema,
  riderOnlineSchema,
} from "./riders.schema.js";

export interface RidersRoutesDeps {
  ridersService: RidersService;
  jwt: JwtService;
}

export const ridersRoutes: FastifyPluginAsync<RidersRoutesDeps> = async (fastify, deps) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const riderGuard = makeAuthGuard(deps.jwt, ["rider"]);

  app.post(
    "/api/riders/:id/location",
    {
      preHandler: [riderGuard],
      schema: {
        tags: ["Riders"],
        summary: "Report rider GPS location (Redis GEO only, returns 204)",
        security: [{ bearerAuth: [] }],
        params: riderIdParamSchema,
        body: locationPingSchema,
      },
    },
    async (request, reply) => {
      const user = requireUser(request);
      await deps.ridersService.recordLocationPing(user, request.params.id, request.body);
      return reply.status(204).send();
    }
  );

  app.post(
    "/api/riders/:id/status",
    {
      preHandler: [riderGuard],
      schema: {
        tags: ["Riders"],
        summary: "Toggle rider online/offline status",
        security: [{ bearerAuth: [] }],
        params: riderIdParamSchema,
        body: riderOnlineSchema,
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.ridersService.setOnlineStatus(
        user,
        request.params.id,
        request.body.online,
        request.body.lat,
        request.body.lng
      );
    }
  );

  app.get(
    "/api/riders/:id/offers",
    {
      preHandler: [riderGuard],
      schema: {
        tags: ["Riders"],
        summary: "List active pending offers for a rider",
        security: [{ bearerAuth: [] }],
        params: riderIdParamSchema,
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.ridersService.listOffers(user, request.params.id);
    }
  );

  app.post(
    "/api/riders/:id/offers/:offerId/accept",
    {
      preHandler: [riderGuard],
      schema: {
        tags: ["Riders"],
        summary: "Accept a pending delivery offer atomically",
        security: [{ bearerAuth: [] }],
        params: riderOfferParamSchema,
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.ridersService.acceptOffer(user, request.params.id, request.params.offerId);
    }
  );

  app.get(
    "/api/riders/:id/active",
    {
      preHandler: [riderGuard],
      schema: {
        tags: ["Riders"],
        summary: "Get rider online status, capacity, and active deliveries",
        security: [{ bearerAuth: [] }],
        params: riderIdParamSchema,
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.ridersService.getActiveState(user, request.params.id);
    }
  );
};
