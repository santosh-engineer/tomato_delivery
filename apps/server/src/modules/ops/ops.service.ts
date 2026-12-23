import type { DbPool } from "../../platform/db/pool.js";
import type { RedisClient } from "../../platform/redis/redis.js";
import { REDIS_KEYS } from "../../platform/redis/redis.js";
import type { MetricsRegistry } from "../../platform/metrics/metrics.js";
import type { AppConfig } from "../../config.js";
import type { OrderStatus } from "../orders/orders.state.js";
import {
  buildDelayThresholdsFromConfig,
  classifyDelayReason,
  type DelayReason,
} from "../support/support.delays.js";

interface ActiveOrderRow {
  id: string;
  status: OrderStatus;
  paid_at: Date | null;
  rider_id: string | null;
  restaurant_name: string;
  customer_name: string;
  rider_name: string | null;
  created_at: Date;
  accepted_at: Date | null;
  ready_at: Date | null;
  picked_up_at: Date | null;
}

export class OpsService {
  constructor(
    private readonly pool: DbPool,
    private readonly redis: RedisClient,
    private readonly metrics: MetricsRegistry,
    private readonly config: AppConfig
  ) {}

  async getDelays() {
    const res = await this.pool.query<ActiveOrderRow>(
      `SELECT o.id, o.status, o.paid_at, o.rider_id,
              r.name AS restaurant_name,
              c.name AS customer_name,
              ri.name AS rider_name,
              o.created_at, o.accepted_at, o.ready_at, o.picked_up_at
       FROM orders o
       JOIN users r ON r.id = o.restaurant_id
       JOIN users c ON c.id = o.customer_id
       LEFT JOIN users ri ON ri.id = o.rider_id
       WHERE o.status NOT IN ('DELIVERED', 'CANCELLED')
       ORDER BY o.created_at ASC
       LIMIT 500`
    );

    const thresholds = buildDelayThresholdsFromConfig(this.config);
    const counts: Partial<Record<DelayReason, number>> = {};
    const delayed: Array<{
      order_id: string;
      status: OrderStatus;
      reason: DelayReason;
      elapsed_minutes: number;
      restaurant_name: string;
      customer_name: string;
      rider_name: string | null;
    }> = [];

    for (const row of res.rows) {
      const info = classifyDelayReason(
        {
          status: row.status,
          paidAt: row.paid_at,
          riderId: row.rider_id,
          createdAt: row.created_at,
          acceptedAt: row.accepted_at,
          readyAt: row.ready_at,
          pickedUpAt: row.picked_up_at,
        },
        thresholds
      );
      if (info.isLate) {
        counts[info.reason] = (counts[info.reason] ?? 0) + 1;
        delayed.push({
          order_id: row.id,
          status: row.status,
          reason: info.reason,
          elapsed_minutes: info.elapsedMinutes,
          restaurant_name: row.restaurant_name,
          customer_name: row.customer_name,
          rider_name: row.rider_name,
        });
      }
    }

    return {
      total_delayed: delayed.length,
      counts,
      orders: delayed,
    };
  }

  async getOverview() {
    const [statusCountsRes, unassignedRes, pendingOffersRes, onlineRidersCount] =
      await Promise.all([
        this.pool.query<{ status: string; cnt: string }>(
          "SELECT status, COUNT(*)::text AS cnt FROM orders GROUP BY status"
        ),
        this.pool.query<{ cnt: string }>(
          "SELECT COUNT(*)::text AS cnt FROM orders WHERE status = 'READY' AND rider_id IS NULL"
        ),
        this.pool.query<{ cnt: string }>(
          "SELECT COUNT(*)::text AS cnt FROM offers WHERE state = 'PENDING' AND expires_at > now()"
        ),
        this.redis.zcount(
          REDIS_KEYS.ridersSeen,
          Math.floor(Date.now() / 1000) - this.config.RIDER_OFFLINE_SECONDS,
          "+inf"
        ),
      ]);

    const ordersByStatus: Record<string, number> = {
      PLACED: 0,
      ACCEPTED: 0,
      READY: 0,
      PICKED_UP: 0,
      DELIVERED: 0,
      CANCELLED: 0,
    };
    for (const row of statusCountsRes.rows) {
      ordersByStatus[row.status] = Number(row.cnt);
    }

    const delays = await this.getDelays();

    return {
      orders_by_status: ordersByStatus,
      unassigned_ready_orders: Number(unassignedRes.rows[0]?.cnt ?? 0),
      active_pending_offers: Number(pendingOffersRes.rows[0]?.cnt ?? 0),
      online_riders: onlineRidersCount,
      delayed_orders: delays.total_delayed,
      delay_counts: delays.counts,
      metrics: this.metrics.snapshot(),
    };
  }
}
