import { describe, expect, it } from "vitest";
import { computeEta, haversineMeters } from "../../apps/server/src/modules/tracking/tracking.eta.js";

const REST = { lat: 17.39, lng: 78.48 };
const DROP = { lat: 17.40, lng: 78.49 };
const RIDER_NEAR_DROP = { lat: 17.399, lng: 78.489 };

describe("ETA calculation", () => {
  it("computes realistic Haversine distance", () => {
    const meters = haversineMeters(REST, DROP);
    expect(meters).toBeGreaterThan(1400);
    expect(meters).toBeLessThan(1650);
  });

  it("returns null ETA for DELIVERED and CANCELLED orders", () => {
    for (const status of ["DELIVERED", "CANCELLED"] as const) {
      const result = computeEta({
        status,
        restaurantLocation: REST,
        dropoffLocation: DROP,
        riderLocation: RIDER_NEAR_DROP,
        riderLocationAgeSeconds: 5,
        acceptedAt: new Date(),
        prepMinutes: 15,
        roadFactor: 1.35,
        riderSpeedMps: 8.33,
        riderOfflineSeconds: 60,
      });
      expect(result.eta_seconds).toBeNull();
    }
  });

  it("reduces ETA as rider approaches dropoff after pickup", () => {
    const far = computeEta({
      status: "PICKED_UP",
      restaurantLocation: REST,
      dropoffLocation: DROP,
      riderLocation: REST,
      riderLocationAgeSeconds: 3,
      acceptedAt: new Date(),
      prepMinutes: 15,
      roadFactor: 1.35,
      riderSpeedMps: 8.33,
      riderOfflineSeconds: 60,
    });
    const near = computeEta({
      status: "PICKED_UP",
      restaurantLocation: REST,
      dropoffLocation: DROP,
      riderLocation: RIDER_NEAR_DROP,
      riderLocationAgeSeconds: 3,
      acceptedAt: new Date(),
      prepMinutes: 15,
      roadFactor: 1.35,
      riderSpeedMps: 8.33,
      riderOfflineSeconds: 60,
    });
    expect(near.eta_seconds).toBeLessThan(far.eta_seconds!);
    expect(near.eta_seconds).toBeGreaterThanOrEqual(0);
  });

  it("flags stale rider location when age exceeds offline threshold", () => {
    const res = computeEta({
      status: "PICKED_UP",
      restaurantLocation: REST,
      dropoffLocation: DROP,
      riderLocation: RIDER_NEAR_DROP,
      riderLocationAgeSeconds: 95,
      acceptedAt: new Date(),
      prepMinutes: 15,
      roadFactor: 1.35,
      riderSpeedMps: 8.33,
      riderOfflineSeconds: 60,
    });
    expect(res.rider_location_stale).toBe(true);
    expect(res.rider_location_age_seconds).toBe(95);
  });
});
