import { randomBytes, randomUUID } from "node:crypto";
import type { DbPool } from "../../platform/db/pool.js";
import { withTransaction } from "../../platform/db/pool.js";
import type { RedisClient } from "../../platform/redis/redis.js";
import { REDIS_KEYS } from "../../platform/redis/redis.js";
import type { JwtService } from "../../platform/auth/jwt.js";
import { hashPassword } from "../../platform/auth/password.js";
import { AuthRepo } from "../auth/auth.repo.js";
import type { CreateEvalActorsInput } from "./eval.schema.js";

function randomOffset(maxDegrees = 0.015): number {
  return (Math.random() * 2 - 1) * maxDegrees;
}

export class EvalService {
  constructor(
    private readonly pool: DbPool,
    private readonly redis: RedisClient,
    private readonly jwt: JwtService,
    private readonly authRepo: AuthRepo
  ) {}

  async createActors(input: CreateEvalActorsInput) {
    const batchId = randomUUID().slice(0, 8);
    // Hash one random unguessable password for the batch to keep creation fast for 100+ actors
    const sharedHash = await hashPassword(randomBytes(24).toString("hex"));

    const riders: Array<{ id: string; token: string; capacity: number; lat: number; lng: number }> = [];
    const restaurants: Array<{ id: string; token: string }> = [];
    const customers: Array<{ id: string; token: string }> = [];

    await withTransaction(this.pool, async (client) => {
      for (let i = 0; i < input.riders; i++) {
        const lat = input.near.lat + randomOffset(0.012);
        const lng = input.near.lng + randomOffset(0.012);
        const email = `eval-rider-${batchId}-${i}@tomato.eval`;
        const name = `Eval Rider ${i + 1}`;
        const user = await this.authRepo.createUser(client, {
          role: "rider",
          email,
          passwordHash: sharedHash,
          name,
          lat,
          lng,
          isEval: true,
        });
        await this.authRepo.createRiderRecord(client, user.id, input.rider_capacity, true);
        const token = await this.jwt.sign({
          id: user.id,
          role: "rider",
          email,
          name,
        });
        riders.push({ id: user.id, token, capacity: input.rider_capacity, lat, lng });
      }

      for (let i = 0; i < input.restaurants; i++) {
        const lat = input.near.lat + randomOffset(0.01);
        const lng = input.near.lng + randomOffset(0.01);
        const email = `eval-restaurant-${batchId}-${i}@tomato.eval`;
        const name = `Eval Kitchen ${i + 1}`;
        const user = await this.authRepo.createUser(client, {
          role: "restaurant",
          email,
          passwordHash: sharedHash,
          name,
          cuisine: "Eval Kitchen",
          prepMinutes: 10,
          lat,
          lng,
          isEval: true,
        });
        const token = await this.jwt.sign({
          id: user.id,
          role: "restaurant",
          email,
          name,
        });
        restaurants.push({ id: user.id, token });
      }

      for (let i = 0; i < input.customers; i++) {
        const lat = input.near.lat + randomOffset(0.015);
        const lng = input.near.lng + randomOffset(0.015);
        const email = `eval-customer-${batchId}-${i}@tomato.eval`;
        const name = `Eval Customer ${i + 1}`;
        const user = await this.authRepo.createUser(client, {
          role: "customer",
          email,
          passwordHash: sharedHash,
          name,
          lat,
          lng,
          isEval: true,
        });
        const token = await this.jwt.sign({
          id: user.id,
          role: "customer",
          email,
          name,
        });
        customers.push({ id: user.id, token });
      }
    });

    if (riders.length > 0) {
      const nowSec = Math.floor(Date.now() / 1000);
      const pipeline = this.redis.pipeline();
      for (const r of riders) {
        pipeline.geoadd(REDIS_KEYS.ridersGeo, r.lng, r.lat, r.id);
        pipeline.zadd(REDIS_KEYS.ridersSeen, nowSec, r.id);
        pipeline.hset(`${REDIS_KEYS.riderMetaPrefix}${r.id}`, {
          lat: String(r.lat),
          lng: String(r.lng),
          seen_at: String(nowSec),
          online: "1",
        });
        pipeline.expire(`${REDIS_KEYS.riderMetaPrefix}${r.id}`, 3600);
      }
      await pipeline.exec();
    }

    return {
      riders: riders.map(({ id, token, capacity }) => ({ id, token, capacity })),
      restaurants,
      customers,
    };
  }
}
