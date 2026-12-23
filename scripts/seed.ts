import { resolve } from "node:path";
import { loadConfig } from "../apps/server/src/config.js";
import { createLogger } from "../apps/server/src/platform/logger/logger.js";
import { createPool } from "../apps/server/src/platform/db/pool.js";
import { runMigrations } from "../apps/server/src/platform/db/migrate.js";
import { hashPassword } from "../apps/server/src/platform/auth/password.js";
import { createRedisClient } from "../apps/server/src/platform/redis/redis.js";
import { seedDemoData } from "../apps/server/src/modules/auth/demo-seed.js";

async function seed(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL);
  const pool = createPool(config.DATABASE_URL);
  const redis = createRedisClient(config.REDIS_URL);

  try {
    await runMigrations(pool, resolve(process.cwd(), "db/migrations"), logger);
    const adminHash = await hashPassword(config.ADMIN_PASSWORD);
    await pool.query(
      `INSERT INTO users (role, email, password_hash, name, lat, lng, is_demo)
       VALUES ('admin', $1, $2, $3, 17.385, 78.4867, false)
       ON CONFLICT (email) DO NOTHING`,
      [config.ADMIN_EMAIL.toLowerCase(), adminHash, config.ADMIN_NAME]
    );
    await seedDemoData(pool, redis, logger);
    logger.info("Seed complete.");
  } finally {
    await Promise.allSettled([redis.quit(), pool.end()]);
  }
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
