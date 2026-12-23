import type { OrderStatus } from "../orders/orders.state.js";

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface EtaInput {
  status: OrderStatus;
  restaurantLocation: GeoPoint | null;
  dropoffLocation: GeoPoint;
  riderLocation: GeoPoint | null;
  riderLocationAgeSeconds: number | null;
  acceptedAt: Date | null;
  prepMinutes: number;
  roadFactor: number;
  riderSpeedMps: number;
  riderOfflineSeconds: number;
  now?: Date;
}

export interface EtaResult {
  eta_seconds: number | null;
  distance_remaining_m: number | null;
  rider_location_age_seconds: number | null;
  rider_location_stale: boolean;
}

const EARTH_RADIUS_M = 6_371_000;

export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

export function computeEta(input: EtaInput): EtaResult {
  const now = input.now ?? new Date();
  const stale =
    input.riderLocationAgeSeconds !== null &&
    input.riderLocationAgeSeconds > input.riderOfflineSeconds;

  if (input.status === "DELIVERED" || input.status === "CANCELLED") {
    return {
      eta_seconds: null,
      distance_remaining_m: 0,
      rider_location_age_seconds: input.riderLocationAgeSeconds,
      rider_location_stale: stale,
    };
  }

  const speed = Math.max(0.5, input.riderSpeedMps);
  const roadFactor = Math.max(1, input.roadFactor);

  // Remaining kitchen prep time
  let prepSeconds = 0;
  if (input.status === "PLACED") {
    prepSeconds = input.prepMinutes * 60 + 180; // brief restaurant accept buffer
  } else if (input.status === "ACCEPTED") {
    const elapsedSec = input.acceptedAt
      ? Math.max(0, (now.getTime() - input.acceptedAt.getTime()) / 1000)
      : 0;
    prepSeconds = Math.max(0, input.prepMinutes * 60 - elapsedSec);
  }

  const restToDropoffM = input.restaurantLocation
    ? haversineMeters(input.restaurantLocation, input.dropoffLocation) * roadFactor
    : 0;

  let travelMeters = 0;

  if (input.status === "PICKED_UP") {
    if (input.riderLocation) {
      travelMeters = haversineMeters(input.riderLocation, input.dropoffLocation) * roadFactor;
    } else {
      travelMeters = restToDropoffM;
    }
  } else {
    let riderToRestM = 0;
    if (input.riderLocation && input.restaurantLocation) {
      riderToRestM = haversineMeters(input.riderLocation, input.restaurantLocation) * roadFactor;
    } else if (input.status === "READY") {
      riderToRestM = 1200 * roadFactor; // expected pickup distance before assignment
    }
    travelMeters = riderToRestM + restToDropoffM;
  }

  const travelSeconds = travelMeters / speed;
  const etaSeconds = Math.max(0, Math.round(prepSeconds + travelSeconds));

  return {
    eta_seconds: etaSeconds,
    distance_remaining_m: Math.round(travelMeters),
    rider_location_age_seconds:
      input.riderLocationAgeSeconds === null
        ? null
        : Math.max(0, Math.round(input.riderLocationAgeSeconds)),
    rider_location_stale: stale,
  };
}
