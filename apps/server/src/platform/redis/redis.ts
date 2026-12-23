import { Redis } from "ioredis";

export type RedisClient = Redis;

export const REDIS_KEYS = {
  ridersGeo: "riders:geo",
  ridersSeen: "riders:seen",
  riderMetaPrefix: "rider:meta:",
  orderChannelPrefix: "order:events:",
  opsChannel: "ops:events",
} as const;

export function createRedisClient(redisUrl: string, options: { forBullMq?: boolean } = {}): RedisClient {
  return new Redis(redisUrl, {
    maxRetriesPerRequest: options.forBullMq ? null : 3,
    enableReadyCheck: true,
    retryStrategy: (times: number) => Math.min(times * 100, 2000),
    lazyConnect: false,
  });
}

export async function pingRedis(redis: RedisClient): Promise<boolean> {
  try {
    const pong = await redis.ping();
    return pong === "PONG";
  } catch {
    return false;
  }
}
