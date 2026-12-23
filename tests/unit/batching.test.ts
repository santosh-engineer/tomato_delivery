import { describe, expect, it } from "vitest";
import {
  DEFAULT_BATCH_LIMITS,
  evaluateBatchCandidate,
  type BatchOrderInfo,
} from "../../apps/server/src/modules/dispatch/dispatch.batching.js";

const REST_A = { lat: 17.39, lng: 78.48 };
const REST_NEAR = { lat: 17.392, lng: 78.481 }; // ~250 m from REST_A
const REST_FAR = { lat: 17.42, lng: 78.52 }; // > 5 km from REST_A

const DROP_1 = { lat: 17.40, lng: 78.49 };
const DROP_NEAR = { lat: 17.404, lng: 78.493 }; // ~550 m from DROP_1
const DROP_FAR = { lat: 17.43, lng: 78.52 }; // > 4 km from DROP_1

const BASE_EXISTING: BatchOrderInfo = {
  orderId: "ord-1",
  restaurantId: "rest-a",
  status: "READY",
  restaurant: REST_A,
  dropoff: DROP_1,
};

describe("Route-aware batching heuristic", () => {
  it("batches two READY orders from the same restaurant with nearby dropoffs", () => {
    const decision = evaluateBatchCandidate(BASE_EXISTING, {
      orderId: "ord-2",
      restaurantId: "rest-a",
      status: "READY",
      restaurant: REST_A,
      dropoff: DROP_NEAR,
    });
    expect(decision.eligible).toBe(true);
    if (decision.eligible) {
      expect(decision.restaurantDistanceM).toBe(0);
      expect(decision.dropoffDistanceM).toBeLessThanOrEqual(DEFAULT_BATCH_LIMITS.maxDropoffDistanceM);
      expect(decision.addedDetourM).toBeLessThanOrEqual(DEFAULT_BATCH_LIMITS.maxAddedDetourM);
    }
  });

  it("batches orders from nearby restaurants within 500 m", () => {
    const decision = evaluateBatchCandidate(BASE_EXISTING, {
      orderId: "ord-2",
      restaurantId: "rest-b",
      status: "READY",
      restaurant: REST_NEAR,
      dropoff: DROP_NEAR,
    });
    expect(decision.eligible).toBe(true);
  });

  it("rejects orders from restaurants too far apart", () => {
    const decision = evaluateBatchCandidate(BASE_EXISTING, {
      orderId: "ord-2",
      restaurantId: "rest-far",
      status: "READY",
      restaurant: REST_FAR,
      dropoff: DROP_NEAR,
    });
    expect(decision).toEqual({ eligible: false, reason: "RESTAURANT_TOO_FAR" });
  });

  it("rejects orders whose dropoffs are too far apart", () => {
    const decision = evaluateBatchCandidate(BASE_EXISTING, {
      orderId: "ord-2",
      restaurantId: "rest-a",
      status: "READY",
      restaurant: REST_A,
      dropoff: DROP_FAR,
    });
    expect(decision).toEqual({ eligible: false, reason: "DROPOFF_TOO_FAR" });
  });

  it("rejects batching when existing order is already picked up", () => {
    const decision = evaluateBatchCandidate(
      { ...BASE_EXISTING, status: "PICKED_UP" },
      {
        orderId: "ord-2",
        restaurantId: "rest-a",
        status: "READY",
        restaurant: REST_A,
        dropoff: DROP_NEAR,
      }
    );
    expect(decision).toEqual({ eligible: false, reason: "NOT_READY" });
  });

  it("rejects batching when added detour exceeds the configured limit", () => {
    const decision = evaluateBatchCandidate(
      BASE_EXISTING,
      {
        orderId: "ord-2",
        restaurantId: "rest-a",
        status: "READY",
        restaurant: REST_A,
        dropoff: DROP_NEAR,
      },
      { maxRestaurantDistanceM: 500, maxDropoffDistanceM: 1500, maxAddedDetourM: 100 }
    );
    expect(decision).toEqual({ eligible: false, reason: "DETOUR_TOO_HIGH" });
  });
});
