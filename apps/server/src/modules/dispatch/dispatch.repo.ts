import type { DbClient, Queryable } from "../../platform/db/pool.js";

export interface LockedOrderForDispatch {
  id: string;
  restaurant_id: string;
  status: string;
  rider_id: string | null;
  ready_at: Date | null;
  dropoff_lat: number;
  dropoff_lng: number;
  restaurant_lat: number | null;
  restaurant_lng: number | null;
}

export interface RiderReadyOrderRow {
  id: string;
  restaurant_id: string;
  status: string;
  dropoff_lat: number;
  dropoff_lng: number;
  restaurant_lat: number | null;
  restaurant_lng: number | null;
}

export class DispatchRepo {
  async lockOrderForDispatch(db: DbClient, orderId: string): Promise<LockedOrderForDispatch | null> {
    const res = await db.query<LockedOrderForDispatch>(
      `SELECT o.id, o.restaurant_id, o.status, o.rider_id, o.ready_at,
              o.dropoff_lat, o.dropoff_lng,
              r.lat AS restaurant_lat, r.lng AS restaurant_lng
       FROM orders o
       JOIN users r ON r.id = o.restaurant_id
       WHERE o.id = $1
       FOR UPDATE OF o`,
      [orderId]
    );
    return res.rows[0] ?? null;
  }

  async getRiderReadyOrdersForBatching(db: DbClient, riderId: string): Promise<RiderReadyOrderRow[]> {
    const res = await db.query<RiderReadyOrderRow>(
      `SELECT o.id, o.restaurant_id, o.status, o.dropoff_lat, o.dropoff_lng,
              r.lat AS restaurant_lat, r.lng AS restaurant_lng
       FROM orders o
       JOIN users r ON r.id = o.restaurant_id
       WHERE o.rider_id = $1 AND o.status = 'READY'`,
      [riderId]
    );
    return res.rows;
  }

  async expireStalePendingOffersForOrder(db: DbClient, orderId: string): Promise<number> {
    const res = await db.query(
      `UPDATE offers
       SET state = 'EXPIRED', responded_at = now()
       WHERE order_id = $1 AND state = 'PENDING' AND expires_at <= now()`,
      [orderId]
    );
    return res.rowCount ?? 0;
  }

  async hasLivePendingOffer(db: DbClient, orderId: string): Promise<boolean> {
    const res = await db.query<{ exists: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM offers
         WHERE order_id = $1 AND state = 'PENDING' AND expires_at > now()
       ) AS exists`,
      [orderId]
    );
    return res.rows[0]?.exists === true;
  }

  async getRecentlyOfferedRiderIds(
    db: DbClient,
    orderId: string,
    windowSeconds: number
  ): Promise<Set<string>> {
    const res = await db.query<{ rider_id: string }>(
      `SELECT DISTINCT rider_id
       FROM offers
       WHERE order_id = $1
         AND created_at > now() - ($2::double precision * interval '1 second')`,
      [orderId, windowSeconds]
    );
    return new Set(res.rows.map((r) => r.rider_id));
  }

  async lockRiderSkipLocked(
    db: DbClient,
    riderId: string
  ): Promise<{ user_id: string; capacity: number } | null> {
    const res = await db.query<{ user_id: string; capacity: number }>(
      `SELECT user_id, capacity FROM riders WHERE user_id = $1 FOR UPDATE SKIP LOCKED`,
      [riderId]
    );
    return res.rows[0] ?? null;
  }

  // Separate SQL statement executed strictly AFTER acquiring rider row lock
  async countRiderLoad(db: DbClient, riderId: string): Promise<number> {
    const activeOrdersRes = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM orders
       WHERE rider_id = $1 AND status IN ('READY', 'PICKED_UP')`,
      [riderId]
    );
    const pendingOffersRes = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM offers
       WHERE rider_id = $1 AND state = 'PENDING' AND expires_at > now()`,
      [riderId]
    );
    return Number(activeOrdersRes.rows[0]?.cnt ?? 0) + Number(pendingOffersRes.rows[0]?.cnt ?? 0);
  }

  async insertOffer(
    db: DbClient,
    orderId: string,
    riderId: string,
    timeoutSeconds: number
  ): Promise<{ id: string; expires_at: Date }> {
    const res = await db.query<{ id: string; expires_at: Date }>(
      `INSERT INTO offers (order_id, rider_id, state, expires_at)
       VALUES ($1, $2, 'PENDING', now() + ($3::double precision * interval '1 second'))
       RETURNING id, expires_at`,
      [orderId, riderId, timeoutSeconds]
    );
    const row = res.rows[0];
    if (!row) throw new Error("Failed to insert offer");
    return row;
  }

  async expireOfferById(db: DbClient, offerId: string): Promise<{ orderId: string } | null> {
    const res = await db.query<{ order_id: string }>(
      `UPDATE offers
       SET state = 'EXPIRED', responded_at = now()
       WHERE id = $1 AND state = 'PENDING' AND expires_at <= now()
       RETURNING order_id`,
      [offerId]
    );
    const row = res.rows[0];
    return row ? { orderId: row.order_id } : null;
  }

  async expireAllOverdueOffers(db: Queryable): Promise<Array<{ offer_id: string; order_id: string }>> {
    const res = await db.query<{ id: string; order_id: string }>(
      `UPDATE offers
       SET state = 'EXPIRED', responded_at = now()
       WHERE state = 'PENDING' AND expires_at <= now()
       RETURNING id, order_id`
    );
    return res.rows.map((r) => ({ offer_id: r.id, order_id: r.order_id }));
  }

  async findStrandedReadyOrderIds(db: Queryable, limit = 100): Promise<string[]> {
    const res = await db.query<{ id: string }>(
      `SELECT o.id
       FROM orders o
       WHERE o.status = 'READY'
         AND o.rider_id IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM offers ofr
           WHERE ofr.order_id = o.id AND ofr.state = 'PENDING' AND ofr.expires_at > now()
         )
       ORDER BY COALESCE(o.ready_at, o.created_at) ASC
       LIMIT $1`,
      [limit]
    );
    return res.rows.map((r) => r.id);
  }

  async countWaitingReadyOrders(db: Queryable): Promise<number> {
    const res = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM orders WHERE status = 'READY' AND rider_id IS NULL`
    );
    return Number(res.rows[0]?.cnt ?? 0);
  }

  async markRidersOfflineBatch(db: Queryable, riderIds: string[]): Promise<void> {
    if (riderIds.length === 0) return;
    await db.query(
      "UPDATE riders SET is_online = false, updated_at = now() WHERE user_id = ANY($1::uuid[])",
      [riderIds]
    );
  }
}
