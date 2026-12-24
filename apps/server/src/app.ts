import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import Fastify, { type FastifyInstance, type RawServerDefault } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import type { Logger } from "pino";
import type { AppConfig } from "./config.js";
import { pingDatabase, type DbPool } from "./platform/db/pool.js";
import { pingRedis, type RedisClient } from "./platform/redis/redis.js";
import type { AppQueues } from "./platform/queue/queues.js";
import { JwtService } from "./platform/auth/jwt.js";
import { buildErrorHandler, sendError } from "./platform/errors/app-error.js";
import { MetricsRegistry } from "./platform/metrics/metrics.js";

import { AuthRepo } from "./modules/auth/auth.repo.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { EvalService } from "./modules/eval/eval.service.js";
import { evalRoutes } from "./modules/eval/eval.routes.js";
import { OrdersRepo } from "./modules/orders/orders.repo.js";
import { OrdersService } from "./modules/orders/orders.service.js";
import { ordersRoutes } from "./modules/orders/orders.routes.js";
import { PaymentsService } from "./modules/payments/payments.service.js";
import { paymentsRoutes } from "./modules/payments/payments.routes.js";
import { TrackingService } from "./modules/tracking/tracking.service.js";
import { trackingRoutes } from "./modules/tracking/tracking.routes.js";
import { RidersRepo } from "./modules/riders/riders.repo.js";
import { RidersService } from "./modules/riders/riders.service.js";
import { ridersRoutes } from "./modules/riders/riders.routes.js";
import { DispatchRepo } from "./modules/dispatch/dispatch.repo.js";
import { DispatchService } from "./modules/dispatch/dispatch.service.js";
import { SupportService } from "./modules/support/support.service.js";
import { supportRoutes } from "./modules/support/support.routes.js";
import { OpsService } from "./modules/ops/ops.service.js";
import { opsRoutes } from "./modules/ops/ops.routes.js";

export interface AppContext {
  app: FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, Logger>;
  authService: AuthService;
  ordersService: OrdersService;
  dispatchService: DispatchService;
  trackingService: TrackingService;
  metrics: MetricsRegistry;
}

export async function buildApp(deps: {
  config: AppConfig;
  pool: DbPool;
  redis: RedisClient;
  queues: AppQueues;
  logger: Logger;
}): Promise<AppContext> {
  const { config, pool, redis, queues, logger } = deps;

  const app = Fastify({
    loggerInstance: logger,
    bodyLimit: 1024 * 1024, // 1 MB
    requestIdHeader: "x-request-id",
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(buildErrorHandler());

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: [
          "'self'",
          "data:",
          "blob:",
          "https://*.basemaps.cartocdn.com",
          "https://basemaps.cartocdn.com",
          "https://server.arcgisonline.com",
        ],
        connectSrc: ["'self'", "https:"],
      },
    },
    crossOriginEmbedderPolicy: false,
  });

  const allowedOrigins = config.CORS_ORIGIN.split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (allowedOrigins.includes("*") || allowedOrigins.includes(origin)) {
        return cb(null, true);
      }
      if (config.NODE_ENV !== "production") {
        return cb(null, true);
      }
      return cb(new Error("CORS origin not allowed"), false);
    },
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key", "X-Signature", "X-Request-Id"],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });

  await app.register(rateLimit, {
    global: true,
    max: config.RATE_LIMIT_GENERAL_MAX,
    timeWindow: config.RATE_LIMIT_WINDOW_MS,
    redis: config.NODE_ENV === "test" ? undefined : redis,
    allowList: (req) => {
      const url = req.url;
      return (
        url === "/health" ||
        url === "/ready" ||
        url.includes("/location") ||
        url.includes("/offers")
      );
    },
  });

  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "Tomato Live API",
        description:
          "Real-time hyperlocal food delivery dispatch, live SSE tracking, HMAC-verified payment webhooks, and grounded AI support.",
        version: "1.0.0",
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "JWT",
          },
        },
      },
    },
    transform: jsonSchemaTransform,
  });

  await app.register(swaggerUi, {
    routePrefix: "/docs",
    uiConfig: {
      docExpansion: "list",
      deepLinking: true,
    },
  });

  // Core services
  const metrics = new MetricsRegistry();
  const jwt = new JwtService(config.JWT_SECRET, config.JWT_EXPIRES_IN);
  const authRepo = new AuthRepo();
  const ordersRepo = new OrdersRepo();
  const ridersRepo = new RidersRepo();
  const dispatchRepo = new DispatchRepo();

  const authService = new AuthService(pool, authRepo, jwt, config);
  const ordersService = new OrdersService(pool, redis, ordersRepo);
  const paymentsService = new PaymentsService(pool, ordersRepo, config);
  const trackingService = new TrackingService(pool, redis, ordersRepo, config);
  const ridersService = new RidersService(
    pool,
    redis,
    ridersRepo,
    ordersRepo,
    ordersService,
    trackingService,
    metrics
  );
  const dispatchService = new DispatchService(
    pool,
    redis,
    queues,
    dispatchRepo,
    ordersRepo,
    metrics,
    config,
    logger
  );
  ridersService.setOfferDeclinedHook((orderId, options) =>
    dispatchService.enqueueDispatch(orderId, options)
  );
  const evalService = new EvalService(pool, redis, jwt, authRepo);
  const supportService = new SupportService(pool, ordersRepo, trackingService, config, logger);
  const opsService = new OpsService(pool, redis, metrics, config);

  // Health & readiness
  app.get("/health", { schema: { tags: ["System"], summary: "Liveness probe" } }, async () => ({
    status: "ok",
    role: config.ROLE,
    uptime_seconds: Math.round(process.uptime()),
  }));

  app.get("/ready", { schema: { tags: ["System"], summary: "Readiness probe" } }, async (_req, reply) => {
    const [dbOk, redisOk] = await Promise.all([pingDatabase(pool), pingRedis(redis)]);
    const ready = dbOk && redisOk;
    return reply.status(ready ? 200 : 503).send({
      status: ready ? "ready" : "not_ready",
      checks: {
        postgres: dbOk ? "ok" : "down",
        redis: redisOk ? "ok" : "down",
      },
    });
  });

  // Feature routes
  await app.register(authRoutes, { authService, jwt, config });
  await app.register(evalRoutes, { evalService, config });
  await app.register(ordersRoutes, { ordersService, jwt });
  await app.register(paymentsRoutes, { paymentsService, jwt });
  await app.register(trackingRoutes, { trackingService, jwt, config });
  await app.register(ridersRoutes, { ridersService, jwt });
  await app.register(supportRoutes, { supportService, jwt, config });
  await app.register(opsRoutes, { opsService, jwt });

  // Serve built frontend when present
  const webDistDir = resolve(process.cwd(), "apps/web/dist");
  const hasWebDist = existsSync(webDistDir);
  if (hasWebDist) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: "/",
      wildcard: false,
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const isApiOrDocs =
      request.url.startsWith("/api/") ||
      request.url === "/api" ||
      request.url.startsWith("/docs") ||
      request.url === "/health" ||
      request.url === "/ready";

    if (!isApiOrDocs && hasWebDist && request.method === "GET") {
      return reply.sendFile("index.html");
    }

    sendError(reply, request, 404, "NOT_FOUND", `Route ${request.method} ${request.url} not found`);
  });

  return { app, authService, ordersService, dispatchService, trackingService, metrics };
}
