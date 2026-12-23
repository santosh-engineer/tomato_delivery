import type { Queryable } from "../../platform/db/pool.js";

export interface OfferRow {
  id: string;
  order_id: string;
  rider_id: string;
  state: "PENDING" | "ACCEPTED" | "EXPIRED" | "CANCELLED";
  expires_at: Date;
  created_at: Date;
  responded_at: Date | null;
}

export interface OfferWithOrderRow extends OfferRow {
  total_paise: number;
  dropoff_lat: number;
  dropoff_lng: number;
  restaurant_name: string;
  restaurant_lat: number | null;
  restaurant_lng: number | null;
}

export class RidersRepo {
  async findOfferById(db: Queryable, offerId: string): Promise<OfferRow | null> {
    const res = await db.query<OfferRow>("SELECT * FROM offers WHERE id = $1", [offerId]);
    return res.rows[0] ?? null;
  }

  async findOfferForUpdateWithClock(
    db: Queryable,
    offerId: string
  ): Promise<(OfferRow & { not_expired: boolean }) | null> {
    const res = await db.query<OfferRow & { not_expired: boolean }>(
      `SELECT *, (expires_at > now()) AS not_expired
       FROM offers
       WHERE id = $1
       FOR UPDATE`,
      [offerId]
    );
    return res.rows[0] ?? null;
  }

  async listPendingOffersForRider(db: Queryable, riderId: string): Promise<OfferWithOrderRow[]> {
    const res = await db.query<OfferWithOrderRow>(
      `SELECT ofr.*,
              o.total_paise,
              o.dropoff_lat,
              o.dropoff_lng,
              r.name AS restaurant_name,
              r.lat AS restaurant_lat,
              r.lng AS restaurant_lng
       FROM offers ofr
       JOIN orders o ON o.id = ofr.order_id
       JOIN users r ON r.id = o.restaurant_id
       WHERE ofr.rider_id = $1
         AND ofr.state = 'PENDING'
         AND ofr.expires_at > now()
         AND o.status = 'READY'
         AND o.rider_id IS NULL
       ORDER BY ofr.created_at ASC`,
      [riderId]
    );
    return res.rows;
  }

  async getRiderProfile(
    db: Queryable,
    riderId: string
  ): Promise<{ user_id: string; capacity: number; is_online: boolean; lat: number | null; lng: number | null } | null> {
    const res = await db.query<{
      user_id: string;
      capacity: number;
      is_online: boolean;
      lat: number | null;
      lng: number | null;
    }>(
      `SELECT r.user_id, r.capacity, r.is_online, u.lat, u.lng
       FROM riders r
       JOIN users u ON u.id = r.user_id
       WHERE r.user_id = $1`,
      [riderId]
    );
    return res.rows[0] ?? null;
  }

  async setOnlineStatus(db: Queryable, riderId: string, online: boolean): Promise<void> {
    await db.query(
      "UPDATE riders SET is_online = $2, updated_at = now() WHERE user_id = $1",
      [riderId, online]
    );
  }

  async getActiveDeliveries(db: Queryable, riderId: string) {
    const res = await db.query<{
      id: string;
      status: string;
      total_paise: number;
      dropoff_lat: number;
      dropoff_lng: number;
      restaurant_name: string;
      restaurant_lat: number | null;
      restaurant_lng: number | null;
      customer_name: string;
      ready_at: Date | null;
      picked_up_at: Date | null;
    }>(
      `SELECT o.id, o.status, o.total_paise, o.dropoff_lat, o.dropoff_lng,
              r.name AS restaurant_name, r.lat AS restaurant_lat, r.lng AS restaurant_lng,
              c.name AS customer_name, o.ready_at, o.picked_up_at
       FROM orders o
       JOIN users r ON r.id = o.restaurant_id
       JOIN users c ON c.id = o.customer_id
       WHERE o.rider_id = $1 AND o.status IN ('READY', 'PICKED_UP')
       ORDER BY o.updated_at ASC`,
      [riderId]
    );
    return res.rows;
  }
}
