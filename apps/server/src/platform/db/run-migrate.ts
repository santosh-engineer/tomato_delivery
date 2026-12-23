import { resolve } from "node:path";
import { loadConfig } from "../../config.js";
import { createLogger } from "../logger/logger.js";
import { createPool } from "./pool.js";
import { runMigrations } from "./migrate.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL);
  const pool = createPool(config.DATABASE_URL);
  const migrationsDir = resolve(process.cwd(), "db/migrations");

  try {
    const applied = await runMigrations(pool, migrationsDir, logger);
    logger.info({ count: applied.length, applied }, "Migration check complete");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
