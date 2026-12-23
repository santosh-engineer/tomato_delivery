import { resolve } from "node:path";
import { loadConfig } from "./config.js";
import { createLogger } from "./platform/logger/logger.js";
import { createPool } from "./platform/db/pool.js";
import { runMigrations } from "./platform/db/migrate.js";
import { createRedisClient } from "./platform/redis/redis.js";
import { createQueues } from "./platform/queue/queues.js";
import { buildApp } from "./app.js";
import { seedDemoData } from "./modules/auth/demo-seed.js";
import { startBackgroundRuntime } from "./modules/dispatch/dispatch.worker.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL);

  const pool = createPool(config.DATABASE_URL);
  const redis = createRedisClient(config.REDIS_URL);
  const bullConnection = createRedisClient(config.REDIS_URL, { forBullMq: true });
  const queues = createQueues(bullConnection);

  const migrationsDir = resolve(process.cwd(), "db/migrations");
  await runMigrations(pool, migrationsDir, logger);

  const { app, authService, ordersService, dispatchService, trackingService } = await buildApp({
    config,
    pool,
    redis,
    queues,
    logger,
  });

  await authService.ensureAdminExists();
  if (config.DEMO_ACCOUNTS_ENABLED) {
    await seedDemoData(pool, redis, logger);
  }

  const shouldRunWorker = config.ROLE === "all" || config.ROLE === "worker";
  const shouldRunApi = config.ROLE === "all" || config.ROLE === "api";

  const background = shouldRunWorker
    ? startBackgroundRuntime({
        pool,
        queues,
        dispatchService,
        trackingService,
        config,
        logger,
      })
    : null;

  if (background) {
    ordersService.setOutboxWakeup(background.wakeOutbox);
  }

  if (shouldRunApi) {
    await app.listen({ port: config.PORT, host: config.HOST });
    logger.info({ port: config.PORT, host: config.HOST, role: config.ROLE }, "Tomato Live started");
  } else {
    logger.info({ role: config.ROLE }, "Tomato Live worker started");
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Graceful shutdown initiated");
    try {
      if (background) await background.stop();
      if (shouldRunApi) await app.close();
      await queues.close();
      await Promise.allSettled([redis.quit(), bullConnection.quit(), pool.end()]);
      logger.info("Shutdown complete");
      process.exit(0);
    } catch (err) {
      logger.error({ err }, "Error during shutdown");
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
