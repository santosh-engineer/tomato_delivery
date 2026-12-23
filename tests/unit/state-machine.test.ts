import { describe, expect, it } from "vitest";
import {
  evaluateTransition,
  ORDER_STATUSES,
  type OrderStatus,
  type TransitionActor,
} from "../../apps/server/src/modules/orders/orders.state.js";

const ORDER_BASE = {
  customerId: "cust-1",
  restaurantId: "rest-1",
  riderId: "rider-1",
  paidAt: new Date("2026-12-23T06:00:00Z"),
};

const ACTORS: Record<string, TransitionActor> = {
  owningCustomer: { id: "cust-1", role: "customer" },
  otherCustomer: { id: "cust-2", role: "customer" },
  owningRestaurant: { id: "rest-1", role: "restaurant" },
  otherRestaurant: { id: "rest-2", role: "restaurant" },
  assignedRider: { id: "rider-1", role: "rider" },
  otherRider: { id: "rider-2", role: "rider" },
  admin: { id: "admin-1", role: "admin" },
};

const EXPECTED_ALLOWED: Record<string, string[]> = {
  "PLACED->ACCEPTED": ["owningRestaurant"],
  "ACCEPTED->READY": ["owningRestaurant"],
  "READY->PICKED_UP": ["assignedRider"],
  "PICKED_UP->DELIVERED": ["assignedRider"],
  "PLACED->CANCELLED": ["owningCustomer", "owningRestaurant", "admin"],
  "ACCEPTED->CANCELLED": ["owningRestaurant", "admin"],
  "READY->CANCELLED": ["admin"],
};

describe("Order state machine", () => {
  it("enforces every from -> to -> actor combination exhaustively", () => {
    for (const from of ORDER_STATUSES as readonly OrderStatus[]) {
      for (const to of ORDER_STATUSES as readonly OrderStatus[]) {
        const key = `${from}->${to}`;
        const allowed = EXPECTED_ALLOWED[key] ?? [];

        for (const [actorName, actor] of Object.entries(ACTORS)) {
          const decision = evaluateTransition(from, to, actor, ORDER_BASE);
          const shouldSucceed = allowed.includes(actorName);
          expect(decision.ok, `${key} by ${actorName}`).toBe(shouldSucceed);

          if (!shouldSucceed && !decision.ok) {
            if (allowed.length === 0) {
              expect(decision.code).toBe("ILLEGAL_TRANSITION");
            } else {
              expect(decision.code).toBe("FORBIDDEN");
            }
          }
        }
      }
    }
  });

  it("blocks restaurant from accepting an unpaid order", () => {
    const decision = evaluateTransition("PLACED", "ACCEPTED", ACTORS.owningRestaurant!, {
      ...ORDER_BASE,
      paidAt: null,
    });
    expect(decision.ok).toBe(false);
    if (!decision.ok) {
      expect(decision.code).toBe("PAYMENT_REQUIRED");
    }
  });

  it("blocks unassigned rider from picking up a READY order", () => {
    const decision = evaluateTransition("READY", "PICKED_UP", ACTORS.assignedRider!, {
      ...ORDER_BASE,
      riderId: null,
    });
    expect(decision.ok).toBe(false);
    if (!decision.ok) {
      expect(decision.code).toBe("FORBIDDEN");
    }
  });
});
