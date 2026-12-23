import type { DbPool } from "../../platform/db/pool.js";
import { isPgUniqueViolation, withTransaction } from "../../platform/db/pool.js";
import { Errors } from "../../platform/errors/app-error.js";
import type { JwtService, AuthUser } from "../../platform/auth/jwt.js";
import { hashPassword, verifyPassword } from "../../platform/auth/password.js";
import type { AppConfig } from "../../config.js";
import { AuthRepo, type UserRow } from "./auth.repo.js";
import type { LoginInput, RegisterInput } from "./auth.schema.js";

export interface PublicUser {
  id: string;
  role: AuthUser["role"];
  email: string;
  name: string;
  lat: number | null;
  lng: number | null;
}

function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    role: row.role,
    email: row.email,
    name: row.name,
    lat: row.lat,
    lng: row.lng,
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
      return { token, user: toPublicUser(user) };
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

    const token = await this.jwt.sign({
      id: user.id,
      role: user.role,
      email: user.email,
      name: user.name,
    });
    return { token, user: toPublicUser(user) };
  }

  async getMe(userId: string): Promise<PublicUser> {
    const user = await this.repo.findById(this.pool, userId);
    if (!user) throw Errors.notFound("User not found");
    return toPublicUser(user);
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

  async getRestaurantMenu(restaurantId: string) {
    const rest = await this.repo.findById(this.pool, restaurantId);
    if (!rest || rest.role !== "restaurant") {
      throw Errors.notFound("Restaurant not found");
    }
    const items = await this.repo.listMenuItems(this.pool, restaurantId);
    return {
      restaurant: {
        id: rest.id,
        name: rest.name,
        cuisine: rest.cuisine ?? "Multi-cuisine",
        prep_minutes: rest.prep_minutes,
        lat: rest.lat,
        lng: rest.lng,
      },
      items: items.map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        price: Number((item.price_paise / 100).toFixed(2)),
      })),
    };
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
