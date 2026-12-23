import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, Bot, Clock, MapPin, Play, RefreshCw, Send, WifiOff } from "lucide-react";
import { apiRequest, ApiError, connectAuthenticatedSse } from "../../lib/api";
import { formatDistance, formatEta, formatInr } from "../../lib/format";
import type {
  DemoAccount,
  Order,
  OrderStatus,
  RiderPosition,
  SupportResponse,
  TrackingEta,
} from "../../lib/types";
import { LiveMap } from "../../components/LiveMap";
import { StatusBadge } from "../../components/StatusBadge";

const TIMELINE_STEPS: Array<{ status: OrderStatus; label: string }> = [
  { status: "PLACED", label: "Placed" },
  { status: "ACCEPTED", label: "Preparing" },
  { status: "READY", label: "Ready" },
  { status: "PICKED_UP", label: "On the Way" },
  { status: "DELIVERED", label: "Delivered" },
];

interface OrderTrackingViewProps {
  token: string;
  initialOrder: Order;
  onBack: () => void;
  onOrderUpdated: () => void;
}

export function OrderTrackingView({
  token,
  initialOrder,
  onBack,
  onOrderUpdated,
}: OrderTrackingViewProps) {
  const [order, setOrder] = useState<Order>(initialOrder);
  const [riderPos, setRiderPos] = useState<RiderPosition | null>(null);
  const [eta, setEta] = useState<TrackingEta | null>(null);
  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [question, setQuestion] = useState("");
  const [chatHistory, setChatHistory] = useState<Array<{ q: string; res: SupportResponse }>>([]);
  const [simRunning, setSimRunning] = useState(false);
  const [simStatus, setSimStatus] = useState<string | null>(null);
  const simAbortRef = useRef(false);

  useEffect(() => {
    setOrder(initialOrder);
  }, [initialOrder]);

  useEffect(() => {
    const close = connectAuthenticatedSse(`/api/orders/${order.id}/track`, token, {
      onOpen: () => {
        setConnected(true);
        setReconnecting(false);
      },
      onError: () => {
        setConnected(false);
        setReconnecting(true);
      },
      onEvent: (event, data) => {
        const payload = data as Record<string, unknown>;
        if (event === "status") {
          setOrder((prev) => ({
            ...prev,
            status: (payload.status as OrderStatus) ?? prev.status,
            paid_at: payload.paid_at !== undefined ? (payload.paid_at as string | null) : prev.paid_at,
            rider_id: payload.rider_id !== undefined ? (payload.rider_id as string | null) : prev.rider_id,
            rider_name: payload.rider_name !== undefined ? (payload.rider_name as string | null) : prev.rider_name,
            restaurant_location:
              (payload.restaurant_location as Order["restaurant_location"]) ?? prev.restaurant_location,
            dropoff: (payload.dropoff as Order["dropoff"]) ?? prev.dropoff,
          }));
        } else if (event === "location") {
          setRiderPos(data as RiderPosition);
        } else if (event === "eta") {
          setEta(data as TrackingEta);
        }
      },
    });
    return () => {
      simAbortRef.current = true;
      close();
    };
  }, [order.id, token]);

  const payMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/payments/mock/${order.id}/pay`, { method: "POST", token }),
    onSuccess: () => {
      onOrderUpdated();
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/orders/${order.id}/status`, {
        method: "POST",
        token,
        body: { status: "CANCELLED" },
      }),
    onSuccess: () => {
      onOrderUpdated();
    },
  });

  const supportMutation = useMutation({
    mutationFn: (q: string) =>
      apiRequest<SupportResponse>("/api/support/ask", {
        method: "POST",
        token,
        body: { order_id: order.id, question: q },
      }),
    onSuccess: (res, q) => {
      setChatHistory((prev) => [...prev, { q, res }]);
      setQuestion("");
    },
  });

  // Reviewer-only simulation mode driving REAL backend endpoints with demo accounts
  const runDemoDeliverySimulation = async () => {
    setSimRunning(true);
    simAbortRef.current = false;
    try {
      setSimStatus("Paying order via signed webhook...");
      if (!order.paid_at) {
        await apiRequest(`/api/payments/mock/${order.id}/pay`, { method: "POST", token });
      }
      const { accounts } = await apiRequest<{ accounts: DemoAccount[] }>("/api/auth/demo-accounts");
      const riderAcc = accounts.find((a) => a.role === "rider");
      const restAcc = accounts.find((a) => a.role === "restaurant");
      if (!riderAcc || !restAcc) {
        setSimStatus("Demo restaurant/rider accounts not found.");
        return;
      }

      const [restAuth, riderAuth] = await Promise.all([
        apiRequest<{ token: string; user: { id: string } }>("/api/auth/login", {
          method: "POST",
          body: { email: restAcc.email, password: "tomato-demo-123" },
        }),
        apiRequest<{ token: string; user: { id: string } }>("/api/auth/login", {
          method: "POST",
          body: { email: riderAcc.email, password: "tomato-demo-123" },
        }),
      ]);

      const restPoint = order.restaurant_location ?? { lat: 17.3915, lng: 78.4812 };
      const dropPoint = order.dropoff;

      // Put demo rider online near the restaurant
      await apiRequest(`/api/riders/${riderAuth.user.id}/location`, {
        method: "POST",
        token: riderAuth.token,
        body: { lat: restPoint.lat - 0.004, lng: restPoint.lng - 0.003 },
      });

      if (order.status === "PLACED") {
        setSimStatus("Restaurant accepting order...");
        await apiRequest(`/api/orders/${order.id}/status`, {
          method: "POST",
          token: restAuth.token,
          body: { status: "ACCEPTED" },
        });
        await new Promise((r) => setTimeout(r, 900));
      }

      if (order.status === "PLACED" || order.status === "ACCEPTED") {
        setSimStatus("Marking order READY for dispatch...");
        await apiRequest(`/api/orders/${order.id}/status`, {
          method: "POST",
          token: restAuth.token,
          body: { status: "READY" },
        });
      }

      setSimStatus("Waiting for dispatch engine to offer rider...");
      let accepted = false;
      for (let i = 0; i < 20 && !simAbortRef.current; i++) {
        const offersRes = await apiRequest<{
          offers: Array<{ offer_id: string; order_id: string }>;
        }>(`/api/riders/${riderAuth.user.id}/offers`, { token: riderAuth.token });
        const target = offersRes.offers.find((o) => o.order_id === order.id);
        if (target) {
          setSimStatus("Rider accepting offer...");
          await apiRequest(`/api/riders/${riderAuth.user.id}/offers/${target.offer_id}/accept`, {
            method: "POST",
            token: riderAuth.token,
          });
          accepted = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 600));
      }

      if (!accepted) {
        setSimStatus("Offer did not arrive yet (check worker/restaurant).");
        return;
      }

      setSimStatus("Rider heading to restaurant...");
      await new Promise((r) => setTimeout(r, 800));
      await apiRequest(`/api/riders/${riderAuth.user.id}/location`, {
        method: "POST",
        token: riderAuth.token,
        body: { lat: restPoint.lat, lng: restPoint.lng },
      });

      setSimStatus("Picking up order...");
      await apiRequest(`/api/orders/${order.id}/status`, {
        method: "POST",
        token: riderAuth.token,
        body: { status: "PICKED_UP" },
      });

      setSimStatus("Delivering live — watch the rider move!");
      const steps = 6;
      for (let s = 1; s <= steps && !simAbortRef.current; s++) {
        const t = s / steps;
        const lat = restPoint.lat + (dropPoint.lat - restPoint.lat) * t;
        const lng = restPoint.lng + (dropPoint.lng - restPoint.lng) * t;
        await apiRequest(`/api/riders/${riderAuth.user.id}/location`, {
          method: "POST",
          token: riderAuth.token,
          body: { lat, lng },
        });
        await new Promise((r) => setTimeout(r, 900));
      }

      await apiRequest(`/api/orders/${order.id}/status`, {
        method: "POST",
        token: riderAuth.token,
        body: { status: "DELIVERED" },
      });
      setSimStatus("Delivered! Simulation complete.");
      onOrderUpdated();
    } catch (err) {
      setSimStatus(err instanceof ApiError ? err.message : "Simulation stopped with an error.");
    } finally {
      setSimRunning(false);
    }
  };

  const currentStepIndex = TIMELINE_STEPS.findIndex((s) => s.status === order.status);
  const canSimulate =
    order.status !== "DELIVERED" &&
    order.status !== "CANCELLED" &&
    order.restaurant_name === "Deccan Spice Kitchen";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="tomato-btn-secondary text-sm">
          <ArrowLeft className="h-4 w-4" />
          Back to Orders
        </button>
        <div className="flex items-center gap-2 text-xs font-medium">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full ${
              connected
                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
            }`}
          >
            {connected ? "Live SSE Connected" : reconnecting ? "Reconnecting..." : "Connecting..."}
          </span>
          <StatusBadge status={order.status} />
        </div>
      </div>

      {reconnecting ? (
        <div role="status" className="rounded-xl bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 px-4 py-2.5 text-sm text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <WifiOff className="h-4 w-4" />
          Live connection interrupted. Reconnecting and re-syncing order snapshot...
        </div>
      ) : null}

      <div className="grid lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-5">
          <div className="tomato-card p-5 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                  Estimated Arrival
                </p>
                <p className="text-4xl font-extrabold tabular-nums text-stone-900 dark:text-white mt-0.5">
                  {order.status === "DELIVERED"
                    ? "Arrived"
                    : order.status === "CANCELLED"
                      ? "Cancelled"
                      : formatEta(eta?.eta_seconds ?? null)}
                </p>
                <p className="text-sm text-stone-500 dark:text-stone-400 mt-1 flex items-center gap-2 tabular-nums">
                  <MapPin className="h-4 w-4 text-tomato-600" />
                  {eta?.distance_remaining_m ? `${formatDistance(eta.distance_remaining_m)} away` : "Tracking route"}
                  {riderPos ? (
                    <span className={riderPos.stale ? "text-amber-600 font-semibold" : ""}>
                      • Rider updated {riderPos.age_seconds}s ago{riderPos.stale ? " (stale)" : ""}
                    </span>
                  ) : null}
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold">{order.restaurant_name ?? "Restaurant"}</p>
                <p className="text-sm text-stone-500 tabular-nums">{formatInr(order.total)}</p>
                <p className="text-xs text-stone-400 mt-0.5">
                  {order.paid_at ? "Paid" : "Payment pending"}
                </p>
              </div>
            </div>

            <LiveMap
              restaurant={order.restaurant_location}
              dropoff={order.dropoff}
              rider={riderPos ? { lat: riderPos.lat, lng: riderPos.lng } : null}
            />

            {order.status !== "CANCELLED" ? (
              <ol className="grid grid-cols-5 gap-2 pt-2" aria-label="Order progress">
                {TIMELINE_STEPS.map((step, idx) => {
                  const done = currentStepIndex >= idx;
                  return (
                    <li key={step.status} className="text-center">
                      <div
                        className={`h-2 rounded-full transition-colors ${
                          done ? "bg-tomato-600" : "bg-stone-200 dark:bg-stone-800"
                        }`}
                      />
                      <span
                        className={`block mt-1.5 text-xs font-medium ${
                          done
                            ? "text-stone-900 dark:text-stone-100"
                            : "text-stone-400 dark:text-stone-500"
                        }`}
                      >
                        {step.label}
                      </span>
                    </li>
                  );
                })}
              </ol>
            ) : null}

            <div className="flex flex-wrap gap-2.5 pt-2">
              {!order.paid_at && order.status === "PLACED" ? (
                <button
                  type="button"
                  disabled={payMutation.isPending}
                  onClick={() => payMutation.mutate()}
                  className="tomato-btn-primary text-sm"
                >
                  {payMutation.isPending ? "Processing..." : `Pay ${formatInr(order.total)} (Mock Webhook)`}
                </button>
              ) : null}

              {order.status === "PLACED" ? (
                <button
                  type="button"
                  disabled={cancelMutation.isPending}
                  onClick={() => cancelMutation.mutate()}
                  className="tomato-btn-secondary text-sm"
                >
                  Cancel Order
                </button>
              ) : null}

              {canSimulate ? (
                <button
                  type="button"
                  disabled={simRunning}
                  onClick={() => void runDemoDeliverySimulation()}
                  className="tomato-btn-secondary text-sm border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                >
                  {simRunning ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="h-4 w-4" />
                  )}
                  {simRunning ? "Simulating..." : "Simulate Rider (Demo Mode)"}
                </button>
              ) : null}
            </div>
            {simStatus ? (
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 rounded-lg">
                Demo simulation: {simStatus}
              </p>
            ) : null}
          </div>
        </div>

        <div className="tomato-card p-5 flex flex-col max-h-[600px]">
          <div className="flex items-center gap-2 pb-3 border-b border-stone-200 dark:border-stone-800">
            <Bot className="h-5 w-5 text-tomato-600" />
            <div>
              <h2 className="text-sm font-bold">Order Support Assistant</h2>
              <p className="text-xs text-stone-500">Grounded in live database & GPS facts</p>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto py-4 space-y-3 min-h-[200px]">
            {chatHistory.length === 0 ? (
              <div className="space-y-2">
                <p className="text-xs text-stone-500">Try asking:</p>
                {["Where is my order?", "Why is it taking long?"].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => supportMutation.mutate(preset)}
                    disabled={supportMutation.isPending}
                    className="block w-full text-left text-xs px-3 py-2 rounded-xl bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 transition-colors"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            ) : (
              chatHistory.map((item, idx) => (
                <div key={idx} className="space-y-2">
                  <div className="ml-8 rounded-2xl rounded-tr-sm bg-tomato-600 text-white px-3.5 py-2 text-sm">
                    {item.q}
                  </div>
                  <div className="mr-4 rounded-2xl rounded-tl-sm bg-stone-100 dark:bg-stone-800 px-3.5 py-2.5 text-sm space-y-1.5">
                    <p>{item.res.answer}</p>
                    <div className="flex flex-wrap gap-1.5 text-[11px] font-medium text-stone-500 dark:text-stone-400">
                      <span className="px-2 py-0.5 rounded bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700">
                        {item.res.status}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700">
                        {item.res.delay_reason}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700">
                        <Clock className="inline h-3 w-3 mr-0.5" />
                        {item.res.source}
                      </span>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (question.trim()) supportMutation.mutate(question.trim());
            }}
            className="pt-3 border-t border-stone-200 dark:border-stone-800 flex gap-2"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about your order..."
              aria-label="Ask order support"
              className="flex-1 min-h-[44px] px-3 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm focus:outline-none focus:ring-2 focus:ring-tomato-500"
            />
            <button
              type="submit"
              disabled={supportMutation.isPending || !question.trim()}
              aria-label="Send question"
              className="tomato-btn-primary px-3.5"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
