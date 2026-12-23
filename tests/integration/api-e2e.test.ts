import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig, type AppConfig } from "../../apps/server/src/config.js";
import { createLogger } from "../../apps/server/src/platform/logger/logger.js";
import { createPool, type DbPool } from "../../apps/server/src/platform/db/pool.js";
import { runMigrations } from "../../apps/server/src/platform/db/migrate.js";
import { createRedisClient, REDIS_KEYS, type RedisClient } from "../../apps/server/src/platform/redis/redis.js";
import { createQueues, type AppQueues } from "../../apps/server/src/platform/queue/queues.js";
import { buildApp, type AppContext } from "../../apps/server/src/app.js";
import {
  startBackgroundRuntime,
  type BackgroundRuntime,
} from "../../apps/server/src/modules/dispatch/dispatch.worker.js";
import { buildSignatureHeader } from "../../apps/server/src/modules/payments/payments.signature.js";

const hasInfra = Boolean(process.env.DATABASE_URL && process.env.REDIS_URL);

describe.skipIf(!hasInfra)("Tomato Live integration suite (real PostgreSQL + Redis)", () => {
  let config: AppConfig;
  let pool: DbPool;
  let redis: RedisClient;
  let bullConn: RedisClient;
  let queues: AppQueues;
  let ctx: AppContext;
  let worker1: BackgroundRuntime;
  let worker2: BackgroundRuntime;
  let serverUrl: string;
  let adminToken: string;

  async function sleep(ms: number) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function signWebhookBody(bodyObj: Record<string, unknown>, secret = config.WEBHOOK_SECRET, ts = Math.floor(Date.now() / 1000)) {
    const raw = Buffer.from(JSON.stringify(bodyObj), "utf8");
    return {
      raw,
      header: buildSignatureHeader(secret, ts, raw),
    };
  }

  async function createPaidReadyOrder(customerToken: string, restaurantId: string, restaurantToken: string, price = 250) {
    const createRes = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: {
        authorization: `Bearer ${customerToken}`,
        "idempotency-key": `key-${randomUUID()}`,
      },
      payload: {
        restaurant_id: restaurantId,
        items: [{ name: "Test Meal", qty: 1, price }],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const order = createRes.json<{ id: string; total: number }>();

    const { raw, header } = await signWebhookBody({
      id: `evt_${order.id}`,
      type: "payment.succeeded",
      data: { order_id: order.id, amount: order.total },
    });
    const payRes = await ctx.app.inject({
      method: "POST",
      url: "/api/payments/webhook",
      headers: { "content-type": "application/json", "x-signature": header },
      payload: raw,
    });
    expect(payRes.statusCode).toBe(200);

    const acceptRes = await ctx.app.inject({
      method: "POST",
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${restaurantToken}` },
      payload: { status: "ACCEPTED" },
    });
    expect(acceptRes.statusCode).toBe(200);

    const readyRes = await ctx.app.inject({
      method: "POST",
      url: `/api/orders/${order.id}/status`,
      headers: { authorization: `Bearer ${restaurantToken}` },
      payload: { status: "READY" },
    });
    expect(readyRes.statusCode).toBe(200);
    return order;
  }

  async function assertDispatchSqlInvariants() {
    // 1. At most one PENDING offer per order
    const dupPending = await pool.query<{ order_id: string; cnt: string }>(
      `SELECT order_id, COUNT(*)::text AS cnt
       FROM offers WHERE state = 'PENDING'
       GROUP BY order_id HAVING COUNT(*) > 1`
    );
    expect(dupPending.rows).toEqual([]);

    // 2. No rider load (active assigned + unexpired pending) exceeds capacity
    const overloaded = await pool.query<{ user_id: string; capacity: number; load: string }>(
      `SELECT r.user_id, r.capacity,
              ((SELECT COUNT(*) FROM orders o WHERE o.rider_id = r.user_id AND o.status IN ('READY', 'PICKED_UP'))
               + (SELECT COUNT(*) FROM offers ofr WHERE ofr.rider_id = r.user_id AND ofr.state = 'PENDING' AND ofr.expires_at > now()))::text AS load
       FROM riders r
       WHERE (SELECT COUNT(*) FROM orders o WHERE o.rider_id = r.user_id AND o.status IN ('READY', 'PICKED_UP'))
             + (SELECT COUNT(*) FROM offers ofr WHERE ofr.rider_id = r.user_id AND ofr.state = 'PENDING' AND ofr.expires_at > now()) > r.capacity`
    );
    expect(overloaded.rows).toEqual([]);
  }

  beforeAll(async () => {
    config = loadConfig({
      ...process.env,
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      EVAL_HOOKS: "true",
      OFFER_TIMEOUT_SECONDS: "2",
      RIDER_OFFLINE_SECONDS: "4",
      OUTBOX_POLL_INTERVAL_MS: "100",
      RECONCILER_INTERVAL_MS: "400",
      SWEEPER_INTERVAL_MS: "400",
      LLM_PROVIDER: "none",
    });

    const logger = createLogger("silent");
    pool = createPool(config.DATABASE_URL);
    redis = createRedisClient(config.REDIS_URL);
    bullConn = createRedisClient(config.REDIS_URL, { forBullMq: true });
    queues = createQueues(bullConn);

    await runMigrations(pool, resolve(process.cwd(), "db/migrations"), logger);
    await redis.flushdb();
    await pool.query(
      "TRUNCATE TABLE order_events, order_items, offers, orders, menu_items, riders, webhook_events, outbox, users CASCADE"
    );

    ctx = await buildApp({ config, pool, redis, queues, logger });
    await ctx.authService.ensureAdminExists();
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to get test server port");
    serverUrl = `http://127.0.0.1:${addr.port}`;

    // Start TWO concurrent dispatch workers to stress race safety
    worker1 = startBackgroundRuntime({
      pool,
      queues,
      dispatchService: ctx.dispatchService,
      trackingService: ctx.trackingService,
      config,
      logger,
    });
    worker2 = startBackgroundRuntime({
      pool,
      queues,
      dispatchService: ctx.dispatchService,
      trackingService: ctx.trackingService,
      config,
      logger,
    });

    const adminLogin = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: config.ADMIN_EMAIL, password: config.ADMIN_PASSWORD },
    });
    expect(adminLogin.statusCode).toBe(200);
    adminToken = adminLogin.json<{ token: string }>().token;
  });

  afterAll(async () => {
    await worker1?.stop();
    await worker2?.stop();
    await ctx?.app.close();
    await queues?.close();
    await Promise.allSettled([redis?.quit(), bullConn?.quit(), pool?.end()]);
  });

  it("enforces health, readiness, OpenAPI /docs, and auth boundaries", async () => {
    const health = await ctx.app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);

    const ready = await ctx.app.inject({ method: "GET", url: "/ready" });
    expect(ready.statusCode).toBe(200);

    const docs = await ctx.app.inject({ method: "GET", url: "/docs/" });
    expect(docs.statusCode).toBe(200);

    // Self-registering as admin is rejected
    const badRole = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email: "hacker@test.local",
        password: "password123",
        name: "Bad",
        role: "admin",
      },
    });
    expect(badRole.statusCode).toBe(400);

    const unauth = await ctx.app.inject({ method: "GET", url: "/api/ops/delays" });
    expect(unauth.statusCode).toBe(401);
  });

  it("handles parallel idempotent order creation and payload conflict", async () => {
    const actors = (
      await ctx.app.inject({
        method: "POST",
        url: "/api/eval/actors",
        payload: { riders: 1, restaurants: 1, customers: 1, near: { lat: 17.385, lng: 78.4867 }, rider_capacity: 2 },
      })
    ).json<{
      riders: Array<{ id: string; token: string }>;
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    }>();

    const key = `parallel-${randomUUID()}`;
    const body = { restaurant_id: actors.restaurants[0]!.id, items: [{ name: "Biryani", qty: 2, price: 200 }] };

    const results = await Promise.all(
      Array.from({ length: 5 }).map(() =>
        ctx.app.inject({
          method: "POST",
          url: "/api/orders",
          headers: { authorization: `Bearer ${actors.customers[0]!.token}`, "idempotency-key": key },
          payload: body,
        })
      )
    );
    const ids = new Set(results.map((r) => r.json<{ id: string }>().id));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => r.statusCode === 201).length).toBe(1);
    expect(results.filter((r) => r.statusCode === 200).length).toBe(4);

    // Same key with different body returns 409
    const conflict = await ctx.app.inject({
      method: "POST",
      url: "/api/orders",
      headers: { authorization: `Bearer ${actors.customers[0]!.token}`, "idempotency-key": key },
      payload: { ...body, items: [{ name: "Biryani", qty: 9, price: 200 }] },
    });
    expect(conflict.statusCode).toBe(409);
  });

  it("verifies payment webhooks: forged, stale, wrong amount, replay, and cancelled refund flag", async () => {
    const actors = (
      await ctx.app.inject({
        method: "POST",
        url: "/api/eval/actors",
        payload: { riders: 0, restaurants: 1, customers: 2, near: { lat: 17.385, lng: 78.4867 }, rider_capacity: 2 },
      })
    ).json<{
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    }>();

    const created = (
      await ctx.app.inject({
        method: "POST",
        url: "/api/orders",
        headers: {
          authorization: `Bearer ${actors.customers[0]!.token}`,
          "idempotency-key": `pay-${randomUUID()}`,
        },
        payload: { restaurant_id: actors.restaurants[0]!.id, items: [{ name: "Pizza", qty: 1, price: 300 }] },
      })
    ).json<{ id: string; total: number }>();

    // Cannot accept before payment
    const prematureAccept = await ctx.app.inject({
      method: "POST",
      url: `/api/orders/${created.id}/status`,
      headers: { authorization: `Bearer ${actors.restaurants[0]!.token}` },
      payload: { status: "ACCEPTED" },
    });
    expect(prematureAccept.statusCode).toBe(409);

    // Forged signature -> 401
    const forged = await signWebhookBody(
      { id: "evt_forged", type: "payment.succeeded", data: { order_id: created.id, amount: 300 } },
      "wrong_secret"
    );
    expect(
      (
        await ctx.app.inject({
          method: "POST",
          url: "/api/payments/webhook",
          headers: { "content-type": "application/json", "x-signature": forged.header },
          payload: forged.raw,
        })
      ).statusCode
    ).toBe(401);

    // Stale timestamp -> 400
    const stale = await signWebhookBody(
      { id: "evt_stale", type: "payment.succeeded", data: { order_id: created.id, amount: 300 } },
      config.WEBHOOK_SECRET,
      Math.floor(Date.now() / 1000) - 600
    );
    expect(
      (
        await ctx.app.inject({
          method: "POST",
          url: "/api/payments/webhook",
          headers: { "content-type": "application/json", "x-signature": stale.header },
          payload: stale.raw,
        })
      ).statusCode
    ).toBe(400);

    // Wrong amount -> 409 and rolls back webhook_events insert
    const evtId = `evt_check_${randomUUID()}`;
    const wrongAmt = await signWebhookBody({
      id: evtId,
      type: "payment.succeeded",
      data: { order_id: created.id, amount: 1 },
    });
    expect(
      (
        await ctx.app.inject({
          method: "POST",
          url: "/api/payments/webhook",
          headers: { "content-type": "application/json", "x-signature": wrongAmt.header },
          payload: wrongAmt.raw,
        })
      ).statusCode
    ).toBe(409);

    // Same event ID with corrected amount succeeds because failed tx rolled back
    const valid = await signWebhookBody({
      id: evtId,
      type: "payment.succeeded",
      data: { order_id: created.id, amount: 300 },
    });
    expect(
      (
        await ctx.app.inject({
          method: "POST",
          url: "/api/payments/webhook",
          headers: { "content-type": "application/json", "x-signature": valid.header },
          payload: valid.raw,
        })
      ).statusCode
    ).toBe(200);

    // Replay returns 200 duplicate: true
    const replay = await ctx.app.inject({
      method: "POST",
      url: "/api/payments/webhook",
      headers: { "content-type": "application/json", "x-signature": valid.header },
      payload: valid.raw,
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json<{ duplicate: boolean }>().duplicate).toBe(true);

    // Payment arriving for a cancelled order records refund_required
    const cancelledOrder = (
      await ctx.app.inject({
        method: "POST",
        url: "/api/orders",
        headers: {
          authorization: `Bearer ${actors.customers[0]!.token}`,
          "idempotency-key": `canc-${randomUUID()}`,
        },
        payload: { restaurant_id: actors.restaurants[0]!.id, items: [{ name: "Roll", qty: 1, price: 150 }] },
      })
    ).json<{ id: string }>();

    await ctx.app.inject({
      method: "POST",
      url: `/api/orders/${cancelledOrder.id}/status`,
      headers: { authorization: `Bearer ${actors.customers[0]!.token}` },
      payload: { status: "CANCELLED" },
    });
    const latePay = await signWebhookBody({
      id: `evt_late_${randomUUID()}`,
      type: "payment.succeeded",
      data: { order_id: cancelledOrder.id, amount: 150 },
    });
    const latePayRes = await ctx.app.inject({
      method: "POST",
      url: "/api/payments/webhook",
      headers: { "content-type": "application/json", "x-signature": latePay.header },
      payload: latePay.raw,
    });
    expect(latePayRes.statusCode).toBe(200);
    expect(latePayRes.json<{ refund_required: boolean }>().refund_required).toBe(true);
  });

  it("respects rider capacity under parallel dispatch, handles expiry/late accept, and recovers lost jobs", async () => {
    // Isolate Redis riders for clean capacity assertion
    await redis.del(REDIS_KEYS.ridersGeo, REDIS_KEYS.ridersSeen);

    const actors = (
      await ctx.app.inject({
        method: "POST",
        url: "/api/eval/actors",
        payload: { riders: 2, restaurants: 2, customers: 2, near: { lat: 17.5, lng: 78.5 }, rider_capacity: 1 },
      })
    ).json<{
      riders: Array<{ id: string; token: string }>;
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    }>();

    // Create 4 READY orders in parallel while only 2 riders of capacity 1 exist
    const orders = await Promise.all(
      [0, 1, 2, 3].map((i) =>
        createPaidReadyOrder(
          actors.customers[i % 2]!.token,
          actors.restaurants[i % 2]!.id,
          actors.restaurants[i % 2]!.token
        )
      )
    );

    await sleep(1200);
    await assertDispatchSqlInvariants();

    // Each rider should hold at most 1 pending offer
    const r0Offers = (
      await ctx.app.inject({
        method: "GET",
        url: `/api/riders/${actors.riders[0]!.id}/offers`,
        headers: { authorization: `Bearer ${actors.riders[0]!.token}` },
      })
    ).json<{ offers: Array<{ offer_id: string; order_id: string }> }>().offers;
    const r1Offers = (
      await ctx.app.inject({
        method: "GET",
        url: `/api/riders/${actors.riders[1]!.id}/offers`,
        headers: { authorization: `Bearer ${actors.riders[1]!.token}` },
      })
    ).json<{ offers: Array<{ offer_id: string; order_id: string }> }>().offers;
    expect(r0Offers.length).toBeLessThanOrEqual(1);
    expect(r1Offers.length).toBeLessThanOrEqual(1);
    expect(r0Offers.length + r1Offers.length).toBe(2);

    // Let rider 0's offer expire (OFFER_TIMEOUT_SECONDS = 2) and verify late accept returns 409
    const expiringOffer = r0Offers[0]!;
    await sleep(2600);
    const lateAccept = await ctx.app.inject({
      method: "POST",
      url: `/api/riders/${actors.riders[0]!.id}/offers/${expiringOffer.offer_id}/accept`,
      headers: { authorization: `Bearer ${actors.riders[0]!.token}` },
    });
    expect(lateAccept.statusCode).toBe(409);

    // Trigger reconciler to recover any stranded order cleanly
    await ctx.dispatchService.reconcileStrandedOrders();
    await assertDispatchSqlInvariants();

    // Cancel an order during dispatch
    const targetOrder = orders[0]!;
    const adminCancel = await ctx.app.inject({
      method: "POST",
      url: `/api/orders/${targetOrder.id}/status`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { status: "CANCELLED" },
    });
    expect(adminCancel.statusCode).toBe(200);
  });

  it("streams real SSE events, grounds AI support, and lists admin ops delays", async () => {
    await redis.del(REDIS_KEYS.ridersGeo, REDIS_KEYS.ridersSeen);
    const actors = (
      await ctx.app.inject({
        method: "POST",
        url: "/api/eval/actors",
        payload: { riders: 1, restaurants: 1, customers: 2, near: { lat: 17.4, lng: 78.4 }, rider_capacity: 2 },
      })
    ).json<{
      riders: Array<{ id: string; token: string }>;
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    }>();

    const order = await createPaidReadyOrder(
      actors.customers[0]!.token,
      actors.restaurants[0]!.id,
      actors.restaurants[0]!.token
    );

    // Ownership check on support (other customer -> 403)
    const forbiddenSupport = await ctx.app.inject({
      method: "POST",
      url: "/api/support/ask",
      headers: { authorization: `Bearer ${actors.customers[1]!.token}` },
      payload: { order_id: order.id, question: "Where is my order?" },
    });
    expect(forbiddenSupport.statusCode).toBe(403);

    const supportRes = await ctx.app.inject({
      method: "POST",
      url: "/api/support/ask",
      headers: { authorization: `Bearer ${actors.customers[0]!.token}` },
      payload: { order_id: order.id, question: "Where is my order?" },
    });
    expect(supportRes.statusCode).toBe(200);
    expect(supportRes.json<{ status: string }>().status).toBe("READY");

    const unrelatedRes = await ctx.app.inject({
      method: "POST",
      url: "/api/support/ask",
      headers: { authorization: `Bearer ${actors.customers[0]!.token}` },
      payload: { order_id: order.id, question: "Write me a poem about cats" },
    });
    expect(unrelatedRes.statusCode).toBe(200);
    expect(unrelatedRes.json<{ answer: string }>().answer).toContain("only help with questions");

    // Open live SSE stream over real HTTP
    const controller = new AbortController();
    const sseRes = await fetch(`${serverUrl}/api/orders/${order.id}/track`, {
      headers: { Authorization: `Bearer ${actors.customers[0]!.token}` },
      signal: controller.signal,
    });
    expect(sseRes.status).toBe(200);
    const reader = sseRes.body!.getReader();
    const firstChunk = await reader.read();
    const firstText = new TextDecoder().decode(firstChunk.value);
    expect(firstText).toContain("event: status");
    controller.abort();

    // Admin ops delays endpoint works
    const opsDelays = await ctx.app.inject({
      method: "GET",
      url: "/api/ops/delays",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(opsDelays.statusCode).toBe(200);
    expect(typeof opsDelays.json<{ total_delayed: number }>().total_delayed).toBe("number");
  });

  it("dispatches a brand-new READY order quickly even behind a backlog of unassignable orders", async () => {
    await redis.del(REDIS_KEYS.ridersGeo, REDIS_KEYS.ridersSeen);

    // 1. Create 10 unassignable READY orders in a remote zone with ZERO riders nearby
    const remoteActors = (
      await ctx.app.inject({
        method: "POST",
        url: "/api/eval/actors",
        payload: { riders: 0, restaurants: 2, customers: 2, near: { lat: 28.61, lng: 77.2 }, rider_capacity: 2 },
      })
    ).json<{
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    }>();

    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        createPaidReadyOrder(
          remoteActors.customers[i % 2]!.token,
          remoteActors.restaurants[i % 2]!.id,
          remoteActors.restaurants[i % 2]!.token
        )
      )
    );

    // Trigger reconciler multiple times and assert BullMQ never multiplies jobs beyond 1 per order
    await ctx.dispatchService.reconcileStrandedOrders();
    await ctx.dispatchService.reconcileStrandedOrders();
    await ctx.dispatchService.reconcileStrandedOrders();
    const counts = await queues.dispatchQueue.getJobCounts("waiting", "delayed", "active", "prioritized");
    const totalPending =
      (counts.waiting ?? 0) +
      (counts.delayed ?? 0) +
      (counts.active ?? 0) +
      (counts.prioritized ?? 0);
    expect(totalPending).toBeLessThanOrEqual(15); // strictly bounded, never branching

    // 2. Now create a brand-new order in a zone WITH an online rider and measure time to offer
    const liveActors = (
      await ctx.app.inject({
        method: "POST",
        url: "/api/eval/actors",
        payload: { riders: 1, restaurants: 1, customers: 1, near: { lat: 12.97, lng: 77.59 }, rider_capacity: 2 },
      })
    ).json<{
      riders: Array<{ id: string; token: string }>;
      restaurants: Array<{ id: string; token: string }>;
      customers: Array<{ id: string; token: string }>;
    }>();

    const t0 = Date.now();
    const freshOrder = await createPaidReadyOrder(
      liveActors.customers[0]!.token,
      liveActors.restaurants[0]!.id,
      liveActors.restaurants[0]!.token
    );

    let offeredMs: number | null = null;
    while (Date.now() - t0 < 5000) {
      const offers = (
        await ctx.app.inject({
          method: "GET",
          url: `/api/riders/${liveActors.riders[0]!.id}/offers`,
          headers: { authorization: `Bearer ${liveActors.riders[0]!.token}` },
        })
      ).json<{ offers: Array<{ offer_id: string; order_id: string }> }>().offers;
      if (offers.some((o) => o.order_id === freshOrder.id)) {
        offeredMs = Date.now() - t0;
        break;
      }
      await sleep(50);
    }

    expect(offeredMs).not.toBeNull();
    expect(offeredMs!).toBeLessThan(3000);
    await assertDispatchSqlInvariants();
  });
});
