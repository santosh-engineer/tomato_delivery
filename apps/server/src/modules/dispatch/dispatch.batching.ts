import { haversineMeters, type GeoPoint } from "../tracking/tracking.eta.js";

export interface BatchLimits {
  maxRestaurantDistanceM: number;
  maxDropoffDistanceM: number;
  maxAddedDetourM: number;
}

export const DEFAULT_BATCH_LIMITS: BatchLimits = {
  maxRestaurantDistanceM: 500,
  maxDropoffDistanceM: 1500,
  maxAddedDetourM: 1800,
};

export interface BatchOrderInfo {
  orderId: string;
  restaurantId: string;
  status: string;
  restaurant: GeoPoint;
  dropoff: GeoPoint;
}

export type BatchDecision =
  | { eligible: true; restaurantDistanceM: number; dropoffDistanceM: number; addedDetourM: number }
  | { eligible: false; reason: "NOT_READY" | "RESTAURANT_TOO_FAR" | "DROPOFF_TOO_FAR" | "DETOUR_TOO_HIGH" };

export function evaluateBatchCandidate(
  existing: BatchOrderInfo,
  candidate: BatchOrderInfo,
  limits: BatchLimits = DEFAULT_BATCH_LIMITS
): BatchDecision {
  // Only batch orders that are still waiting at the kitchen (not already picked up)
  if (existing.status !== "READY" || candidate.status !== "READY") {
    return { eligible: false, reason: "NOT_READY" };
  }

  const restaurantDistanceM =
    existing.restaurantId === candidate.restaurantId
      ? 0
      : haversineMeters(existing.restaurant, candidate.restaurant);
  if (restaurantDistanceM > limits.maxRestaurantDistanceM) {
    return { eligible: false, reason: "RESTAURANT_TOO_FAR" };
  }

  const dropoffDistanceM = haversineMeters(existing.dropoff, candidate.dropoff);
  if (dropoffDistanceM > limits.maxDropoffDistanceM) {
    return { eligible: false, reason: "DROPOFF_TOO_FAR" };
  }

  // Baseline trip for the existing order alone vs best two-stop route after collecting both
  const baselineTripM = haversineMeters(existing.restaurant, existing.dropoff);
  const routeOrder1First =
    restaurantDistanceM +
    haversineMeters(candidate.restaurant, existing.dropoff) +
    dropoffDistanceM;
  const routeOrder2First =
    restaurantDistanceM +
    haversineMeters(candidate.restaurant, candidate.dropoff) +
    dropoffDistanceM;
  const bestBatchedTripM = Math.min(routeOrder1First, routeOrder2First);
  const addedDetourM = Math.max(0, Math.round(bestBatchedTripM - baselineTripM));

  if (addedDetourM > limits.maxAddedDetourM) {
    return { eligible: false, reason: "DETOUR_TOO_HIGH" };
  }

  return {
    eligible: true,
    restaurantDistanceM: Math.round(restaurantDistanceM),
    dropoffDistanceM: Math.round(dropoffDistanceM),
    addedDetourM,
  };
}
