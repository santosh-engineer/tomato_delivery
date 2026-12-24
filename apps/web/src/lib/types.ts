export type UserRole = "customer" | "restaurant" | "rider" | "admin";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "READY"
  | "PICKED_UP"
  | "DELIVERED"
  | "CANCELLED";

export interface User {
  id: string;
  role: UserRole;
  email: string;
  name: string;
  lat: number | null;
  lng: number | null;
  cuisine?: string | null;
  prep_minutes?: number;
  capacity?: number;
}

export interface DemoAccount {
  id: string;
  role: UserRole;
  name: string;
  email: string;
}

export interface Restaurant {
  id: string;
  name: string;
  cuisine: string;
  prep_minutes: number;
  lat: number | null;
  lng: number | null;
}

export interface MenuItem {
  id: string;
  name: string;
  description: string | null;
  price: number;
  available?: boolean;
}

export interface OrderItem {
  id: string;
  menuItemId: string | null;
  name: string;
  qty: number;
  price: number;
}

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface Order {
  id: string;
  customer_id: string;
  restaurant_id: string;
  rider_id: string | null;
  status: OrderStatus;
  total: number;
  dropoff: GeoPoint;
  paid_at: string | null;
  refund_required: boolean;
  accepted_at: string | null;
  ready_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  restaurant_name?: string;
  restaurant_location?: GeoPoint | null;
  customer_name?: string;
  rider_name?: string | null;
  items?: OrderItem[];
}

export interface RiderOffer {
  offer_id: string;
  order_id: string;
  expires_at: string;
  restaurant_name: string;
  restaurant_location: GeoPoint | null;
  dropoff: GeoPoint;
  total: number;
}

export interface RiderActiveState {
  rider_id: string;
  capacity: number;
  online: boolean;
  location: GeoPoint | null;
  active_deliveries: Array<{
    id: string;
    status: OrderStatus;
    total: number;
    restaurant_name: string;
    restaurant_location: GeoPoint | null;
    customer_name: string;
    dropoff: GeoPoint;
    ready_at: string | null;
    picked_up_at: string | null;
  }>;
}

export interface TrackingEta {
  eta_seconds: number | null;
  distance_remaining_m: number | null;
  rider_location_age_seconds: number | null;
  rider_location_stale: boolean;
}

export interface RiderPosition {
  lat: number;
  lng: number;
  seen_at: number;
  age_seconds: number;
  stale: boolean;
}

export interface SupportResponse {
  answer: string;
  status: OrderStatus;
  delay_reason: string;
  eta_seconds: number | null;
  source: "llm" | "template";
}

export interface OpsOverview {
  orders_by_status: Record<string, number>;
  unassigned_ready_orders: number;
  active_pending_offers: number;
  online_riders: number;
  delayed_orders: number;
  delay_counts: Record<string, number>;
  metrics: {
    time_to_offer_ms: { count: number; p50: number; p95: number; avg: number };
    time_to_accept_ms: { count: number; p50: number; p95: number; avg: number };
    offers_created: number;
    offers_accepted: number;
    offers_expired: number;
    offers_cancelled: number;
    location_pings: number;
    reconciler_reenqueued: number;
  };
}

export interface OpsDelaysResponse {
  total_delayed: number;
  counts: Record<string, number>;
  orders: Array<{
    order_id: string;
    status: OrderStatus;
    reason: string;
    elapsed_minutes: number;
    restaurant_name: string;
    customer_name: string;
    rider_name: string | null;
  }>;
}
