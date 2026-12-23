import { Worker } from "bullmq";
import type { Logger } from "pino";
import type { DbPool } from "../../platform/db/pool.js";
import { withTransaction } from "../../platform/db/pool.js";
import { createRedisClient } from "../../platform/redis/redis.js";
import {
  QUEUE_NAMES,
  type AppQueues,
  type DispatchJobData,
  type OfferExpiryJobData,
} from "../../platform/queue/queues.js";
import type { AppConfig } from "../../config.js";
import type { TrackingService } from "../tracking/tracking.service.js";
import type { DispatchService } from "./dispatch.service.js";

export interface BackgroundRuntime {
  stop: () => Promise<void>;
}

interface OutboxRow {
  id: string;
  topic: string;
  payload: Record<string, unknown>;
}

export function startBackgroundRuntime(deps: {
  pool: DbPool;
  queues: AppQueues;
  dispatchService: DispatchService;
  trackingService: TrackingService;
  config: AppConfig;
  logger: Logger;
}): BackgroundRuntime {
  const dispatchConn = createRedisClient(deps.config.REDIS_URL, { forBullMq: true });
  const expiryConn = createRedisClient(deps.config.REDIS_URL, { forBullMq: true });

  const dispatchWorker = new Worker<DispatchJobData>(
    QUEUE_NAMES.dispatch,
    async (job) => {
      const attempt = job.data.attempt ?? 0;
      const result = await deps.dispatchService.dispatchOrder(job.data.orderId, attempt);
      if (result.status === "no_candidate") {
        await deps.queues.dispatchQueue.add(
          "dispatch-order",
          { orderId: job.data.orderId, attempt: attempt + 1 },
          {
            delay: result.retryDelayMs,
            jobId: `dispatch-retry-${job.data.orderId}-${attempt + 1}-${Date.now()}`,
          }
        );
      }
    },
    { connection: dispatchConn, concurrency: 12 }
  );

  const expiryWorker = new Worker<OfferExpiryJobData>(
    QUEUE_NAMES.offerExpiry,
    async (job) => {
      await deps.dispatchService.expireOffer(job.data.offerId, job.data.orderId);
    },
    { connection: expiryConn, concurrency: 12 }
  );

  dispatchWorker.on("failed", (job, err) => {
    deps.logger.error({ jobId: job?.id, err }, "Dispatch worker job failed");
  });
  expiryWorker.on("failed", (job, err) => {
    deps.logger.error({ jobId: job?.id, err }, "Offer expiry worker job failed");
  });

  let outboxBusy = false;
  const outboxTimer = setInterval(async () => {
    if (outboxBusy) return;
    outboxBusy = true;
    try {
      await drainOutboxBatch(deps.pool, deps.dispatchService, deps.trackingService, deps.logger);
    } catch (err) {
      deps.logger.error({ err }, "Outbox poll failed");
    } finally {
      outboxBusy = false;
    }
  }, deps.config.OUTBOX_POLL_INTERVAL_MS);

  let reconcileBusy = false;
  const reconcilerTimer = setInterval(async () => {
    if (reconcileBusy) return;
    reconcileBusy = true;
    try {
      await deps.dispatchService.reconcileStrandedOrders();
    } catch (err) {
      deps.logger.error({ err }, "Reconciler tick failed");
    } finally {
      reconcileBusy = false;
    }
  }, deps.config.RECONCILER_INTERVAL_MS);

  let sweeperBusy = false;
  const sweeperTimer = setInterval(async () => {
    if (sweeperBusy) return;
    sweeperBusy = true;
    try {
      await deps.dispatchService.sweepOfflineRiders();
    } catch (err) {
      deps.logger.error({ err }, "Offline rider sweeper failed");
    } finally {
      sweeperBusy = false;
    }
  }, deps.config.SWEEPER_INTERVAL_MS);

  return {
    stop: async () => {
      clearInterval(outboxTimer);
      clearInterval(reconcilerTimer);
      clearInterval(sweeperTimer);
      await Promise.allSettled([dispatchWorker.close(), expiryWorker.close()]);
      await Promise.allSettled([dispatchConn.quit(), expiryConn.quit()]);
    },
  };
}

async function drainOutboxBatch(
  pool: DbPool,
  dispatchService: DispatchService,
  trackingService: TrackingService,
  logger: Logger
): Promise<void> {
  // Claim a batch in a fast transaction, then release the connection BEFORE
  // calling Redis/BullMQ or buildSnapshot (prevents holding a DB lock while borrowing another pool conn).
  const rows = await withTransaction(pool, async (client) => {
    const res = await client.query<OutboxRow>(
      `SELECT id::text, topic, payload
       FROM outbox
       WHERE published_at IS NULL
         AND attempts < 20
       ORDER BY id ASC
       LIMIT 50
       FOR UPDATE SKIP LOCKED`
    );
    if (res.rows.length > 0) {
      await client.query(
        "UPDATE outbox SET attempts = attempts + 1 WHERE id = ANY($1::bigint[])",
        [res.rows.map((r) => r.id)]
      );
    }
    return res.rows;
  });

  if (rows.length === 0) return;

  const publishedIds: string[] = [];
  for (const row of rows) {
    try {
      const orderId = typeof row.payload.orderId === "string" ? row.payload.orderId : null;
      if (row.topic === "dispatch.order" && orderId) {
        await dispatchService.enqueueDispatch(orderId, `outbox-${row.id}`);
      } else if (row.topic === "order.status" && orderId) {
        await trackingService.publishTrackingUpdate(orderId);
      }
      publishedIds.push(row.id);
    } catch (err) {
      logger.error({ outboxId: row.id, topic: row.topic, err }, "Failed to publish outbox row");
      await pool
        .query("UPDATE outbox SET last_error = $2 WHERE id = $1::bigint", [
          row.id,
          err instanceof Error ? err.message : String(err),
        ])
        .catch(() => {});
    }
  }

  if (publishedIds.length > 0) {
    await pool.query("UPDATE outbox SET published_at = now() WHERE id = ANY($1::bigint[])", [
      publishedIds,
    ]);
  }

  if (rows.length >= 50) {
    setImmediate(() => {
      drainOutboxBatch(pool, dispatchService, trackingService, logger).catch(() => {});
    });
  }
}
