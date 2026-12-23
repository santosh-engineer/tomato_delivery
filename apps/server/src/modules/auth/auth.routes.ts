import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { makeAuthGuard, requireUser, type JwtService } from "../../platform/auth/jwt.js";
import type { AppConfig } from "../../config.js";
import type { AuthService } from "./auth.service.js";
import { authResponseSchema, loginSchema, registerSchema } from "./auth.schema.js";

export interface AuthRoutesDeps {
  authService: AuthService;
  jwt: JwtService;
  config: AppConfig;
}

export const authRoutes: FastifyPluginAsync<AuthRoutesDeps> = async (fastify, deps) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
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
      preHandler: [makeAuthGuard(deps.jwt)],
      schema: {
        tags: ["Auth"],
        summary: "Get the currently authenticated user",
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const user = requireUser(request);
      return { user: await deps.authService.getMe(user.id) };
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
        summary: "Get menu items for a restaurant",
        params: z.object({ id: z.string().uuid() }),
      },
    },
    async (request) => {
      return deps.authService.getRestaurantMenu(request.params.id);
    }
  );
};
