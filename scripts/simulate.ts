import { createHmac, randomUUID } from "node:crypto";

interface Actor {
  id: string;
  token: string;
  capacity?: number;
}

interface EvalActorsResponse {
  riders: Actor[];
  restaurants: Actor[];
  customers: Actor[];
}

function getArg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const BASE_URL = getArg("url", process.env.SIM_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const WEBHOOK_SECRET = getArg("secret", process.env.WEBHOOK_SECRET || "whsec_aiopen_r2_test");
const ORDER_COUNT = Number(getArg("orders", "300"));
const RIDER_COUNT = Number(getArg("riders", "100"));
const RIDER_CAPACITY = Number(getArg("capacity", "4"));
const DURATION_MS = Number(getArg("duration-ms", "120000"));
const CENTER = { lat: 17.385, lng: 78.4867 };

function signWebhook(rawBody: string): string {
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", WEBHOOK_SECRET).update(`${t}.${rawBody}`).digest("hex");
  return `t=${t},v1=${sig}`;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0);
}

async function apiJson<T>(
  path: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers ?? {}),
  };
  const res = await fetch(`${BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data: data as T };
}

async function run(): Promise<void> {
  console.log(
    `Tomato Live simulator -> ${BASE_URL} | orders=${ORDER_COUNT} riders=${RIDER_COUNT} capacity=${RIDER_CAPACITY} window=${DURATION_MS}ms`
  );

  // 1. Provision actors via eval hook
  const actorsRes = await apiJson<EvalActorsResponse>("/api/eval/actors", {
    method: "POST",
    body: {
      riders: RIDER_COUNT,
      restaurants: 10,
      customers: 20,
      near: CENTER,
      rider_capacity: RIDER_CAPACITY,
    },
  });
  if (actorsRes.status !== 200) {
    throw new Error(`Eval actors failed (${actorsRes.status}): ${JSON.stringify(actorsRes.data)}`);
  }

  const { riders, restaurants, customers } = actorsRes.data;
  console.log(
    `Provisioned ${riders.length} riders, ${restaurants.length} restaurants, ${customers.length} customers.`
  );

  const riderAssignedCount = new Map<string, number>();
  const riderCoords = riders.map(() => ({
    lat: CENTER.lat + (Math.random() * 2 - 1) * 0.01,
    lng: CENTER.lng + (Math.random() * 2 - 1) * 0.01,
  }));

  const readyAtByOrder = new Map<string, number>();
  const offeredAtByOrder = new Map<string, number>();
  const orderAssignedRider = new Map<string, string>();
  const timeToOfferSamples: number[] = [];
  const violations: string[] = [];
  let ignoredOffers = 0;
  let doubleAcceptReplays = 0;
  let lateAccepts = 0;
  let acceptedOrders = 0;
  let pingErrors = 0;
  let running = true;

  // 2. Riders ping every 5s and poll/accept offers
  const pingLoop = setInterval(() => {
    if (!running) return;
    riders.forEach((rider, i) => {
      const coord = riderCoords[i];
      if (!coord) return;
      coord.lat += (Math.random() - 0.5) * 0.0005;
      coord.lng += (Math.random() - 0.5) * 0.0005;
      void fetch(`${BASE_URL}/api/riders/${rider.id}/location`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${rider.token}`,
        },
        body: JSON.stringify({ lat: coord.lat, lng: coord.lng }),
      })
        .then((r) => {
          if (r.status !== 204) pingErrors += 1;
        })
        .catch(() => {
          pingErrors += 1;
        });
    });
  }, 5000);

  const offerLoop = setInterval(() => {
    if (!running) return;
    void Promise.allSettled(
      riders.map(async (rider) => {
        const res = await apiJson<{ offers: Array<{ offer_id: string; order_id: string }> }>(
          `/api/riders/${rider.id}/offers`,
          { token: rider.token }
        );
        if (res.status !== 200 || !res.data?.offers) return;

        for (const offer of res.data.offers) {
          if (!offeredAtByOrder.has(offer.order_id)) {
            const readyAt = readyAtByOrder.get(offer.order_id);
            if (readyAt) {
              const dt = Date.now() - readyAt;
              offeredAtByOrder.set(offer.order_id, Date.now());
              timeToOfferSamples.push(dt);
            }
          }

          // Intentionally ignore ~8% of offers to exercise expiry + reassignment
          if (Math.random() < 0.08 && ignoredOffers < Math.max(5, Math.floor(ORDER_COUNT * 0.05))) {
            ignoredOffers += 1;
            continue;
          }

          // Deliberately double-accept in parallel to stress idempotency & locking
          const [a1, a2] = await Promise.all([
            apiJson<{ status: string; rider_id?: string }>(
              `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`,
              { method: "POST", token: rider.token }
            ),
            apiJson<{ status: string; rider_id?: string; replayed?: boolean }>(
              `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`,
              { method: "POST", token: rider.token }
            ),
          ]);

          const statuses = [a1.status, a2.status];
          if (statuses.includes(200)) {
            const prevRider = orderAssignedRider.get(offer.order_id);
            if (prevRider && prevRider !== rider.id) {
              violations.push(
                `DOUBLE_ASSIGNMENT: order ${offer.order_id} accepted by ${prevRider} and ${rider.id}`
              );
            } else if (!prevRider) {
              orderAssignedRider.set(offer.order_id, rider.id);
              acceptedOrders += 1;
              const newCount = (riderAssignedCount.get(rider.id) ?? 0) + 1;
              riderAssignedCount.set(rider.id, newCount);
              if (newCount > RIDER_CAPACITY) {
                violations.push(
                  `CAPACITY_EXCEEDED: rider ${rider.id} has ${newCount} > ${RIDER_CAPACITY}`
                );
              }
            }
            if (a1.status === 200 && a2.status === 200) {
              doubleAcceptReplays += 1;
            }

            // Deliver fast so riders free capacity smoothly during the 2-minute window
            setTimeout(() => {
              void (async () => {
                await apiJson(`/api/orders/${offer.order_id}/status`, {
                  method: "POST",
                  token: rider.token,
                  body: { status: "PICKED_UP" },
                });
                await apiJson(`/api/orders/${offer.order_id}/status`, {
                  method: "POST",
                  token: rider.token,
                  body: { status: "DELIVERED" },
                });
                riderAssignedCount.set(
                  rider.id,
                  Math.max(0, (riderAssignedCount.get(rider.id) ?? 1) - 1)
                );
              })();
            }, 300);
          } else if (statuses.includes(409)) {
            lateAccepts += 1;
          }
        }
      })
    );
  }, 600);

  // 3. Create, pay, accept, and mark READY orders spread across the window
  const intervalMs = Math.max(20, Math.floor((DURATION_MS * 0.6) / ORDER_COUNT));
  const createdOrderIds: string[] = [];

  for (let i = 0; i < ORDER_COUNT; i++) {
    const customer = customers[i % customers.length];
    const restaurant = restaurants[i % restaurants.length];
    if (!customer || !restaurant) continue;

    void (async () => {
      const amount = 250 + (i % 5) * 50;
      const createRes = await apiJson<{ id: string; total: number }>("/api/orders", {
        method: "POST",
        token: customer.token,
        headers: { "Idempotency-Key": `sim-${randomUUID()}` },
        body: {
          restaurant_id: restaurant.id,
          items: [{ name: "Sim Combo", qty: 1, price: amount }],
        },
      });
      if (createRes.status !== 201 && createRes.status !== 200) {
        violations.push(`ORDER_CREATE_FAILED: ${createRes.status}`);
        return;
      }
      const orderId = createRes.data.id;
      createdOrderIds.push(orderId);

      // Signed payment webhook
      const rawWebhook = JSON.stringify({
        id: `evt_sim_${orderId}`,
        type: "payment.succeeded",
        data: { order_id: orderId, amount: createRes.data.total },
      });
      const payRes = await fetch(`${BASE_URL}/api/payments/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Signature": signWebhook(rawWebhook),
        },
        body: rawWebhook,
      });
      if (payRes.status !== 200) {
        violations.push(`WEBHOOK_FAILED: order ${orderId} status=${payRes.status}`);
        return;
      }

      const accRes = await apiJson(`/api/orders/${orderId}/status`, {
        method: "POST",
        token: restaurant.token,
        body: { status: "ACCEPTED" },
      });
      if (accRes.status !== 200) {
        violations.push(`ACCEPT_FAILED: order ${orderId} status=${accRes.status}`);
        return;
      }

      readyAtByOrder.set(orderId, Date.now());
      const readyRes = await apiJson(`/api/orders/${orderId}/status`, {
        method: "POST",
        token: restaurant.token,
        body: { status: "READY" },
      });
      if (readyRes.status !== 200) {
        violations.push(`READY_FAILED: order ${orderId} status=${readyRes.status}`);
      }
    })();

    await new Promise((r) => setTimeout(r, intervalMs));
  }

  // Wait for remaining orders to be offered & accepted
  const deadline = Date.now() + Math.max(25_000, DURATION_MS * 0.6);
  while (acceptedOrders < ORDER_COUNT && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500));
  }

  running = false;
  clearInterval(pingLoop);
  clearInterval(offerLoop);

  const summary = {
    orders_requested: ORDER_COUNT,
    orders_created: createdOrderIds.length,
    orders_accepted: acceptedOrders,
    double_accept_replays: doubleAcceptReplays,
    ignored_offers: ignoredOffers,
    late_accept_conflicts: lateAccepts,
    ping_errors: pingErrors,
    time_to_offer_ms: {
      count: timeToOfferSamples.length,
      p50: percentile(timeToOfferSamples, 0.5),
      p95: percentile(timeToOfferSamples, 0.95),
    },
    violations_count: violations.length,
  };

  console.log("\n=== SIMULATION SUMMARY ===");
  console.log(JSON.stringify(summary, null, 2));

  if (acceptedOrders < ORDER_COUNT) {
    violations.push(`STRANDED_ORDERS: only ${acceptedOrders}/${ORDER_COUNT} accepted before deadline`);
  }
  if (pingErrors > 0) {
    violations.push(`PING_ERRORS: ${pingErrors} rider location pings failed`);
  }

  if (violations.length > 0) {
    console.error("\nVIOLATIONS:");
    for (const v of violations.slice(0, 20)) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log("\nPASS: Zero violations detected.");
}

run().catch((err) => {
  console.error("Simulator crashed:", err);
  process.exit(1);
});
