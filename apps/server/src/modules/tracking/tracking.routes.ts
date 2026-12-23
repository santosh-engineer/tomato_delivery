import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { makeAuthGuard, requireUser, type JwtService } from "../../platform/auth/jwt.js";
import { createRedisClient, REDIS_KEYS } from "../../platform/redis/redis.js";
import type { AppConfig } from "../../config.js";
import type { TrackingService } from "./tracking.service.js";

export interface TrackingRoutesDeps {
  trackingService: TrackingService;
  jwt: JwtService;
  config: AppConfig;
}

function writeSse(
  raw: NodeJS.WritableStream,
  event: string,
  data: unknown
): void {
  raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export const trackingRoutes: FastifyPluginAsync<TrackingRoutesDeps> = async (fastify, deps) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/orders/:id/track",
    {
      preHandler: [makeAuthGuard(deps.jwt, ["customer", "admin"])],
      schema: {
        tags: ["Tracking"],
        summary: "Server-Sent Events stream for live order status, rider location, and ETA",
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
      },
    },
    async (request, reply) => {
      const user = requireUser(request);
      const orderId = request.params.id;
      await deps.trackingService.assertCanTrack(user, orderId);

      // Hijack response to stream SSE cleanly without buffering
      const allowedOrigins = deps.config.CORS_ORIGIN.split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const reqOrigin = request.headers.origin;
      const allowOrigin =
        reqOrigin &&
        (allowedOrigins.includes("*") ||
          allowedOrigins.includes(reqOrigin) ||
          deps.config.NODE_ENV !== "production")
          ? reqOrigin
          : allowedOrigins[0] || "";

      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        ...(allowOrigin ? { "Access-Control-Allow-Origin": allowOrigin, Vary: "Origin" } : {}),
      });
      raw.flushHeaders?.();

      const subscriber = createRedisClient(deps.config.REDIS_URL);
      const channel = `${REDIS_KEYS.orderChannelPrefix}${orderId}`;
      let closed = false;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        subscriber.unsubscribe(channel).catch(() => {});
        subscriber.quit().catch(() => {
          subscriber.disconnect();
        });
        if (!raw.writableEnded) {
          raw.end();
        }
      };

      const heartbeat = setInterval(() => {
        if (!closed && !raw.writableEnded) {
          raw.write(`: heartbeat ${Date.now()}\n\n`);
        }
      }, 15_000);

      subscriber.on("message", (_ch, message) => {
        if (closed || raw.writableEnded) return;
        try {
          const parsed = JSON.parse(message) as { event?: string; data?: unknown };
          if (parsed.event) {
            writeSse(raw, parsed.event, parsed.data);
          }
        } catch {
          // Ignore malformed pubsub payload
        }
      });

      request.raw.on("close", cleanup);
      request.raw.on("error", cleanup);

      // Subscribe FIRST, then fetch and emit snapshot so no event is missed
      await subscriber.subscribe(channel);
      if (closed) return;

      const snapshot = await deps.trackingService.buildSnapshot(orderId);
      if (snapshot && !closed && !raw.writableEnded) {
        writeSse(raw, "status", {
          order_id: snapshot.order_id,
          status: snapshot.status,
          paid_at: snapshot.paid_at,
          rider_id: snapshot.rider_id,
          rider_name: snapshot.rider_name,
          restaurant_location: snapshot.restaurant_location,
          dropoff: snapshot.dropoff,
          updated_at: snapshot.updated_at,
        });
        if (snapshot.rider_location) {
          writeSse(raw, "location", {
            order_id: snapshot.order_id,
            rider_id: snapshot.rider_id,
            ...snapshot.rider_location,
          });
        }
        writeSse(raw, "eta", {
          order_id: snapshot.order_id,
          ...snapshot.eta,
        });
      }
    }
  );
};
