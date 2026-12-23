import { describe, expect, it } from "vitest";
import { classifyDelayReason } from "../../apps/server/src/modules/support/support.delays.js";

const THRESHOLDS = {
  paymentPending: 5,
  restaurantAccept: 5,
  kitchenPrep: 20,
  noRider: 3,
  pickup: 12,
  travel: 30,
};

const NOW = new Date("2026-12-23T12:00:00Z");
const minsAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

describe("Deterministic delay classification", () => {
  it("classifies every delay state accurately", () => {
    expect(
      classifyDelayReason(
        { status: "DELIVERED", paidAt: minsAgo(30), riderId: "r", createdAt: minsAgo(40), acceptedAt: minsAgo(35), readyAt: minsAgo(20), pickedUpAt: minsAgo(15) },
        THRESHOLDS,
        NOW
      ).reason
    ).toBe("NOT_APPLICABLE");

    expect(
      classifyDelayReason(
        { status: "PLACED", paidAt: null, riderId: null, createdAt: minsAgo(2), acceptedAt: null, readyAt: null, pickedUpAt: null },
        THRESHOLDS,
        NOW
      ).reason
    ).toBe("ON_TIME");

    expect(
      classifyDelayReason(
        { status: "PLACED", paidAt: null, riderId: null, createdAt: minsAgo(8), acceptedAt: null, readyAt: null, pickedUpAt: null },
        THRESHOLDS,
        NOW
      ).reason
    ).toBe("PAYMENT_PENDING");

    expect(
      classifyDelayReason(
        { status: "PLACED", paidAt: minsAgo(7), riderId: null, createdAt: minsAgo(7), acceptedAt: null, readyAt: null, pickedUpAt: null },
        THRESHOLDS,
        NOW
      ).reason
    ).toBe("RESTAURANT_NOT_ACCEPTING");

    expect(
      classifyDelayReason(
        { status: "ACCEPTED", paidAt: minsAgo(25), riderId: null, createdAt: minsAgo(25), acceptedAt: minsAgo(22), readyAt: null, pickedUpAt: null },
        THRESHOLDS,
        NOW
      ).reason
    ).toBe("KITCHEN_DELAY");

    expect(
      classifyDelayReason(
        { status: "READY", paidAt: minsAgo(20), riderId: null, createdAt: minsAgo(20), acceptedAt: minsAgo(15), readyAt: minsAgo(5), pickedUpAt: null },
        THRESHOLDS,
        NOW
      ).reason
    ).toBe("NO_RIDER_AVAILABLE");

    expect(
      classifyDelayReason(
        { status: "READY", paidAt: minsAgo(30), riderId: "r", createdAt: minsAgo(30), acceptedAt: minsAgo(25), readyAt: minsAgo(15), pickedUpAt: null },
        THRESHOLDS,
        NOW
      ).reason
    ).toBe("PICKUP_DELAY");

    expect(
      classifyDelayReason(
        { status: "PICKED_UP", paidAt: minsAgo(50), riderId: "r", createdAt: minsAgo(50), acceptedAt: minsAgo(45), readyAt: minsAgo(35), pickedUpAt: minsAgo(32) },
        THRESHOLDS,
        NOW
      ).reason
    ).toBe("TRAVEL_DELAY");
  });
});
