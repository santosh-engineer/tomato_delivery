import type { DbPool } from "../../platform/db/pool.js";
import { isPgUniqueViolation, withTransaction } from "../../platform/db/pool.js";
import { Errors } from "../../platform/errors/app-error.js";
import type { JwtService, AuthUser } from "../../platform/auth/jwt.js";
import { hashPassword, verifyPassword } from "../../platform/auth/password.js";
import type { AppConfig } from "../../config.js";
import { AuthRepo, type MenuItemRow, type UserRow } from "./auth.repo.js";
import type {
  CreateMenuItemInput,
  LoginInput,
  RegisterInput,
  UpdateMenuItemInput,
  UpdateProfileInput,
} from "./auth.schema.js";

export interface PublicUser {
  id: string;
  role: AuthUser["role"];
  email: string;
  name: string;
  lat: number | null;
  lng: number | null;
  cuisine?: string | null;
  prep_minutes?: number;
  capacity?: number;
}

function toPublicUser(row: UserRow, capacity?: number | null): PublicUser {
  return {
    id: row.id,
    role: row.role,
    email: row.email,
    name: row.name,
    lat: row.lat,
    lng: row.lng,
    ...(row.role === "restaurant"
      ? { cuisine: row.cuisine, prep_minutes: row.prep_minutes }
      : {}),
    ...(row.role === "rider" && typeof capacity === "number" ? { capacity } : {}),
  };
}

function toMenuItemDto(item: MenuItemRow) {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    price: Number((item.price_paise / 100).toFixed(2)),
    available: item.available,
  };
}

export class AuthService {
  constructor(
    private readonly pool: DbPool,
    private readonly repo: AuthRepo,
    private readonly jwt: JwtService,
    private readonly config: AppConfig
  ) {}

  async register(input: RegisterInput): Promise<{ token: string; user: PublicUser }> {
    const passwordHash = await hashPassword(input.password);
    try {
      const user = await withTransaction(this.pool, async (client) => {
        const created = await this.repo.createUser(client, {
          role: input.role,
          email: input.email,
          passwordHash,
          name: input.name,
          cuisine: input.cuisine ?? null,
          lat: input.lat ?? 17.385,
          lng: input.lng ?? 78.4867,
        });
        if (input.role === "rider") {
          await this.repo.createRiderRecord(client, created.id, input.capacity ?? 2, false);
        }
        return created;
      });
      const token = await this.jwt.sign({
        id: user.id,
        role: user.role,
        email: user.email,
        name: user.name,
      });
      return {
        token,
        user: toPublicUser(user, input.role === "rider" ? (input.capacity ?? 2) : null),
      };
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw Errors.conflict("EMAIL_EXISTS", "An account with this email already exists");
      }
      throw err;
    }
  }

  async login(input: LoginInput): Promise<{ token: string; user: PublicUser }> {
    const user = await this.repo.findByEmail(this.pool, input.email);
    if (!user) throw Errors.unauthorized("Invalid email or password");
    const valid = await verifyPassword(input.password, user.password_hash);
    if (!valid) throw Errors.unauthorized("Invalid email or password");

    const capacity =
      user.role === "rider" ? await this.repo.getRiderCapacity(this.pool, user.id) : null;
    const token = await this.jwt.sign({
      id: user.id,
      role: user.role,
      email: user.email,
      name: user.name,
    });
    return { token, user: toPublicUser(user, capacity) };
  }

  async getMe(userId: string): Promise<PublicUser> {
    const user = await this.repo.findById(this.pool, userId);
    if (!user) throw Errors.notFound("User not found");
    const capacity =
      user.role === "rider" ? await this.repo.getRiderCapacity(this.pool, user.id) : null;
    return toPublicUser(user, capacity);
  }

  async updateProfile(actor: AuthUser, input: UpdateProfileInput): Promise<PublicUser> {
    const updated = await withTransaction(this.pool, async (client) => {
      const user = await this.repo.updateUserProfile(client, actor.id, {
        name: input.name,
        lat: input.lat,
        lng: input.lng,
        cuisine: actor.role === "restaurant" ? input.cuisine : undefined,
        prepMinutes: actor.role === "restaurant" ? input.prep_minutes : undefined,
      });
      if (!user) throw Errors.notFound("User not found");

      let capacity: number | null = null;
      if (actor.role === "rider") {
        if (input.capacity !== undefined) {
          await this.repo.updateRiderCapacity(client, actor.id, input.capacity);
        }
        capacity = await this.repo.getRiderCapacity(client, actor.id);
      }
      return { user, capacity };
    });

    return toPublicUser(updated.user, updated.capacity);
  }

  async listRestaurants() {
    const rows = await this.repo.listRestaurants(this.pool);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      cuisine: r.cuisine ?? "Multi-cuisine",
      prep_minutes: r.prep_minutes,
      lat: r.lat,
      lng: r.lng,
    }));
  }

  async getRestaurantMenu(restaurantId: string, includeUnavailable = false) {
    const rest = await this.repo.findById(this.pool, restaurantId);
    if (!rest || rest.role !== "restaurant") {
      throw Errors.notFound("Restaurant not found");
    }
    const items = await this.repo.listMenuItems(this.pool, restaurantId, includeUnavailable);
    return {
      restaurant: {
        id: rest.id,
        name: rest.name,
        cuisine: rest.cuisine ?? "Multi-cuisine",
        prep_minutes: rest.prep_minutes,
        lat: rest.lat,
        lng: rest.lng,
      },
      items: items.map(toMenuItemDto),
    };
  }

  private assertCanManageRestaurant(actor: AuthUser, restaurantId: string): void {
    if (actor.role !== "admin" && !(actor.role === "restaurant" && actor.id === restaurantId)) {
      throw Errors.forbidden("Only the owning restaurant or admin can manage this menu");
    }
  }

  async createMenuItem(actor: AuthUser, restaurantId: string, input: CreateMenuItemInput) {
    this.assertCanManageRestaurant(actor, restaurantId);
    const rest = await this.repo.findById(this.pool, restaurantId);
    if (!rest || rest.role !== "restaurant") throw Errors.notFound("Restaurant not found");
    const created = await this.repo.createMenuItem(this.pool, {
      restaurantId,
      name: input.name,
      description: input.description ?? null,
      pricePaise: Math.round(input.price * 100),
      available: input.available ?? true,
    });
    return toMenuItemDto(created);
  }

  async updateMenuItem(
    actor: AuthUser,
    restaurantId: string,
    itemId: string,
    input: UpdateMenuItemInput
  ) {
    this.assertCanManageRestaurant(actor, restaurantId);
    const updated = await this.repo.updateMenuItem(this.pool, restaurantId, itemId, {
      name: input.name,
      description: input.description,
      pricePaise: input.price !== undefined ? Math.round(input.price * 100) : undefined,
      available: input.available,
    });
    if (!updated) throw Errors.notFound("Menu item not found");
    return toMenuItemDto(updated);
  }

  async deleteMenuItem(actor: AuthUser, restaurantId: string, itemId: string) {
    this.assertCanManageRestaurant(actor, restaurantId);
    const deleted = await this.repo.deleteMenuItem(this.pool, restaurantId, itemId);
    if (!deleted) throw Errors.notFound("Menu item not found");
    return { deleted: true, id: itemId };
  }

  async listDemoAccounts() {
    if (!this.config.DEMO_ACCOUNTS_ENABLED) return [];
    const users = await this.repo.listDemoUsers(this.pool);
    return users.map((u) => ({
      id: u.id,
      role: u.role,
      name: u.name,
      email: u.email,
    }));
  }

  async ensureAdminExists(): Promise<void> {
    const existing = await this.repo.findByEmail(
      this.pool,
      this.config.ADMIN_EMAIL.toLowerCase()
    );
    if (existing) return;
    const passwordHash = await hashPassword(this.config.ADMIN_PASSWORD);
    try {
      await this.repo.createUser(this.pool, {
        role: "admin",
        email: this.config.ADMIN_EMAIL.toLowerCase(),
        passwordHash,
        name: this.config.ADMIN_NAME,
      });
    } catch (err) {
      if (!isPgUniqueViolation(err)) throw err;
    }
  }
}
