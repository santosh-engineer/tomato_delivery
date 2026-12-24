import type { DbPool } from "../../platform/db/pool.js";
import { withTransaction } from "../../platform/db/pool.js";
import type { RedisClient } from "../../platform/redis/redis.js";
import { REDIS_KEYS } from "../../platform/redis/redis.js";
import { Errors } from "../../platform/errors/app-error.js";
import type { AuthUser } from "../../platform/auth/jwt.js";
import type { MetricsRegistry } from "../../platform/metrics/metrics.js";
import { OrdersRepo } from "../orders/orders.repo.js";
import { OrdersService, paiseToRupees } from "../orders/orders.service.js";
import type { TrackingService } from "../tracking/tracking.service.js";
import type { DispatchService } from "../dispatch/dispatch.service.js";
import { RidersRepo } from "./riders.repo.js";
import type { LocationPingInput } from "./riders.schema.js";

export class RidersService {
  private onOfferDeclined: ((orderId: string) => Promise<void>) | null = null;

  constructor(
    private readonly pool: DbPool,
    private readonly redis: RedisClient,
    private readonly repo: RidersRepo,
    private readonly ordersRepo: OrdersRepo,
    private readonly ordersService: OrdersService,
    private readonly trackingService: TrackingService,
    private readonly metrics: MetricsRegistry
  ) {}

  setOfferDeclinedHook(fn: DispatchService["enqueueDispatch"]): void {
    this.onOfferDeclined = async (orderId: string) => {
      await fn(orderId, { isRetry: false, attempt: 0, forceReplaceDone: true });
    };
  }

  assertRiderSelf(actor: AuthUser, riderId: string): void {
    if (actor.role !== "rider" || actor.id !== riderId) {
      throw Errors.forbidden("Authenticated rider does not match requested rider ID");
    }
  }

  async recordLocationPing(actor: AuthUser, riderId: string, ping: LocationPingInput): Promise<void> {
    this.assertRiderSelf(actor, riderId);
    const nowSec = Math.floor(Date.now() / 1000);

    // Hot path: strictly ONE Redis pipeline, ZERO PostgreSQL writes
    const pipe = this.redis.pipeline();
    pipe.geoadd(REDIS_KEYS.ridersGeo, ping.lng, ping.lat, riderId);
    pipe.zadd(REDIS_KEYS.ridersSeen, nowSec, riderId);
    pipe.hset(`${REDIS_KEYS.riderMetaPrefix}${riderId}`, {
      lat: String(ping.lat),
      lng: String(ping.lng),
      seen_at: String(nowSec),
      online: "1",
    });
    pipe.expire(`${REDIS_KEYS.riderMetaPrefix}${riderId}`, 3600);
    pipe.smembers(`rider:active_orders:${riderId}`);
    const results = await pipe.exec();

    this.metrics.locationPings += 1;

    // Fan out to SSE subscribers for any active orders this rider carries
    const activeOrdersRaw = results?.[4]?.[1];
    if (Array.isArray(activeOrdersRaw) && activeOrdersRaw.length > 0) {
      await Promise.allSettled(
        activeOrdersRaw
          .filter((id): id is string => typeof id === "string")
          .map((orderId) =>
            this.trackingService.publishRiderLocationToOrder(
              orderId,
              riderId,
              ping.lat,
              ping.lng,
              nowSec
            )
          )
      );
    }
  }

  async setOnlineStatus(
    actor: AuthUser,
    riderId: string,
    online: boolean,
    lat?: number,
    lng?: number
  ) {
    this.assertRiderSelf(actor, riderId);
    await this.repo.setOnlineStatus(this.pool, riderId, online);

    if (online) {
      const profile = await this.repo.getRiderProfile(this.pool, riderId);
      const useLat = lat ?? profile?.lat ?? 17.385;
      const useLng = lng ?? profile?.lng ?? 78.4867;
      await this.recordLocationPing(actor, riderId, { lat: useLat, lng: useLng });
    } else {
      const pipe = this.redis.pipeline();
      pipe.zrem(REDIS_KEYS.ridersGeo, riderId);
      pipe.zrem(REDIS_KEYS.ridersSeen, riderId);
      pipe.hset(`${REDIS_KEYS.riderMetaPrefix}${riderId}`, { online: "0" });
      await pipe.exec();
    }

    return { online };
  }

  async listOffers(actor: AuthUser, riderId: string) {
    this.assertRiderSelf(actor, riderId);
    const rows = await this.repo.listPendingOffersForRider(this.pool, riderId);
    return {
      offers: rows.map((row) => ({
        offer_id: row.id,
        order_id: row.order_id,
        expires_at: row.expires_at.toISOString(),
        restaurant_name: row.restaurant_name,
        restaurant_location:
          row.restaurant_lat !== null && row.restaurant_lng !== null
            ? { lat: row.restaurant_lat, lng: row.restaurant_lng }
            : null,
        dropoff: { lat: row.dropoff_lat, lng: row.dropoff_lng },
        total: paiseToRupees(row.total_paise),
      })),
    };
  }

  async acceptOffer(actor: AuthUser, riderId: string, offerId: string) {
    this.assertRiderSelf(actor, riderId);

    const lookup = await this.repo.findOfferById(this.pool, offerId);
    if (!lookup) {
      throw Errors.notFound("Offer not found");
    }
    if (lookup.rider_id !== actor.id) {
      throw Errors.forbidden("Offer belongs to a different rider");
    }

    const result = await withTransaction(this.pool, async (client) => {
      // Lock order FIRST (global lock ordering: order -> offer/rider)
      const order = await this.ordersRepo.findByIdForUpdate(client, lookup.order_id);
      if (!order) {
        throw Errors.notFound("Order not found");
      }

      // Re-read offer under lock using database clock
      const offer = await this.repo.findOfferForUpdateWithClock(client, offerId);
      if (!offer) {
        throw Errors.notFound("Offer not found");
      }
      if (offer.rider_id !== actor.id) {
        throw Errors.forbidden("Offer belongs to a different rider");
      }

      // Idempotent repeat accept by the winning rider
      if (offer.state === "ACCEPTED" && order.rider_id === actor.id) {
        return {
          status: "accepted" as const,
          replayed: true,
          orderId: order.id,
          offerId: offer.id,
          acceptLatencyMs: 0,
        };
      }

      if (offer.state !== "PENDING" || !offer.not_expired) {
        if (offer.state === "PENDING" && !offer.not_expired) {
          await client.query(
            "UPDATE offers SET state = 'EXPIRED', responded_at = now() WHERE id = $1",
            [offer.id]
          );
        }
        throw Errors.conflict("OFFER_EXPIRED", "Offer has expired or is no longer active");
      }

      if (order.status !== "READY" || order.rider_id !== null) {
        await client.query(
          "UPDATE offers SET state = 'CANCELLED', responded_at = now() WHERE id = $1",
          [offer.id]
        );
        throw Errors.conflict("OFFER_EXPIRED", "Order is no longer available for assignment");
      }

      await client.query(
        "UPDATE offers SET state = 'ACCEPTED', responded_at = now() WHERE id = $1",
        [offer.id]
      );
      await client.query(
        "UPDATE orders SET rider_id = $2, updated_at = now() WHERE id = $1",
        [order.id, actor.id]
      );
      await this.ordersRepo.insertEvent(client, order.id, "RIDER_ASSIGNED", actor.id, {
        offer_id: offer.id,
        rider_id: actor.id,
      });
      await this.ordersRepo.insertOutbox(client, "order.status", {
        orderId: order.id,
        status: order.status,
        riderId: actor.id,
      });

      const acceptLatencyMs = Math.max(0, Date.now() - offer.created_at.getTime());
      return {
        status: "accepted" as const,
        replayed: false,
        orderId: order.id,
        offerId: offer.id,
        acceptLatencyMs,
      };
    });

    if (!result.replayed) {
      this.metrics.offersAccepted += 1;
      this.metrics.recordTimeToAccept(result.acceptLatencyMs);
    }

    await this.ordersService.syncRiderActiveOrdersCache(actor.id);

    return {
      status: result.status,
      offer_id: result.offerId,
      order_id: result.orderId,
      rider_id: actor.id,
      replayed: result.replayed,
    };
  }

  async declineOffer(actor: AuthUser, riderId: string, offerId: string) {
    this.assertRiderSelf(actor, riderId);

    const lookup = await this.repo.findOfferById(this.pool, offerId);
    if (!lookup) throw Errors.notFound("Offer not found");
    if (lookup.rider_id !== actor.id) throw Errors.forbidden("Offer belongs to a different rider");

    const declined = await withTransaction(this.pool, async (client) => {
      const order = await this.ordersRepo.findByIdForUpdate(client, lookup.order_id);
      if (!order) throw Errors.notFound("Order not found");
      const offer = await this.repo.findOfferForUpdateWithClock(client, offerId);
      if (!offer) throw Errors.notFound("Offer not found");
      if (offer.rider_id !== actor.id) throw Errors.forbidden("Offer belongs to a different rider");

      if (offer.state !== "PENDING") {
        throw Errors.conflict("OFFER_EXPIRED", "Offer is no longer pending");
      }

      await client.query(
        "UPDATE offers SET state = 'CANCELLED', responded_at = now() WHERE id = $1",
        [offer.id]
      );
      await this.ordersRepo.insertEvent(client, order.id, "OFFER_DECLINED", actor.id, {
        offer_id: offer.id,
        rider_id: actor.id,
      });

      return {
        orderId: order.id,
        offerId: offer.id,
        shouldRedispatch: order.status === "READY" && order.rider_id === null,
      };
    });

    this.metrics.offersCancelled += 1;
    if (declined.shouldRedispatch && this.onOfferDeclined) {
      await this.onOfferDeclined(declined.orderId);
    }

    return {
      status: "declined" as const,
      offer_id: declined.offerId,
      order_id: declined.orderId,
    };
  }

  async getActiveState(actor: AuthUser, riderId: string) {
    this.assertRiderSelf(actor, riderId);
    const profile = await this.repo.getRiderProfile(this.pool, riderId);
    if (!profile) throw Errors.notFound("Rider profile not found");
    const deliveries = await this.repo.getActiveDeliveries(this.pool, riderId);
    const meta = await this.redis.hgetall(`${REDIS_KEYS.riderMetaPrefix}${riderId}`);
    const seenAt = meta.seen_at ? Number(meta.seen_at) : null;
    const isRedisOnline = meta.online === "1" && seenAt !== null && Date.now() / 1000 - seenAt <= 60;

    return {
      rider_id: riderId,
      capacity: profile.capacity,
      online: profile.is_online || isRedisOnline,
      location:
        meta.lat && meta.lng ? { lat: Number(meta.lat), lng: Number(meta.lng) } : null,
      active_deliveries: deliveries.map((d) => ({
        id: d.id,
        status: d.status,
        total: paiseToRupees(d.total_paise),
        restaurant_name: d.restaurant_name,
        restaurant_location:
          d.restaurant_lat !== null && d.restaurant_lng !== null
            ? { lat: d.restaurant_lat, lng: d.restaurant_lng }
            : null,
        customer_name: d.customer_name,
        dropoff: { lat: d.dropoff_lat, lng: d.dropoff_lng },
        ready_at: d.ready_at ? d.ready_at.toISOString() : null,
        picked_up_at: d.picked_up_at ? d.picked_up_at.toISOString() : null,
      })),
    };
  }
}
