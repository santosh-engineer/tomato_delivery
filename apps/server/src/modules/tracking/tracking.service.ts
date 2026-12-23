import type { DbPool } from "../../platform/db/pool.js";
import type { RedisClient } from "../../platform/redis/redis.js";
import { REDIS_KEYS } from "../../platform/redis/redis.js";
import { Errors } from "../../platform/errors/app-error.js";
import type { AuthUser } from "../../platform/auth/jwt.js";
import type { AppConfig } from "../../config.js";
import { OrdersRepo } from "../orders/orders.repo.js";
import { computeEta, type EtaResult, type GeoPoint } from "./tracking.eta.js";

export interface RiderPositionSnapshot {
  lat: number;
  lng: number;
  seen_at: number;
  age_seconds: number;
  stale: boolean;
}

export interface TrackingSnapshot {
  order_id: string;
  status: string;
  paid_at: string | null;
  rider_id: string | null;
  rider_name: string | null;
  restaurant_location: GeoPoint | null;
  dropoff: GeoPoint;
  rider_location: RiderPositionSnapshot | null;
  eta: EtaResult;
  updated_at: string;
}

export class TrackingService {
  constructor(
    private readonly pool: DbPool,
    private readonly redis: RedisClient,
    private readonly ordersRepo: OrdersRepo,
    private readonly config: AppConfig
  ) {}

  async getRiderPosition(riderId: string): Promise<RiderPositionSnapshot | null> {
    const meta = await this.redis.hgetall(`${REDIS_KEYS.riderMetaPrefix}${riderId}`);
    if (!meta.lat || !meta.lng || !meta.seen_at) {
      return null;
    }
    const lat = Number(meta.lat);
    const lng = Number(meta.lng);
    const seenAt = Number(meta.seen_at);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(seenAt)) {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const ageSeconds = Math.max(0, nowSec - seenAt);
    return {
      lat,
      lng,
      seen_at: seenAt,
      age_seconds: ageSeconds,
      stale: ageSeconds > this.config.RIDER_OFFLINE_SECONDS,
    };
  }

  async buildSnapshot(orderId: string): Promise<TrackingSnapshot | null> {
    const order = await this.ordersRepo.findWithContext(this.pool, orderId);
    if (!order) return null;

    const riderLocation = order.rider_id ? await this.getRiderPosition(order.rider_id) : null;
    const restaurantLocation =
      order.restaurant_lat !== null && order.restaurant_lng !== null
        ? { lat: order.restaurant_lat, lng: order.restaurant_lng }
        : null;
    const dropoff = { lat: order.dropoff_lat, lng: order.dropoff_lng };

    const eta = computeEta({
      status: order.status,
      restaurantLocation,
      dropoffLocation: dropoff,
      riderLocation: riderLocation ? { lat: riderLocation.lat, lng: riderLocation.lng } : null,
      riderLocationAgeSeconds: riderLocation ? riderLocation.age_seconds : null,
      acceptedAt: order.accepted_at,
      prepMinutes: order.restaurant_prep_minutes || this.config.DEFAULT_PREP_MINUTES,
      roadFactor: this.config.ROAD_FACTOR,
      riderSpeedMps: this.config.RIDER_SPEED_MPS,
      riderOfflineSeconds: this.config.RIDER_OFFLINE_SECONDS,
    });

    return {
      order_id: order.id,
      status: order.status,
      paid_at: order.paid_at ? order.paid_at.toISOString() : null,
      rider_id: order.rider_id,
      rider_name: order.rider_name,
      restaurant_location: restaurantLocation,
      dropoff,
      rider_location: riderLocation,
      eta,
      updated_at: order.updated_at.toISOString(),
    };
  }

  async assertCanTrack(actor: AuthUser, orderId: string): Promise<void> {
    const order = await this.ordersRepo.findById(this.pool, orderId);
    if (!order) throw Errors.notFound("Order not found");
    if (actor.role !== "admin" && order.customer_id !== actor.id) {
      throw Errors.forbidden("Only the owning customer or admin can track this order");
    }
  }

  async publishTrackingUpdate(orderId: string): Promise<void> {
    const snapshot = await this.buildSnapshot(orderId);
    if (!snapshot) return;
    const channel = `${REDIS_KEYS.orderChannelPrefix}${orderId}`;
    const pipe = this.redis.pipeline();
    pipe.publish(
      channel,
      JSON.stringify({
        event: "status",
        data: {
          order_id: snapshot.order_id,
          status: snapshot.status,
          paid_at: snapshot.paid_at,
          rider_id: snapshot.rider_id,
          rider_name: snapshot.rider_name,
          updated_at: snapshot.updated_at,
        },
      })
    );
    if (snapshot.rider_location) {
      pipe.publish(
        channel,
        JSON.stringify({
          event: "location",
          data: {
            order_id: snapshot.order_id,
            rider_id: snapshot.rider_id,
            ...snapshot.rider_location,
          },
        })
      );
    }
    pipe.publish(
      channel,
      JSON.stringify({
        event: "eta",
        data: {
          order_id: snapshot.order_id,
          ...snapshot.eta,
        },
      })
    );
    await pipe.exec();
  }

  async publishRiderLocationToOrder(orderId: string, riderId: string, lat: number, lng: number, seenAt: number): Promise<void> {
    const channel = `${REDIS_KEYS.orderChannelPrefix}${orderId}`;
    const snapshot = await this.buildSnapshot(orderId);
    const pipe = this.redis.pipeline();
    pipe.publish(
      channel,
      JSON.stringify({
        event: "location",
        data: {
          order_id: orderId,
          rider_id: riderId,
          lat,
          lng,
          seen_at: seenAt,
          age_seconds: 0,
          stale: false,
        },
      })
    );
    if (snapshot) {
      pipe.publish(
        channel,
        JSON.stringify({
          event: "eta",
          data: {
            order_id: orderId,
            ...snapshot.eta,
          },
        })
      );
    }
    await pipe.exec();
  }
}
