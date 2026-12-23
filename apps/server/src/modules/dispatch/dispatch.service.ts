import type { Logger } from "pino";
import type { DbPool } from "../../platform/db/pool.js";
import { isPgUniqueViolation, withTransaction } from "../../platform/db/pool.js";
import type { RedisClient } from "../../platform/redis/redis.js";
import { REDIS_KEYS } from "../../platform/redis/redis.js";
import type { AppQueues } from "../../platform/queue/queues.js";
import type { MetricsRegistry } from "../../platform/metrics/metrics.js";
import type { AppConfig } from "../../config.js";
import { OrdersRepo } from "../orders/orders.repo.js";
import { DispatchRepo } from "./dispatch.repo.js";
import { evaluateBatchCandidate, type BatchOrderInfo } from "./dispatch.batching.js";

export type DispatchOutcome =
  | { status: "offered"; offerId: string; riderId: string; radiusM: number; expiresAt: Date }
  | { status: "skipped"; reason: string }
  | { status: "no_candidate"; retryDelayMs: number };

export class DispatchService {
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

  private async buildRadiusSteps(): Promise<number[]> {
    const base = this.config.DISPATCH_RADIUS_M;
    const max = this.config.DISPATCH_MAX_RADIUS_M;
    if (!this.config.SURGE_ENABLED) {
      return [base];
    }

    const [waitingOrders, onlineCount] = await Promise.all([
      this.repo.countWaitingReadyOrders(this.pool),
      this.redis.zcount(
        REDIS_KEYS.ridersSeen,
        Math.floor(Date.now() / 1000) - this.config.RIDER_OFFLINE_SECONDS,
        "+inf"
      ),
    ]);

    if (waitingOrders > onlineCount) {
      const mid = Math.min(max, Math.round(base * 1.75));
      return Array.from(new Set([base, mid, max]));
    }
    return max > base ? [base, max] : [base];
  }

  async dispatchOrder(orderId: string, attempt = 0): Promise<DispatchOutcome> {
    const radiusSteps = await this.buildRadiusSteps();

    let expiredCount = 0;
    let timeToOfferMs: number | null = null;
    let chosenRadiusM = radiusSteps[0] ?? this.config.DISPATCH_RADIUS_M;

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

        // 3. Try nearest candidates across radius steps (deprioritize recently offered)
        for (const radiusM of radiusSteps) {
          const candidates = await this.getOnlineCandidatesNear(restLat, restLng, radiusM);
          if (candidates.length === 0) continue;

          const fresh = candidates.filter((id) => !recentOffered.has(id));
          const stale = candidates.filter((id) => recentOffered.has(id));
          const orderedCandidates = [...fresh, ...stale];

          // 4-6. Lock rider SKIP LOCKED -> separate load count -> batching check -> insert offer
          const candidateBatchInfo: BatchOrderInfo = {
            orderId,
            restaurantId: order.restaurant_id,
            status: order.status,
            restaurant: { lat: restLat, lng: restLng },
            dropoff: { lat: order.dropoff_lat, lng: order.dropoff_lng },
          };

          // Prefer idle riders or route-compatible batched riders; only fall back to non-matching busy riders if none are available
          let fallbackBusyCandidate: { userId: string } | null = null;

          for (const candidateId of orderedCandidates) {
            const rider = await this.repo.lockRiderSkipLocked(client, candidateId);
            if (!rider) continue;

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
              } else {
                // Save as fallback only if no idle or route-compatible rider exists in this radius step
                if (!fallbackBusyCandidate) fallbackBusyCandidate = { userId: rider.user_id };
                continue;
              }
            }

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
            };
          }

          if (fallbackBusyCandidate) {
            const rider = await this.repo.lockRiderSkipLocked(client, fallbackBusyCandidate.userId);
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
              };
            }
          }
        }

        const retryDelayMs = Math.min(10_000, 600 * Math.pow(2, Math.min(attempt, 5)));
        return { status: "no_candidate" as const, retryDelayMs };
      });
    } catch (err) {
      if (isPgUniqueViolation(err, "offers_one_pending_per_order")) {
        return { status: "skipped", reason: "concurrent_offer_created" };
      }
      throw err;
    }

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
        { orderId, offerId: outcome.offerId, riderId: outcome.riderId, radiusM: outcome.radiusM },
        "Created dispatch offer"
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
      await this.enqueueDispatch(orderId, `retry-after-expire-${offerId}`);
    }
    return true;
  }

  async enqueueDispatch(orderId: string, jobId?: string, delayMs = 0): Promise<void> {
    await this.queues.dispatchQueue.add(
      "dispatch-order",
      { orderId, attempt: 0 },
      {
        jobId: jobId ?? `dispatch-${orderId}-${Date.now()}`,
        delay: delayMs,
      }
    );
  }

  async reconcileStrandedOrders(): Promise<number> {
    const overdue = await this.repo.expireAllOverdueOffers(this.pool);
    if (overdue.length > 0) {
      this.metrics.offersExpired += overdue.length;
    }

    const strandedIds = await this.repo.findStrandedReadyOrderIds(this.pool, 100);
    if (strandedIds.length === 0) return 0;

    for (const orderId of strandedIds) {
      await this.enqueueDispatch(orderId, `reconcile-${orderId}-${Math.floor(Date.now() / 1000)}`);
    }
    this.metrics.reconcilerReenqueued += strandedIds.length;
    this.logger.info({ count: strandedIds.length }, "Reconciler re-enqueued stranded READY orders");
    return strandedIds.length;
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
