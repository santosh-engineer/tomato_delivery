import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { makeAuthGuard, requireUser, type JwtService } from "../../platform/auth/jwt.js";
import { Errors } from "../../platform/errors/app-error.js";
import type { OrdersService } from "./orders.service.js";
import {
  createOrderSchema,
  orderIdParamSchema,
  updateOrderStatusSchema,
} from "./orders.schema.js";
import { ORDER_STATUSES } from "./orders.state.js";

const orderResponseSchema = z.object({
  id: z.string().uuid(),
  customer_id: z.string().uuid(),
  restaurant_id: z.string().uuid(),
  rider_id: z.string().uuid().nullable(),
  status: z.enum(ORDER_STATUSES),
  total: z.number(),
  dropoff: z.object({ lat: z.number(), lng: z.number() }),
  paid_at: z.string().nullable(),
  refund_required: z.boolean(),
  accepted_at: z.string().nullable(),
  ready_at: z.string().nullable(),
  picked_up_at: z.string().nullable(),
  delivered_at: z.string().nullable(),
  cancelled_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  restaurant_name: z.string().optional(),
  restaurant_location: z.object({ lat: z.number(), lng: z.number() }).nullable().optional(),
  restaurant_prep_minutes: z.number().optional(),
  customer_name: z.string().optional(),
  rider_name: z.string().nullable().optional(),
  items: z
    .array(
      z.object({
        id: z.string().uuid(),
        menuItemId: z.string().uuid().nullable(),
        name: z.string(),
        qty: z.number().int(),
        price: z.number(),
      })
    )
    .optional(),
});

export interface OrdersRoutesDeps {
  ordersService: OrdersService;
  jwt: JwtService;
}

export const ordersRoutes: FastifyPluginAsync<OrdersRoutesDeps> = async (fastify, deps) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const authGuard = makeAuthGuard(deps.jwt);

  app.post(
    "/api/orders",
    {
      preHandler: [authGuard],
      schema: {
        tags: ["Orders"],
        summary: "Create a new order (requires Idempotency-Key header)",
        security: [{ bearerAuth: [] }],
        headers: z.object({
          "idempotency-key": z.string().min(1).max(200).optional(),
        }).passthrough(),
        body: createOrderSchema,
        response: {
          200: orderResponseSchema,
          201: orderResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const user = requireUser(request);
      const rawKey = request.headers["idempotency-key"];
      const idempotencyKey = Array.isArray(rawKey) ? rawKey[0] : rawKey;
      if (!idempotencyKey) {
        throw Errors.validation("Missing Idempotency-Key header");
      }
      const { order, replayed } = await deps.ordersService.createOrder(
        user,
        idempotencyKey,
        request.body
      );
      return reply.status(replayed ? 200 : 201).send(order);
    }
  );

  app.get(
    "/api/orders",
    {
      preHandler: [authGuard],
      schema: {
        tags: ["Orders"],
        summary: "List orders scoped to the authenticated user's role",
        security: [{ bearerAuth: [] }],
        response: {
          200: z.object({ orders: z.array(orderResponseSchema) }),
        },
      },
    },
    async (request) => {
      const user = requireUser(request);
      return { orders: await deps.ordersService.listOrders(user) };
    }
  );

  app.get(
    "/api/orders/:id",
    {
      preHandler: [authGuard],
      schema: {
        tags: ["Orders"],
        summary: "Get order details including id, status, and total",
        security: [{ bearerAuth: [] }],
        params: orderIdParamSchema,
        response: { 200: orderResponseSchema },
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.ordersService.getOrder(user, request.params.id);
    }
  );

  app.post(
    "/api/orders/:id/status",
    {
      preHandler: [authGuard],
      schema: {
        tags: ["Orders"],
        summary: "Transition an order through its allowed lifecycle",
        security: [{ bearerAuth: [] }],
        params: orderIdParamSchema,
        body: updateOrderStatusSchema,
        response: { 200: orderResponseSchema },
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.ordersService.transitionStatus(user, request.params.id, request.body.status);
    }
  );

  app.get(
    "/api/orders/:id/events",
    {
      preHandler: [authGuard],
      schema: {
        tags: ["Orders"],
        summary: "Get chronological event timeline for an order",
        security: [{ bearerAuth: [] }],
        params: orderIdParamSchema,
        response: {
          200: z.object({
            events: z.array(
              z.object({
                id: z.string(),
                type: z.string(),
                actor_id: z.string().nullable(),
                at: z.string(),
                data: z.record(z.unknown()),
              })
            ),
          }),
        },
      },
    },
    async (request) => {
      const user = requireUser(request);
      return { events: await deps.ordersService.getOrderEvents(user, request.params.id) };
    }
  );
};
