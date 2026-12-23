import type { Queryable } from "../../platform/db/pool.js";
import type { OrderStatus } from "./orders.state.js";

export interface OrderRow {
  id: string;
  customer_id: string;
  restaurant_id: string;
  rider_id: string | null;
  status: OrderStatus;
  total_paise: number;
  dropoff_lat: number;
  dropoff_lng: number;
  paid_at: Date | null;
  refund_required: boolean;
  idempotency_key: string;
  request_hash: string;
  accepted_at: Date | null;
  ready_at: Date | null;
  picked_up_at: Date | null;
  delivered_at: Date | null;
  cancelled_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface OrderItemRow {
  id: string;
  order_id: string;
  menu_item_id: string | null;
  name: string;
  qty: number;
  price_paise: number;
}

export interface OrderEventRow {
  id: string;
  order_id: string;
  type: string;
  actor_id: string | null;
  at: Date;
  data: Record<string, unknown>;
}

export interface OrderWithContextRow extends OrderRow {
  restaurant_name: string;
  restaurant_lat: number | null;
  restaurant_lng: number | null;
  restaurant_prep_minutes: number;
  customer_name: string;
  rider_name: string | null;
}

export class OrdersRepo {
  async findById(db: Queryable, orderId: string): Promise<OrderRow | null> {
    const res = await db.query<OrderRow>("SELECT * FROM orders WHERE id = $1", [orderId]);
    return res.rows[0] ?? null;
  }

  async findByIdForUpdate(db: Queryable, orderId: string): Promise<OrderRow | null> {
    const res = await db.query<OrderRow>("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    return res.rows[0] ?? null;
  }

  async findWithContext(db: Queryable, orderId: string): Promise<OrderWithContextRow | null> {
    const res = await db.query<OrderWithContextRow>(
      `SELECT o.*,
              r.name AS restaurant_name,
              r.lat AS restaurant_lat,
              r.lng AS restaurant_lng,
              r.prep_minutes AS restaurant_prep_minutes,
              c.name AS customer_name,
              ri.name AS rider_name
       FROM orders o
       JOIN users r ON r.id = o.restaurant_id
       JOIN users c ON c.id = o.customer_id
       LEFT JOIN users ri ON ri.id = o.rider_id
       WHERE o.id = $1`,
      [orderId]
    );
    return res.rows[0] ?? null;
  }

  async findByIdempotencyKey(
    db: Queryable,
    customerId: string,
    idempotencyKey: string
  ): Promise<OrderRow | null> {
    const res = await db.query<OrderRow>(
      "SELECT * FROM orders WHERE customer_id = $1 AND idempotency_key = $2",
      [customerId, idempotencyKey]
    );
    return res.rows[0] ?? null;
  }

  async insertOrder(
    db: Queryable,
    params: {
      customerId: string;
      restaurantId: string;
      totalPaise: number;
      dropoffLat: number;
      dropoffLng: number;
      idempotencyKey: string;
      requestHash: string;
    }
  ): Promise<OrderRow> {
    const res = await db.query<OrderRow>(
      `INSERT INTO orders (
         customer_id, restaurant_id, status, total_paise,
         dropoff_lat, dropoff_lng, idempotency_key, request_hash
       )
       VALUES ($1, $2, 'PLACED', $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        params.customerId,
        params.restaurantId,
        params.totalPaise,
        params.dropoffLat,
        params.dropoffLng,
        params.idempotencyKey,
        params.requestHash,
      ]
    );
    const row = res.rows[0];
    if (!row) throw new Error("Failed to insert order");
    return row;
  }

  async insertOrderItems(
    db: Queryable,
    orderId: string,
    items: Array<{ menuItemId: string | null; name: string; qty: number; pricePaise: number }>
  ): Promise<OrderItemRow[]> {
    const inserted: OrderItemRow[] = [];
    for (const item of items) {
      const res = await db.query<OrderItemRow>(
        `INSERT INTO order_items (order_id, menu_item_id, name, qty, price_paise)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [orderId, item.menuItemId, item.name, item.qty, item.pricePaise]
      );
      if (res.rows[0]) inserted.push(res.rows[0]);
    }
    return inserted;
  }

  async getItemsByOrderId(db: Queryable, orderId: string): Promise<OrderItemRow[]> {
    const res = await db.query<OrderItemRow>(
      "SELECT * FROM order_items WHERE order_id = $1 ORDER BY name ASC",
      [orderId]
    );
    return res.rows;
  }

  async getEventsByOrderId(db: Queryable, orderId: string): Promise<OrderEventRow[]> {
    const res = await db.query<OrderEventRow>(
      "SELECT id::text, order_id, type, actor_id, at, data FROM order_events WHERE order_id = $1 ORDER BY at ASC, id ASC",
      [orderId]
    );
    return res.rows;
  }

  async insertEvent(
    db: Queryable,
    orderId: string,
    type: string,
    actorId: string | null,
    data: Record<string, unknown> = {}
  ): Promise<void> {
    await db.query(
      "INSERT INTO order_events (order_id, type, actor_id, data) VALUES ($1, $2, $3, $4::jsonb)",
      [orderId, type, actorId, JSON.stringify(data)]
    );
  }

  async insertOutbox(
    db: Queryable,
    topic: string,
    payload: Record<string, unknown>
  ): Promise<void> {
    await db.query("INSERT INTO outbox (topic, payload) VALUES ($1, $2::jsonb)", [
      topic,
      JSON.stringify(payload),
    ]);
  }

  async updateOrderStatus(
    db: Queryable,
    orderId: string,
    nextStatus: OrderStatus
  ): Promise<OrderRow> {
    const tsColumn =
      nextStatus === "ACCEPTED"
        ? ", accepted_at = now()"
        : nextStatus === "READY"
          ? ", ready_at = now()"
          : nextStatus === "PICKED_UP"
            ? ", picked_up_at = now()"
            : nextStatus === "DELIVERED"
              ? ", delivered_at = now()"
              : nextStatus === "CANCELLED"
                ? ", cancelled_at = now()"
                : "";

    const res = await db.query<OrderRow>(
      `UPDATE orders SET status = $2, updated_at = now()${tsColumn} WHERE id = $1 RETURNING *`,
      [orderId, nextStatus]
    );
    const row = res.rows[0];
    if (!row) throw new Error("Failed to update order status");
    return row;
  }

  async cancelPendingOffers(db: Queryable, orderId: string): Promise<number> {
    const res = await db.query(
      `UPDATE offers
       SET state = 'CANCELLED', responded_at = now()
       WHERE order_id = $1 AND state = 'PENDING'`,
      [orderId]
    );
    return res.rowCount ?? 0;
  }

  async listOrdersForUser(
    db: Queryable,
    role: "customer" | "restaurant" | "rider" | "admin",
    userId: string,
    limit = 100
  ): Promise<OrderWithContextRow[]> {
    const whereClause =
      role === "customer"
        ? "WHERE o.customer_id = $1"
        : role === "restaurant"
          ? "WHERE o.restaurant_id = $1"
          : role === "rider"
            ? "WHERE o.rider_id = $1"
            : "";

    const params = role === "admin" ? [limit] : [userId, limit];
    const limitParam = role === "admin" ? "$1" : "$2";

    const res = await db.query<OrderWithContextRow>(
      `SELECT o.*,
              r.name AS restaurant_name,
              r.lat AS restaurant_lat,
              r.lng AS restaurant_lng,
              r.prep_minutes AS restaurant_prep_minutes,
              c.name AS customer_name,
              ri.name AS rider_name
       FROM orders o
       JOIN users r ON r.id = o.restaurant_id
       JOIN users c ON c.id = o.customer_id
       LEFT JOIN users ri ON ri.id = o.rider_id
       ${whereClause}
       ORDER BY o.created_at DESC
       LIMIT ${limitParam}`,
      params
    );
    return res.rows;
  }

  async getActiveOrderIdsForRider(db: Queryable, riderId: string): Promise<string[]> {
    const res = await db.query<{ id: string }>(
      `SELECT id FROM orders WHERE rider_id = $1 AND status IN ('READY', 'PICKED_UP')`,
      [riderId]
    );
    return res.rows.map((r) => r.id);
  }
}
