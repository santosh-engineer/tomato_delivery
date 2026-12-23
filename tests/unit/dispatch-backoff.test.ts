import { describe, expect, it } from "vitest";
import {
  computeBackoffDelayMs,
  DISPATCH_PRIORITY,
  dispatchJobId,
} from "../../apps/server/src/platform/queue/queues.js";

describe("Dispatch deduplication, priority, and capped exponential backoff", () => {
  it("uses one deterministic jobId per order so reconciler and retries cannot branch", () => {
    const id = "550e8400-e29b-41d4-a716-446655440000";
    expect(dispatchJobId(id)).toBe(`dispatch-${id}`);
    expect(dispatchJobId(id)).toBe(dispatchJobId(id));
  });

  it("prioritizes fresh READY orders ahead of backlog retries", () => {
    expect(DISPATCH_PRIORITY.fresh).toBeLessThan(DISPATCH_PRIORITY.retry);
  });

  it("backs off unassignable orders exponentially and caps at 60 seconds", () => {
    expect(computeBackoffDelayMs(0)).toBe(1000);
    expect(computeBackoffDelayMs(1)).toBe(2000);
    expect(computeBackoffDelayMs(2)).toBe(4000);
    expect(computeBackoffDelayMs(3)).toBe(8000);
    expect(computeBackoffDelayMs(4)).toBe(16000);
    expect(computeBackoffDelayMs(5)).toBe(32000);
    expect(computeBackoffDelayMs(6)).toBe(60000);
    expect(computeBackoffDelayMs(50)).toBe(60000);
  });
});
