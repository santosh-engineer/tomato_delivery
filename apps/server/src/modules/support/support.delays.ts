import type { OrderStatus } from "../orders/orders.state.js";

export const DELAY_REASONS = [
  "ON_TIME",
  "PAYMENT_PENDING",
  "RESTAURANT_NOT_ACCEPTING",
  "KITCHEN_DELAY",
  "NO_RIDER_AVAILABLE",
  "PICKUP_DELAY",
  "TRAVEL_DELAY",
  "NOT_APPLICABLE",
] as const;

export type DelayReason = (typeof DELAY_REASONS)[number];

export interface DelayThresholdsMinutes {
  paymentPending: number;
  restaurantAccept: number;
  kitchenPrep: number;
  noRider: number;
  pickup: number;
  travel: number;
}

export interface DelayOrderSnapshot {
  status: OrderStatus;
  paidAt: Date | null;
  riderId: string | null;
  createdAt: Date;
  acceptedAt: Date | null;
  readyAt: Date | null;
  pickedUpAt: Date | null;
}

function minutesSince(from: Date | null, now: Date): number {
  if (!from) return 0;
  return Math.max(0, (now.getTime() - from.getTime()) / 60_000);
}

export function classifyDelayReason(
  order: DelayOrderSnapshot,
  thresholds: DelayThresholdsMinutes,
  now: Date = new Date()
): { reason: DelayReason; elapsedMinutes: number; isLate: boolean } {
  if (order.status === "DELIVERED" || order.status === "CANCELLED") {
    return { reason: "NOT_APPLICABLE", elapsedMinutes: 0, isLate: false };
  }

  if (order.status === "PLACED") {
    const elapsed = minutesSince(order.createdAt, now);
    if (!order.paidAt) {
      const late = elapsed >= thresholds.paymentPending;
      return {
        reason: late ? "PAYMENT_PENDING" : "ON_TIME",
        elapsedMinutes: Number(elapsed.toFixed(1)),
        isLate: late,
      };
    }
    const late = elapsed >= thresholds.restaurantAccept;
    return {
      reason: late ? "RESTAURANT_NOT_ACCEPTING" : "ON_TIME",
      elapsedMinutes: Number(elapsed.toFixed(1)),
      isLate: late,
    };
  }

  if (order.status === "ACCEPTED") {
    const elapsed = minutesSince(order.acceptedAt ?? order.createdAt, now);
    const late = elapsed >= thresholds.kitchenPrep;
    return {
      reason: late ? "KITCHEN_DELAY" : "ON_TIME",
      elapsedMinutes: Number(elapsed.toFixed(1)),
      isLate: late,
    };
  }

  if (order.status === "READY") {
    const elapsed = minutesSince(order.readyAt ?? order.createdAt, now);
    if (!order.riderId) {
      const late = elapsed >= thresholds.noRider;
      return {
        reason: late ? "NO_RIDER_AVAILABLE" : "ON_TIME",
        elapsedMinutes: Number(elapsed.toFixed(1)),
        isLate: late,
      };
    }
    const late = elapsed >= thresholds.pickup;
    return {
      reason: late ? "PICKUP_DELAY" : "ON_TIME",
      elapsedMinutes: Number(elapsed.toFixed(1)),
      isLate: late,
    };
  }

  // PICKED_UP
  const elapsed = minutesSince(order.pickedUpAt ?? order.readyAt ?? order.createdAt, now);
  const late = elapsed >= thresholds.travel;
  return {
    reason: late ? "TRAVEL_DELAY" : "ON_TIME",
    elapsedMinutes: Number(elapsed.toFixed(1)),
    isLate: late,
  };
}

export function buildDelayThresholdsFromConfig(cfg: {
  DELAY_PAYMENT_PENDING_MIN: number;
  DELAY_RESTAURANT_ACCEPT_MIN: number;
  DELAY_KITCHEN_PREP_MIN: number;
  DELAY_NO_RIDER_MIN: number;
  DELAY_PICKUP_MIN: number;
  DELAY_TRAVEL_MIN: number;
}): DelayThresholdsMinutes {
  return {
    paymentPending: cfg.DELAY_PAYMENT_PENDING_MIN,
    restaurantAccept: cfg.DELAY_RESTAURANT_ACCEPT_MIN,
    kitchenPrep: cfg.DELAY_KITCHEN_PREP_MIN,
    noRider: cfg.DELAY_NO_RIDER_MIN,
    pickup: cfg.DELAY_PICKUP_MIN,
    travel: cfg.DELAY_TRAVEL_MIN,
  };
}
