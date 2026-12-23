import type { UserRole } from "../../platform/auth/jwt.js";

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "READY",
  "PICKED_UP",
  "DELIVERED",
  "CANCELLED",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type ActorCheck =
  | "owning_customer"
  | "owning_restaurant"
  | "assigned_rider"
  | "admin";

export interface TransitionRule {
  from: OrderStatus;
  to: OrderStatus;
  allowedActors: readonly ActorCheck[];
  requiresPaid?: boolean;
}

export const TRANSITION_TABLE: readonly TransitionRule[] = [
  {
    from: "PLACED",
    to: "ACCEPTED",
    allowedActors: ["owning_restaurant"],
    requiresPaid: true,
  },
  {
    from: "ACCEPTED",
    to: "READY",
    allowedActors: ["owning_restaurant"],
  },
  {
    from: "READY",
    to: "PICKED_UP",
    allowedActors: ["assigned_rider"],
  },
  {
    from: "PICKED_UP",
    to: "DELIVERED",
    allowedActors: ["assigned_rider"],
  },
  {
    from: "PLACED",
    to: "CANCELLED",
    allowedActors: ["owning_customer", "owning_restaurant", "admin"],
  },
  {
    from: "ACCEPTED",
    to: "CANCELLED",
    allowedActors: ["owning_restaurant", "admin"],
  },
  {
    from: "READY",
    to: "CANCELLED",
    allowedActors: ["admin"],
  },
] as const;

export interface OrderOwnership {
  customerId: string;
  restaurantId: string;
  riderId: string | null;
  paidAt: Date | null;
}

export interface TransitionActor {
  id: string;
  role: UserRole;
}

export type TransitionDecision =
  | { ok: true }
  | { ok: false; code: "ILLEGAL_TRANSITION" | "PAYMENT_REQUIRED" | "FORBIDDEN"; reason: string };

function matchesActor(check: ActorCheck, actor: TransitionActor, order: OrderOwnership): boolean {
  switch (check) {
    case "owning_customer":
      return actor.role === "customer" && actor.id === order.customerId;
    case "owning_restaurant":
      return actor.role === "restaurant" && actor.id === order.restaurantId;
    case "assigned_rider":
      return actor.role === "rider" && order.riderId !== null && actor.id === order.riderId;
    case "admin":
      return actor.role === "admin";
  }
}

export function evaluateTransition(
  from: OrderStatus,
  to: OrderStatus,
  actor: TransitionActor,
  order: OrderOwnership
): TransitionDecision {
  const rule = TRANSITION_TABLE.find((r) => r.from === from && r.to === to);
  if (!rule) {
    return {
      ok: false,
      code: "ILLEGAL_TRANSITION",
      reason: `Cannot transition order from ${from} to ${to}`,
    };
  }

  const permitted = rule.allowedActors.some((check) => matchesActor(check, actor, order));
  if (!permitted) {
    return {
      ok: false,
      code: "FORBIDDEN",
      reason: `Actor with role '${actor.role}' cannot transition order from ${from} to ${to}`,
    };
  }

  if (rule.requiresPaid && order.paidAt === null) {
    return {
      ok: false,
      code: "PAYMENT_REQUIRED",
      reason: "Order must be paid before the restaurant can accept it",
    };
  }

  return { ok: true };
}
