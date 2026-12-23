import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { makeAuthGuard, requireUser, type JwtService } from "../../platform/auth/jwt.js";
import { Errors } from "../../platform/errors/app-error.js";
import type { OrdersService } from "./orders.service.js";
import {
  createOrderSchema,
  orderIdParamSchema,
  updateOrderStatusSchema,
} from "./orders.schema.js";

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
        body: createOrderSchema,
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
      },
    },
    async (request) => {
      const user = requireUser(request);
      return { events: await deps.ordersService.getOrderEvents(user, request.params.id) };
    }
  );
};
