import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import {
  extractBearerToken,
  makeAuthGuard,
  requireUser,
  type JwtService,
} from "../../platform/auth/jwt.js";
import type { AppConfig } from "../../config.js";
import type { AuthService } from "./auth.service.js";
import {
  authResponseSchema,
  createMenuItemSchema,
  loginSchema,
  menuItemResponseSchema,
  publicUserSchema,
  registerSchema,
  updateMenuItemSchema,
  updateProfileSchema,
} from "./auth.schema.js";

export interface AuthRoutesDeps {
  authService: AuthService;
  jwt: JwtService;
  config: AppConfig;
}

export const authRoutes: FastifyPluginAsync<AuthRoutesDeps> = async (fastify, deps) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const authGuard = makeAuthGuard(deps.jwt);
  const authRateLimit = {
    max: deps.config.RATE_LIMIT_AUTH_MAX,
    timeWindow: deps.config.RATE_LIMIT_WINDOW_MS,
  };

  app.post(
    "/api/auth/register",
    {
      config: { rateLimit: authRateLimit },
      schema: {
        tags: ["Auth"],
        summary: "Register a customer, restaurant, or rider account",
        body: registerSchema,
        response: { 201: authResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await deps.authService.register(request.body);
      return reply.status(201).send(result);
    }
  );

  app.post(
    "/api/auth/login",
    {
      config: { rateLimit: authRateLimit },
      schema: {
        tags: ["Auth"],
        summary: "Sign in and obtain a JWT Bearer token",
        body: loginSchema,
        response: { 200: authResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await deps.authService.login(request.body);
      return reply.status(200).send(result);
    }
  );

  app.get(
    "/api/auth/me",
    {
      preHandler: [authGuard],
      schema: {
        tags: ["Auth"],
        summary: "Get the currently authenticated user profile",
        security: [{ bearerAuth: [] }],
        response: { 200: z.object({ user: publicUserSchema }) },
      },
    },
    async (request) => {
      const user = requireUser(request);
      return { user: await deps.authService.getMe(user.id) };
    }
  );

  app.patch(
    "/api/auth/me",
    {
      preHandler: [authGuard],
      schema: {
        tags: ["Auth"],
        summary: "Update the currently authenticated user profile details",
        security: [{ bearerAuth: [] }],
        body: updateProfileSchema,
        response: { 200: z.object({ user: publicUserSchema }) },
      },
    },
    async (request) => {
      const user = requireUser(request);
      return { user: await deps.authService.updateProfile(user, request.body) };
    }
  );

  app.get(
    "/api/auth/demo-accounts",
    {
      schema: {
        tags: ["Auth"],
        summary: "List public non-admin demo accounts for quick tryout",
      },
    },
    async () => {
      return { accounts: await deps.authService.listDemoAccounts() };
    }
  );

  app.get(
    "/api/restaurants",
    {
      schema: {
        tags: ["Catalog"],
        summary: "List available restaurants",
      },
    },
    async () => {
      return { restaurants: await deps.authService.listRestaurants() };
    }
  );

  app.get(
    "/api/restaurants/:id/menu",
    {
      schema: {
        tags: ["Catalog"],
        summary: "Get menu items for a restaurant (owning restaurant/admin may include unavailable)",
        params: z.object({ id: z.string().uuid() }),
        querystring: z.object({
          includeUnavailable: z.string().optional(),
        }),
      },
    },
    async (request) => {
      let includeUnavailable = false;
      if (request.query.includeUnavailable === "true") {
        const token = extractBearerToken(request);
        if (token) {
          try {
            const authUser = await deps.jwt.verify(token);
            if (authUser.role === "admin" || authUser.id === request.params.id) {
              includeUnavailable = true;
            }
          } catch {
            // Fall back to public view
          }
        }
      }
      return deps.authService.getRestaurantMenu(request.params.id, includeUnavailable);
    }
  );

  app.post(
    "/api/restaurants/:id/menu",
    {
      preHandler: [authGuard],
      schema: {
        tags: ["Catalog"],
        summary: "Add a new menu item (owning restaurant or admin)",
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
        body: createMenuItemSchema,
        response: { 201: menuItemResponseSchema },
      },
    },
    async (request, reply) => {
      const user = requireUser(request);
      const item = await deps.authService.createMenuItem(user, request.params.id, request.body);
      return reply.status(201).send(item);
    }
  );

  app.patch(
    "/api/restaurants/:id/menu/:itemId",
    {
      preHandler: [authGuard],
      schema: {
        tags: ["Catalog"],
        summary: "Update a menu item's details, price, or availability (owning restaurant or admin)",
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid(), itemId: z.string().uuid() }),
        body: updateMenuItemSchema,
        response: { 200: menuItemResponseSchema },
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.authService.updateMenuItem(
        user,
        request.params.id,
        request.params.itemId,
        request.body
      );
    }
  );

  app.delete(
    "/api/restaurants/:id/menu/:itemId",
    {
      preHandler: [authGuard],
      schema: {
        tags: ["Catalog"],
        summary: "Delete a menu item (owning restaurant or admin)",
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid(), itemId: z.string().uuid() }),
        response: { 200: z.object({ deleted: z.boolean(), id: z.string().uuid() }) },
      },
    },
    async (request) => {
      const user = requireUser(request);
      return deps.authService.deleteMenuItem(user, request.params.id, request.params.itemId);
    }
  );
};
