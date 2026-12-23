-- Tomato Live initial schema
-- All monetary amounts stored as integer paise (1 INR = 100 paise).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL CHECK (role IN ('customer', 'restaurant', 'rider', 'admin')),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name text NOT NULL,
  cuisine text,
  prep_minutes integer NOT NULL DEFAULT 15 CHECK (prep_minutes > 0 AND prep_minutes <= 180),
  lat double precision CHECK (lat IS NULL OR (lat >= -90 AND lat <= 90)),
  lng double precision CHECK (lng IS NULL OR (lng >= -180 AND lng <= 180)),
  is_eval boolean NOT NULL DEFAULT false,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX users_role_idx ON users (role);
CREATE INDEX users_is_eval_idx ON users (is_eval) WHERE is_eval = true;

CREATE TABLE riders (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  capacity integer NOT NULL DEFAULT 2 CHECK (capacity > 0 AND capacity <= 10),
  is_online boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE menu_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  price_paise integer NOT NULL CHECK (price_paise >= 0),
  available boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX menu_items_restaurant_idx ON menu_items (restaurant_id) WHERE available = true;

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES users(id),
  restaurant_id uuid NOT NULL REFERENCES users(id),
  rider_id uuid REFERENCES users(id),
  status text NOT NULL CHECK (
    status IN ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED')
  ),
  total_paise integer NOT NULL CHECK (total_paise >= 0),
  dropoff_lat double precision NOT NULL CHECK (dropoff_lat >= -90 AND dropoff_lat <= 90),
  dropoff_lng double precision NOT NULL CHECK (dropoff_lng >= -180 AND dropoff_lng <= 180),
  paid_at timestamptz,
  refund_required boolean NOT NULL DEFAULT false,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  accepted_at timestamptz,
  ready_at timestamptz,
  picked_up_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT orders_customer_idempotency_unique UNIQUE (customer_id, idempotency_key)
);

CREATE INDEX orders_customer_created_idx ON orders (customer_id, created_at DESC);
CREATE INDEX orders_restaurant_status_idx ON orders (restaurant_id, status, created_at DESC);
CREATE INDEX orders_rider_active_idx ON orders (rider_id, status) WHERE rider_id IS NOT NULL AND status IN ('READY', 'PICKED_UP');
CREATE INDEX orders_ready_unassigned_idx ON orders (ready_at, created_at) WHERE status = 'READY' AND rider_id IS NULL;
CREATE INDEX orders_status_created_idx ON orders (status, created_at);

CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id uuid REFERENCES menu_items(id) ON DELETE SET NULL,
  name text NOT NULL,
  qty integer NOT NULL CHECK (qty > 0 AND qty <= 100),
  price_paise integer NOT NULL CHECK (price_paise >= 0)
);

CREATE INDEX order_items_order_idx ON order_items (order_id);

CREATE TABLE offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  rider_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('PENDING', 'ACCEPTED', 'EXPIRED', 'CANCELLED')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz
);

-- Critical concurrency invariant: at most one PENDING offer per order
CREATE UNIQUE INDEX offers_one_pending_per_order ON offers (order_id) WHERE state = 'PENDING';
CREATE INDEX offers_rider_state_expires_idx ON offers (rider_id, state, expires_at);
CREATE INDEX offers_order_rider_created_idx ON offers (order_id, rider_id, created_at DESC);
CREATE INDEX offers_pending_expires_idx ON offers (expires_at) WHERE state = 'PENDING';

CREATE TABLE order_events (
  id bigserial PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  type text NOT NULL,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now(),
  data jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX order_events_order_at_idx ON order_events (order_id, at ASC, id ASC);

CREATE TABLE webhook_events (
  id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now(),
  payload_hash text NOT NULL
);

CREATE TABLE outbox (
  id bigserial PRIMARY KEY,
  topic text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  last_error text
);

CREATE INDEX outbox_unpublished_idx ON outbox (id ASC) WHERE published_at IS NULL;
