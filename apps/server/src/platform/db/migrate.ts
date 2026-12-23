import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Logger } from "pino";
import type { DbPool } from "./pool.js";

const MIGRATION_LOCK_KEY = 710202601;

export async function runMigrations(
  pool: DbPool,
  migrationsDir: string,
  logger: Logger
): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];

  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const files = (await readdir(migrationsDir))
      .filter((f) => f.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));

    const existing = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
    const existingSet = new Set(existing.rows.map((r) => r.name));

    for (const file of files) {
      if (existingSet.has(file)) continue;
      const sql = await readFile(resolve(migrationsDir, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        applied.push(file);
        logger.info({ migration: file }, "Applied database migration");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]).catch(() => {});
    client.release();
  }

  return applied;
}
