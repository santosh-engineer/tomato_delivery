import type { Logger } from "pino";
import type { DbPool } from "../../platform/db/pool.js";
import { isPgUniqueViolation, withTransaction } from "../../platform/db/pool.js";
import type { RedisClient } from "../../platform/redis/redis.js";
import { REDIS_KEYS } from "../../platform/redis/redis.js";
import {
  computeBackoffDelayMs,
  DISPATCH_PRIORITY,
  dispatchJobId,
  type AppQueues,
} from "../../platform/queue/queues.js";
import type { MetricsRegistry } from "../../platform/metrics/metrics.js";
import type { AppConfig } from "../../config.js";
import { OrdersRepo } from "../orders/orders.repo.js";
import { DispatchRepo } from "./dispatch.repo.js";
import { evaluateBatchCandidate, type BatchOrderInfo } from "./dispatch.batching.js";

export type DispatchOutcome =
  | {
      status: "offered";
      offerId: string;
      riderId: string;
      radiusM: number;
      expiresAt: Date;
      readyToOfferMs: number | null;
      txMs: number;
      candidatesChecked: number;
      batched: boolean;
    }
  | { status: "skipped"; reason: string }
  | { status: "no_candidate"; retryDelayMs: number; candidatesChecked: number };

export class DispatchService {
  private cachedSurge: { value: boolean; expiresAt: number } | null = null;

  constructor(
    private readonly pool: DbPool,
    private readonly redis: RedisClient,
    private readonly queues: AppQueues,
    private readonly repo: DispatchRepo,
    private readonly ordersRepo: OrdersRepo,
    private readonly metrics: MetricsRegistry,
    private readonly config: AppConfig,
    private readonly logger: Logger
  ) {}

  private async getOnlineCandidatesNear(
    lat: number,
    lng: number,
    radiusM: number
  ): Promise<string[]> {
    const raw = (await this.redis.geosearch(
      REDIS_KEYS.ridersGeo,
      "FROMLONLAT",
      lng,
      lat,
      "BYRADIUS",
      radiusM,
      "m",
      "ASC",
      "COUNT",
      80
    )) as string[];

    if (!raw || raw.length === 0) return [];

    // Filter strictly by last-seen timestamp in Redis
    const minSeenSec = Math.floor(Date.now() / 1000) - this.config.RIDER_OFFLINE_SECONDS;
    const pipe = this.redis.pipeline();
    for (const riderId of raw) {
      pipe.zscore(REDIS_KEYS.ridersSeen, riderId);
    }
    const scores = await pipe.exec();

    const online: string[] = [];
    for (let i = 0; i < raw.length; i++) {
      const riderId = raw[i];
      const scoreRaw = scores?.[i]?.[1];
      if (!riderId || scoreRaw === null || scoreRaw === undefined) continue;
      const seenAt = Number(scoreRaw);
      if (Number.isFinite(seenAt) && seenAt >= minSeenSec) {
        online.push(riderId);
      }
    }
    return online;
  }

  private async buildRadiusSteps(attempt: number): Promise<number[]> {
    const base = this.config.DISPATCH_RADIUS_M;
    const max = this.config.DISPATCH_MAX_RADIUS_M;
    if (!this.config.SURGE_ENABLED) {
      return [base];
    }

    // Avoid redundant COUNT(*) + ZCOUNT queries on every dead-order retry by caching for 2s
    const now = Date.now();
    let isSurge = false;
    if (this.cachedSurge && this.cachedSurge.expiresAt > now) {
      isSurge = this.cachedSurge.value;
    } else if (attempt <= 1) {
      const [waitingOrders, onlineCount] = await Promise.all([
        this.repo.countWaitingReadyOrders(this.pool),
        this.redis.zcount(
          REDIS_KEYS.ridersSeen,
          Math.floor(now / 1000) - this.config.RIDER_OFFLINE_SECONDS,
          "+inf"
        ),
      ]);
      isSurge = waitingOrders > onlineCount;
      this.cachedSurge = { value: isSurge, expiresAt: now + 2000 };
    }

    if (isSurge) {
      const mid = Math.min(max, Math.round(base * 1.75));
      return Array.from(new Set([base, mid, max]));
    }
    return max > base ? [base, max] : [base];
  }

  async dispatchOrder(
    orderId: string,
    attempt = 0,
    enqueuedAt?: number
  ): Promise<DispatchOutcome> {
    const startMs = Date.now();
    const queueWaitMs = enqueuedAt ? Math.max(0, startMs - enqueuedAt) : null;
    const radiusSteps = await this.buildRadiusSteps(attempt);

    let expiredCount = 0;
    let timeToOfferMs: number | null = null;
    let candidatesChecked = 0;
    let batched = false;
    let chosenRadiusM = radiusSteps[0] ?? this.config.DISPATCH_RADIUS_M;

    const txStartMs = Date.now();
    let outcome: DispatchOutcome;
    try {
      outcome = await withTransaction(this.pool, async (client) => {
        // 1. Lock order row FOR UPDATE
        const order = await this.repo.lockOrderForDispatch(client, orderId);
        if (!order) return { status: "skipped" as const, reason: "order_not_found" };
        if (order.status !== "READY" || order.rider_id !== null) {
          return { status: "skipped" as const, reason: "order_not_dispatchable" };
        }

        // 2. Expire stale pending offers; stop if a live one exists
        expiredCount = await this.repo.expireStalePendingOffersForOrder(client, orderId);
        if (await this.repo.hasLivePendingOffer(client, orderId)) {
          return { status: "skipped" as const, reason: "live_offer_exists" };
        }

        const restLat = order.restaurant_lat ?? 17.385;
        const restLng = order.restaurant_lng ?? 78.4867;
        const recentOffered = await this.repo.getRecentlyOfferedRiderIds(
          client,
          orderId,
          Math.max(10, this.config.OFFER_TIMEOUT_SECONDS * 2)
        );

        const candidateBatchInfo: BatchOrderInfo = {
          orderId,
          restaurantId: order.restaurant_id,
          status: order.status,
          restaurant: { lat: restLat, lng: restLng },
          dropoff: { lat: order.dropoff_lat, lng: order.dropoff_lng },
        };

        // 3. Try nearest candidates across radius steps (deprioritize recently offered)
        for (const radiusM of radiusSteps) {
          const candidates = await this.getOnlineCandidatesNear(restLat, restLng, radiusM);
          if (candidates.length === 0) continue;

          const fresh = candidates.filter((id) => !recentOffered.has(id));
          const stale = candidates.filter((id) => recentOffered.has(id));
          const orderedCandidates = [...fresh, ...stale];

          // Prefer idle riders or route-compatible batched riders; only fall back to non-matching busy riders if none are available
          let fallbackBusyRiderId: string | null = null;

          for (const candidateId of orderedCandidates) {
            candidatesChecked += 1;
            // 4. Lock rider SKIP LOCKED (global lock order: order -> rider)
            const rider = await this.repo.lockRiderSkipLocked(client, candidateId);
            if (!rider) continue;

            // 5. Separate load count statement AFTER acquiring rider row lock
            const load = await this.repo.countRiderLoad(client, rider.user_id);
            if (load >= rider.capacity) continue;

            let batchedWithOrderId: string | null = null;
            let addedDetourM: number | null = null;

            if (this.config.BATCHING_ENABLED && load > 0) {
              const existingReady = await this.repo.getRiderReadyOrdersForBatching(
                client,
                rider.user_id
              );
              const match = existingReady
                .map((ex) => ({
                  orderId: ex.id,
                  decision: evaluateBatchCandidate(
                    {
                      orderId: ex.id,
                      restaurantId: ex.restaurant_id,
                      status: ex.status,
                      restaurant: {
                        lat: ex.restaurant_lat ?? restLat,
                        lng: ex.restaurant_lng ?? restLng,
                      },
                      dropoff: { lat: ex.dropoff_lat, lng: ex.dropoff_lng },
                    },
                    candidateBatchInfo
                  ),
                }))
                .find((m) => m.decision.eligible);

              if (match && match.decision.eligible) {
                batchedWithOrderId = match.orderId;
                addedDetourM = match.decision.addedDetourM;
                batched = true;
              } else {
                if (!fallbackBusyRiderId) fallbackBusyRiderId = rider.user_id;
                continue;
              }
            }

            // 6. Insert offer (protected by partial unique index offers_one_pending_per_order)
            const offer = await this.repo.insertOffer(
              client,
              orderId,
              rider.user_id,
              this.config.OFFER_TIMEOUT_SECONDS
            );
            await this.ordersRepo.insertEvent(client, orderId, "OFFER_CREATED", null, {
              offer_id: offer.id,
              rider_id: rider.user_id,
              radius_m: radiusM,
              expires_at: offer.expires_at.toISOString(),
              ...(batchedWithOrderId
                ? { batched: true, batched_with_order_id: batchedWithOrderId, added_detour_m: addedDetourM }
                : {}),
            });

            chosenRadiusM = radiusM;
            if (order.ready_at) {
              timeToOfferMs = Math.max(0, Date.now() - order.ready_at.getTime());
            }

            return {
              status: "offered" as const,
              offerId: offer.id,
              riderId: rider.user_id,
              radiusM: chosenRadiusM,
              expiresAt: offer.expires_at,
              readyToOfferMs: timeToOfferMs,
              txMs: Date.now() - txStartMs,
              candidatesChecked,
              batched,
            };
          }

          if (fallbackBusyRiderId) {
            const rider = await this.repo.lockRiderSkipLocked(client, fallbackBusyRiderId);
            if (rider && (await this.repo.countRiderLoad(client, rider.user_id)) < rider.capacity) {
              const offer = await this.repo.insertOffer(
                client,
                orderId,
                rider.user_id,
                this.config.OFFER_TIMEOUT_SECONDS
              );
              await this.ordersRepo.insertEvent(client, orderId, "OFFER_CREATED", null, {
                offer_id: offer.id,
                rider_id: rider.user_id,
                radius_m: radiusM,
                expires_at: offer.expires_at.toISOString(),
              });
              chosenRadiusM = radiusM;
              if (order.ready_at) {
                timeToOfferMs = Math.max(0, Date.now() - order.ready_at.getTime());
              }
              return {
                status: "offered" as const,
                offerId: offer.id,
                riderId: rider.user_id,
                radiusM: chosenRadiusM,
                expiresAt: offer.expires_at,
                readyToOfferMs: timeToOfferMs,
                txMs: Date.now() - txStartMs,
                candidatesChecked,
                batched: false,
              };
            }
          }
        }

        const retryDelayMs = computeBackoffDelayMs(attempt);
        return { status: "no_candidate" as const, retryDelayMs, candidatesChecked };
      });
    } catch (err) {
      if (isPgUniqueViolation(err, "offers_one_pending_per_order")) {
        return { status: "skipped", reason: "concurrent_offer_created" };
      }
      throw err;
    }

    const totalTxMs = Date.now() - txStartMs;

    if (expiredCount > 0) {
      this.metrics.offersExpired += expiredCount;
    }

    if (outcome.status === "offered") {
      this.metrics.offersCreated += 1;
      if (timeToOfferMs !== null) {
        this.metrics.recordTimeToOffer(timeToOfferMs);
      }

      // 7. After commit, enqueue delayed expiry job
      const delayMs = Math.max(250, Math.round(this.config.OFFER_TIMEOUT_SECONDS * 1000) + 150);
      await this.queues.offerExpiryQueue.add(
        "expire-offer",
        { offerId: outcome.offerId, orderId },
        { delay: delayMs, jobId: `expire-${outcome.offerId}` }
      );
      this.logger.info(
        {
          orderId,
          offerId: outcome.offerId,
          riderId: outcome.riderId,
          radius_m: outcome.radiusM,
          attempt,
          ready_to_offer_ms: timeToOfferMs,
          queue_wait_ms: queueWaitMs,
          tx_ms: totalTxMs,
          candidates_checked: outcome.candidatesChecked,
          batched: outcome.batched,
        },
        "Created dispatch offer"
      );
    } else if (outcome.status === "no_candidate") {
      this.logger.debug(
        {
          orderId,
          attempt,
          retry_delay_ms: outcome.retryDelayMs,
          queue_wait_ms: queueWaitMs,
          tx_ms: totalTxMs,
          candidates_checked: outcome.candidatesChecked,
        },
        "No candidate available; scheduling backed-off retry"
      );
    }

    return outcome;
  }

  async expireOffer(offerId: string, orderId: string): Promise<boolean> {
    const expired = await withTransaction(this.pool, async (client) => {
      const order = await this.ordersRepo.findByIdForUpdate(client, orderId);
      if (!order) return null;
      const result = await this.repo.expireOfferById(client, offerId);
      if (!result) return null;
      await this.ordersRepo.insertEvent(client, orderId, "OFFER_EXPIRED", null, {
        offer_id: offerId,
      });
      return { shouldRedispatch: order.status === "READY" && order.rider_id === null };
    });

    if (!expired) return false;
    this.metrics.offersExpired += 1;

    if (expired.shouldRedispatch) {
      await this.enqueueDispatch(orderId, { isRetry: false, attempt: 0, forceReplaceDone: true });
    }
    return true;
  }

  /**
   * Deduplicated enqueue: at most ONE dispatch job per order exists in BullMQ at any time.
   * Fresh READY orders get priority 1; reconciler / backoff retries get priority 10.
   */
  async enqueueDispatch(
    orderId: string,
    options: { isRetry?: boolean; attempt?: number; delayMs?: number; forceReplaceDone?: boolean } = {}
  ): Promise<boolean> {
    const jobId = dispatchJobId(orderId);
    const existing = await this.queues.dispatchQueue.getJob(jobId);

    if (existing) {
      const state = await existing.getState();
      if (state === "waiting" || state === "active" || state === "delayed" || state === "prioritized") {
        // Already queued or actively retrying — never spawn duplicate job trees!
        return false;
      }
      if (options.forceReplaceDone || state === "completed" || state === "failed") {
        await existing.remove().catch(() => {});
      }
    }

    const isRetry = options.isRetry ?? false;
    await this.queues.dispatchQueue.add(
      "dispatch-order",
      {
        orderId,
        attempt: options.attempt ?? 0,
        enqueuedAt: Date.now(),
        isRetry,
      },
      {
        jobId,
        priority: isRetry ? DISPATCH_PRIORITY.retry : DISPATCH_PRIORITY.fresh,
        delay: options.delayMs ?? 0,
      }
    );
    return true;
  }

  async reconcileStrandedOrders(): Promise<number> {
    const overdue = await this.repo.expireAllOverdueOffers(this.pool);
    if (overdue.length > 0) {
      this.metrics.offersExpired += overdue.length;
    }

    const strandedIds = await this.repo.findStrandedReadyOrderIds(this.pool, 100);
    if (strandedIds.length === 0) return 0;

    let enqueued = 0;
    for (const orderId of strandedIds) {
      // Only enqueue if no active/waiting/delayed job already exists; mark as low-priority retry
      const added = await this.enqueueDispatch(orderId, {
        isRetry: true,
        attempt: 4,
        forceReplaceDone: true,
      });
      if (added) enqueued += 1;
    }

    if (enqueued > 0) {
      this.metrics.reconcilerReenqueued += enqueued;
      this.logger.info(
        { count: enqueued, scanned: strandedIds.length },
        "Reconciler re-enqueued stranded READY orders (deduplicated)"
      );
    }
    return enqueued;
  }

  async sweepOfflineRiders(): Promise<number> {
    const cutoffSec = Math.floor(Date.now() / 1000) - this.config.RIDER_OFFLINE_SECONDS;
    const staleIds = await this.redis.zrangebyscore(REDIS_KEYS.ridersSeen, "-inf", cutoffSec);
    if (staleIds.length === 0) return 0;

    const pipe = this.redis.pipeline();
    pipe.zrem(REDIS_KEYS.ridersGeo, ...staleIds);
    pipe.zrem(REDIS_KEYS.ridersSeen, ...staleIds);
    for (const id of staleIds) {
      pipe.hset(`${REDIS_KEYS.riderMetaPrefix}${id}`, { online: "0" });
    }
    await pipe.exec();

    await this.repo.markRidersOfflineBatch(this.pool, staleIds);
    this.logger.info({ count: staleIds.length }, "Swept offline riders from Redis GEO");
    return staleIds.length;
  }
}
