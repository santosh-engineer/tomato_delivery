import { Queue } from "bullmq";
import type { RedisClient } from "../redis/redis.js";

export const QUEUE_NAMES = {
  dispatch: "tomato-dispatch",
  offerExpiry: "tomato-offer-expiry",
} as const;

export interface DispatchJobData {
  orderId: string;
  attempt?: number;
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

export function createQueues(bullConnection: RedisClient): AppQueues {
  const dispatchQueue = new Queue<DispatchJobData>(QUEUE_NAMES.dispatch, {
    connection: bullConnection,
    defaultJobOptions: {
      attempts: 10,
      backoff: { type: "exponential", delay: 500 },
      removeOnComplete: { count: 1000, age: 3600 },
      removeOnFail: { count: 2000, age: 86400 },
    },
  });

  const offerExpiryQueue = new Queue<OfferExpiryJobData>(QUEUE_NAMES.offerExpiry, {
    connection: bullConnection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: 500 },
      removeOnComplete: { count: 1000, age: 3600 },
      removeOnFail: { count: 2000, age: 86400 },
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
