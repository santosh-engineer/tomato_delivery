import type { Queryable } from "../../platform/db/pool.js";
import type { UserRole } from "../../platform/auth/jwt.js";

export interface UserRow {
  id: string;
  role: UserRole;
  email: string;
  password_hash: string;
  name: string;
  cuisine: string | null;
  prep_minutes: number;
  lat: number | null;
  lng: number | null;
  is_eval: boolean;
  is_demo: boolean;
  created_at: Date;
}

export interface MenuItemRow {
  id: string;
  restaurant_id: string;
  name: string;
  description: string | null;
  price_paise: number;
  available: boolean;
}

export interface CreateUserParams {
  role: UserRole;
  email: string;
  passwordHash: string;
  name: string;
  cuisine?: string | null;
  prepMinutes?: number;
  lat?: number | null;
  lng?: number | null;
  isEval?: boolean;
  isDemo?: boolean;
}

export class AuthRepo {
  async findByEmail(db: Queryable, email: string): Promise<UserRow | null> {
    const res = await db.query<UserRow>(
      `SELECT id, role, email, password_hash, name, cuisine, prep_minutes, lat, lng, is_eval, is_demo, created_at
       FROM users WHERE email = $1`,
      [email]
    );
    return res.rows[0] ?? null;
  }

  async findById(db: Queryable, id: string): Promise<UserRow | null> {
    const res = await db.query<UserRow>(
      `SELECT id, role, email, password_hash, name, cuisine, prep_minutes, lat, lng, is_eval, is_demo, created_at
       FROM users WHERE id = $1`,
      [id]
    );
    return res.rows[0] ?? null;
  }

  async createUser(db: Queryable, params: CreateUserParams): Promise<UserRow> {
    const res = await db.query<UserRow>(
      `INSERT INTO users (role, email, password_hash, name, cuisine, prep_minutes, lat, lng, is_eval, is_demo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, role, email, password_hash, name, cuisine, prep_minutes, lat, lng, is_eval, is_demo, created_at`,
      [
        params.role,
        params.email,
        params.passwordHash,
        params.name,
        params.cuisine ?? null,
        params.prepMinutes ?? 15,
        params.lat ?? null,
        params.lng ?? null,
        params.isEval ?? false,
        params.isDemo ?? false,
      ]
    );
    const row = res.rows[0];
    if (!row) throw new Error("Failed to insert user");
    return row;
  }

  async updateUserProfile(
    db: Queryable,
    userId: string,
    fields: {
      name?: string;
      lat?: number;
      lng?: number;
      cuisine?: string;
      prepMinutes?: number;
    }
  ): Promise<UserRow | null> {
    const res = await db.query<UserRow>(
      `UPDATE users
       SET name = COALESCE($2, name),
           lat = COALESCE($3, lat),
           lng = COALESCE($4, lng),
           cuisine = COALESCE($5, cuisine),
           prep_minutes = COALESCE($6, prep_minutes)
       WHERE id = $1
       RETURNING id, role, email, password_hash, name, cuisine, prep_minutes, lat, lng, is_eval, is_demo, created_at`,
      [
        userId,
        fields.name ?? null,
        fields.lat ?? null,
        fields.lng ?? null,
        fields.cuisine ?? null,
        fields.prepMinutes ?? null,
      ]
    );
    return res.rows[0] ?? null;
  }

  async getRiderCapacity(db: Queryable, userId: string): Promise<number | null> {
    const res = await db.query<{ capacity: number }>(
      "SELECT capacity FROM riders WHERE user_id = $1",
      [userId]
    );
    return res.rows[0]?.capacity ?? null;
  }

  async updateRiderCapacity(db: Queryable, userId: string, capacity: number): Promise<void> {
    await db.query(
      `UPDATE riders SET capacity = $2, updated_at = now() WHERE user_id = $1`,
      [userId, capacity]
    );
  }

  async createRiderRecord(
    db: Queryable,
    userId: string,
    capacity: number,
    isOnline = false
  ): Promise<void> {
    await db.query(
      `INSERT INTO riders (user_id, capacity, is_online)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET capacity = EXCLUDED.capacity, is_online = EXCLUDED.is_online`,
      [userId, capacity, isOnline]
    );
  }

  async listRestaurants(db: Queryable): Promise<UserRow[]> {
    const res = await db.query<UserRow>(
      `SELECT id, role, email, password_hash, name, cuisine, prep_minutes, lat, lng, is_eval, is_demo, created_at
       FROM users
       WHERE role = 'restaurant' AND is_eval = false
       ORDER BY name ASC`
    );
    return res.rows;
  }

  async listMenuItems(
    db: Queryable,
    restaurantId: string,
    includeUnavailable = false
  ): Promise<MenuItemRow[]> {
    const filter = includeUnavailable ? "" : "AND available = true";
    const res = await db.query<MenuItemRow>(
      `SELECT id, restaurant_id, name, description, price_paise, available
       FROM menu_items
       WHERE restaurant_id = $1 ${filter}
       ORDER BY available DESC, name ASC`,
      [restaurantId]
    );
    return res.rows;
  }

  async createMenuItem(
    db: Queryable,
    params: {
      restaurantId: string;
      name: string;
      description: string | null;
      pricePaise: number;
      available: boolean;
    }
  ): Promise<MenuItemRow> {
    const res = await db.query<MenuItemRow>(
      `INSERT INTO menu_items (restaurant_id, name, description, price_paise, available)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, restaurant_id, name, description, price_paise, available`,
      [params.restaurantId, params.name, params.description, params.pricePaise, params.available]
    );
    const row = res.rows[0];
    if (!row) throw new Error("Failed to insert menu item");
    return row;
  }

  async updateMenuItem(
    db: Queryable,
    restaurantId: string,
    itemId: string,
    fields: {
      name?: string;
      description?: string | null;
      pricePaise?: number;
      available?: boolean;
    }
  ): Promise<MenuItemRow | null> {
    const hasDescription = fields.description !== undefined;
    const res = await db.query<MenuItemRow>(
      `UPDATE menu_items
       SET name = COALESCE($3, name),
           description = CASE WHEN $4::boolean THEN $5 ELSE description END,
           price_paise = COALESCE($6, price_paise),
           available = COALESCE($7, available)
       WHERE id = $1 AND restaurant_id = $2
       RETURNING id, restaurant_id, name, description, price_paise, available`,
      [
        itemId,
        restaurantId,
        fields.name ?? null,
        hasDescription,
        fields.description ?? null,
        fields.pricePaise ?? null,
        fields.available ?? null,
      ]
    );
    return res.rows[0] ?? null;
  }

  async deleteMenuItem(db: Queryable, restaurantId: string, itemId: string): Promise<boolean> {
    const res = await db.query(
      "DELETE FROM menu_items WHERE id = $1 AND restaurant_id = $2",
      [itemId, restaurantId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async listDemoUsers(db: Queryable): Promise<UserRow[]> {
    const res = await db.query<UserRow>(
      `SELECT id, role, email, password_hash, name, cuisine, prep_minutes, lat, lng, is_eval, is_demo, created_at
       FROM users
       WHERE is_demo = true AND role IN ('customer', 'restaurant', 'rider')
       ORDER BY role ASC, name ASC`
    );
    return res.rows;
  }
}
