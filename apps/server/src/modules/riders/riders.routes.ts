import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { makeAuthGuard, requireUser, type JwtService } from "../../platform/auth/jwt.js";
import type { RidersService } from "./riders.service.js";
import {
  locationPingSchema,
  riderIdParamSchema,
  riderOfferParamSchema,
  riderOnlineSchema,
} from "./riders.schema.js";

const offersResponseSchema = z.object({
  offers: z.array(
    z.object({
      offer_id: z.string().uuid(),
      order_id: z.string().uuid(),
      expires_at: z.string(),
      restaurant_name: z.string(),
      restaurant_location: z.object({ lat: z.number(), lng: z.number() }).nullable(),
      dropoff: z.object({ lat: z.number(), lng: z.number() }),
      total: z.number(),
    })
  ),
});

const acceptOfferResponseSchema = z.object({
  status: z.literal("accepted"),
  offer_id: z.string().uuid(),
  order_id: z.string().uuid(),
  rider_id: z.string().uuid(),
  replayed: z.boolean(),
});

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
        response: { 204: z.undefined().describe("No Content — location recorded in Redis GEO") },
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
        response: { 200: z.object({ online: z.boolean() }) },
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
        response: { 200: offersResponseSchema },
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
        response: { 200: acceptOfferResponseSchema },
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.ridersService.acceptOffer(user, request.params.id, request.params.offerId);
    }
  );

  app.post(
    "/api/riders/:id/offers/:offerId/decline",
    {
      preHandler: [riderGuard],
      schema: {
        tags: ["Riders"],
        summary: "Decline a pending delivery offer and immediately re-dispatch to next rider",
        security: [{ bearerAuth: [] }],
        params: riderOfferParamSchema,
        response: {
          200: z.object({
            status: z.literal("declined"),
            offer_id: z.string().uuid(),
            order_id: z.string().uuid(),
          }),
        },
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.ridersService.declineOffer(user, request.params.id, request.params.offerId);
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
        response: {
          200: z.object({
            rider_id: z.string().uuid(),
            capacity: z.number().int(),
            online: z.boolean(),
            location: z.object({ lat: z.number(), lng: z.number() }).nullable(),
            active_deliveries: z.array(
              z.object({
                id: z.string().uuid(),
                status: z.string(),
                total: z.number(),
                restaurant_name: z.string(),
                restaurant_location: z.object({ lat: z.number(), lng: z.number() }).nullable(),
                customer_name: z.string(),
                dropoff: z.object({ lat: z.number(), lng: z.number() }),
                ready_at: z.string().nullable(),
                picked_up_at: z.string().nullable(),
              })
            ),
          }),
        },
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.ridersService.getActiveState(user, request.params.id);
    }
  );
};
