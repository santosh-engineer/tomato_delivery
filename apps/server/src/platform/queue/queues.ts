import { Queue } from "bullmq";
import type { RedisClient } from "../redis/redis.js";

export const QUEUE_NAMES = {
  dispatch: "tomato-dispatch",
  offerExpiry: "tomato-offer-expiry",
} as const;

export const DISPATCH_PRIORITY = {
  fresh: 1,
  retry: 10,
} as const;

export interface DispatchJobData {
  orderId: string;
  attempt?: number;
  enqueuedAt?: number;
  isRetry?: boolean;
}

export interface OfferExpiryJobData {
  offerId: string;
  orderId: string;
}

export interface AppQueues {
  dispatchQueue: Queue<DispatchJobData>;
  offerExpiryQueue: Queue<OfferExpiryJobData>;
  close: () => Promise<void>;
}

export function dispatchJobId(orderId: string): string {
  return `dispatch-${orderId}`;
}

export function computeBackoffDelayMs(attempt: number): number {
  const safeAttempt = Math.max(0, Math.min(attempt, 10));
  return Math.min(60_000, 1000 * Math.pow(2, safeAttempt));
}

export function createQueues(bullConnection: RedisClient): AppQueues {
  const dispatchQueue = new Queue<DispatchJobData>(QUEUE_NAMES.dispatch, {
    connection: bullConnection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: 500 },
      removeOnComplete: { count: 1000, age: 3600 },
      removeOnFail: { count: 1000, age: 3600 },
    },
  });

  const offerExpiryQueue = new Queue<OfferExpiryJobData>(QUEUE_NAMES.offerExpiry, {
    connection: bullConnection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: 500 },
      removeOnComplete: { count: 1000, age: 3600 },
      removeOnFail: { count: 1000, age: 3600 },
    },
  });

  return {
    dispatchQueue,
    offerExpiryQueue,
    close: async () => {
      await Promise.allSettled([dispatchQueue.close(), offerExpiryQueue.close()]);
    },
  };
}
