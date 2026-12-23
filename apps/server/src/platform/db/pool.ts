import pg from "pg";

const { Pool } = pg;

export type DbPool = pg.Pool;
export type DbClient = pg.PoolClient;
export type Queryable = Pick<pg.Pool, "query"> | Pick<pg.PoolClient, "query">;

export function createPool(databaseUrl: string): DbPool {
  const needsSsl =
    databaseUrl.includes("sslmode=require") ||
    databaseUrl.includes("proxy.rlwy.net") ||
    process.env.PGSSLMODE === "no-verify";
  return new Pool({
    connectionString: databaseUrl,
    max: 25,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
}

function getPgCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

export async function withTransaction<T>(
  pool: DbPool,
  fn: (client: DbClient) => Promise<T>,
  options: { maxRetries?: number } = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 4;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Ignore rollback failure after broken connection
      }
      const code = getPgCode(err);
      const retryable = code === "40P01" || code === "40001";
      if (retryable && attempt < maxRetries) {
        const delayMs = 20 * (attempt + 1) + Math.floor(Math.random() * 25);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    } finally {
      client.release();
    }
  }

  throw new Error("Transaction retry loop exited unexpectedly");
}

export function isPgUniqueViolation(err: unknown, constraint?: string): boolean {
  if (getPgCode(err) !== "23505") return false;
  if (!constraint) return true;
  if (typeof err === "object" && err !== null && "constraint" in err) {
    return (err as { constraint?: unknown }).constraint === constraint;
  }
  return false;
}

export async function pingDatabase(pool: DbPool): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
