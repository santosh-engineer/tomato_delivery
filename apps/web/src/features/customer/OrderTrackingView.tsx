import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bike,
  Bot,
  CreditCard,
  RefreshCw,
  Send,
  WifiOff,
  Zap,
} from "lucide-react";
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
    onSuccess: () => onOrderUpdated(),
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/orders/${order.id}/status`, {
        method: "POST",
        token,
        body: { status: "CANCELLED" },
      }),
    onSuccess: () => onOrderUpdated(),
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

  const runDemoDeliverySimulation = async () => {
    setSimRunning(true);
    simAbortRef.current = false;
    try {
      setSimStatus("Verifying payment via signed webhook...");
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

      await apiRequest(`/api/riders/${riderAuth.user.id}/location`, {
        method: "POST",
        token: riderAuth.token,
        body: { lat: restPoint.lat - 0.004, lng: restPoint.lng - 0.003 },
      });

      if (order.status === "PLACED") {
        setSimStatus("Kitchen accepting order...");
        await apiRequest(`/api/orders/${order.id}/status`, {
          method: "POST",
          token: restAuth.token,
          body: { status: "ACCEPTED" },
        });
        await new Promise((r) => setTimeout(r, 800));
      }

      if (order.status === "PLACED" || order.status === "ACCEPTED") {
        setSimStatus("Marking READY — dispatching nearest rider...");
        await apiRequest(`/api/orders/${order.id}/status`, {
          method: "POST",
          token: restAuth.token,
          body: { status: "READY" },
        });
      }

      setSimStatus("Waiting for live dispatch offer...");
      let accepted = false;
      for (let i = 0; i < 20 && !simAbortRef.current; i++) {
        const offersRes = await apiRequest<{
          offers: Array<{ offer_id: string; order_id: string }>;
        }>(`/api/riders/${riderAuth.user.id}/offers`, { token: riderAuth.token });
        const target = offersRes.offers.find((o) => o.order_id === order.id);
        if (target) {
          setSimStatus("Rider accepted offer — heading to pickup...");
          await apiRequest(`/api/riders/${riderAuth.user.id}/offers/${target.offer_id}/accept`, {
            method: "POST",
            token: riderAuth.token,
          });
          accepted = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 450));
      }

      if (!accepted) {
        setSimStatus("Offer did not arrive yet. Please retry.");
        return;
      }

      await new Promise((r) => setTimeout(r, 700));
      await apiRequest(`/api/riders/${riderAuth.user.id}/location`, {
        method: "POST",
        token: riderAuth.token,
        body: { lat: restPoint.lat, lng: restPoint.lng },
      });

      setSimStatus("Order picked up — streaming live GPS...");
      await apiRequest(`/api/orders/${order.id}/status`, {
        method: "POST",
        token: riderAuth.token,
        body: { status: "PICKED_UP" },
      });

      const steps = 6;
      for (let s = 1; s <= steps && !simAbortRef.current; s++) {
        const t = s / steps;
        await apiRequest(`/api/riders/${riderAuth.user.id}/location`, {
          method: "POST",
          token: riderAuth.token,
          body: {
            lat: restPoint.lat + (dropPoint.lat - restPoint.lat) * t,
            lng: restPoint.lng + (dropPoint.lng - restPoint.lng) * t,
          },
        });
        await new Promise((r) => setTimeout(r, 850));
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
  const latestSource = chatHistory[chatHistory.length - 1]?.res.source ?? "llm";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="tomato-btn-secondary text-sm min-h-[40px]">
          <ArrowLeft className="h-4 w-4" />
          Back to Orders
        </button>
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono px-2.5 py-1 rounded-full bg-[#F5F5F4] dark:bg-stone-800 border border-[#E7E5E4] dark:border-[#292524] text-stone-600 dark:text-stone-300">
            Order #{order.id.slice(0, 8)}
          </span>
          <StatusBadge status={order.status} />
        </div>
      </div>

      {reconnecting ? (
        <div
          role="status"
          className="rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-4 py-2.5 text-sm text-amber-900 dark:text-amber-200 flex items-center gap-2"
        >
          <WifiOff className="h-4 w-4" />
          Live connection interrupted. Reconnecting and re-syncing order snapshot...
        </div>
      ) : null}

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Left Showpiece Card (65%) */}
        <div className="lg:col-span-8 tomato-card p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wide ${
                    connected
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900"
                      : "bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      connected ? "bg-emerald-500 animate-pulse" : "bg-amber-500"
                    }`}
                  />
                  {connected ? "LIVE SSE" : reconnecting ? "RECONNECTING" : "CONNECTING"}
                </span>

                {riderPos ? (
                  <span
                    className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border tabular-nums ${
                      riderPos.stale
                        ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900"
                        : "bg-[#F5F5F4] text-stone-700 border-[#E7E5E4] dark:bg-stone-800 dark:text-stone-300 dark:border-stone-700"
                    }`}
                  >
                    GPS {riderPos.age_seconds}s ago{riderPos.stale ? " · stale" : ""}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap items-baseline gap-3">
                <p className="text-4xl sm:text-[44px] font-bold tabular-nums tracking-tight leading-none text-espresso dark:text-white">
                  {order.status === "DELIVERED"
                    ? "Arrived"
                    : order.status === "CANCELLED"
                      ? "Cancelled"
                      : formatEta(eta?.eta_seconds ?? null)}
                </p>
                {eta?.distance_remaining_m && order.status !== "DELIVERED" && order.status !== "CANCELLED" ? (
                  <span className="text-sm font-medium text-stone-500 dark:text-stone-400 tabular-nums">
                    {formatDistance(eta.distance_remaining_m)} away
                  </span>
                ) : null}
              </div>

              <p className="text-sm text-stone-500 dark:text-stone-400">
                {order.restaurant_name ?? "Kitchen"} · {formatInr(order.total)} ·{" "}
                {order.paid_at ? "Payment verified" : "Payment pending"}
              </p>
            </div>

            {order.rider_name ? (
              <div className="inline-flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-[#FAFAF9] dark:bg-[#0C0A09] border border-[#E7E5E4] dark:border-[#292524]">
                <span className="h-9 w-9 rounded-full bg-espresso dark:bg-stone-100 text-white dark:text-espresso flex items-center justify-center">
                  <Bike className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-semibold leading-tight">{order.rider_name}</p>
                  <p className="text-xs text-stone-500">Assigned courier</p>
                </div>
              </div>
            ) : null}
          </div>

          <LiveMap
            restaurant={order.restaurant_location}
            dropoff={order.dropoff}
            rider={riderPos ? { lat: riderPos.lat, lng: riderPos.lng } : null}
          />

          {/* 5-step Progress Rail */}
          {order.status !== "CANCELLED" ? (
            <ol className="grid grid-cols-5 gap-2.5 pt-1" aria-label="Order progress">
              {TIMELINE_STEPS.map((step, idx) => {
                const isCompleted = currentStepIndex > idx || order.status === "DELIVERED";
                const isCurrent = currentStepIndex === idx && order.status !== "DELIVERED";
                return (
                  <li key={step.status}>
                    <div
                      className={`h-1.5 rounded-full transition-colors duration-200 ${
                        isCompleted
                          ? "bg-emerald-600"
                          : isCurrent
                            ? "bg-tomato-700"
                            : "bg-stone-200 dark:bg-stone-800"
                      }`}
                    />
                    <span
                      className={`block mt-2 text-xs font-medium ${
                        isCurrent
                          ? "text-tomato-700 dark:text-tomato-400 font-semibold"
                          : isCompleted
                            ? "text-espresso dark:text-stone-100"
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

          <div className="pt-2 border-t border-[#E7E5E4] dark:border-[#292524] flex flex-wrap gap-2.5">
            {canSimulate ? (
              <button
                type="button"
                disabled={simRunning}
                onClick={() => void runDemoDeliverySimulation()}
                className="tomato-btn-primary"
              >
                {simRunning ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Zap className="h-4 w-4" />
                )}
                {simRunning ? "Simulating..." : "Simulate Rider (Demo Mode)"}
              </button>
            ) : null}

            {!order.paid_at && order.status === "PLACED" ? (
              <button
                type="button"
                disabled={payMutation.isPending}
                onClick={() => payMutation.mutate()}
                className="tomato-btn-dark"
              >
                <CreditCard className="h-4 w-4" />
                {payMutation.isPending ? "Verifying..." : `Pay ${formatInr(order.total)}`}
              </button>
            ) : null}

            {order.status === "PLACED" ? (
              <button
                type="button"
                disabled={cancelMutation.isPending}
                onClick={() => cancelMutation.mutate()}
                className="tomato-btn-secondary"
              >
                Cancel Order
              </button>
            ) : null}
          </div>

          {simStatus ? (
            <p className="text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-3.5 py-2.5 rounded-xl">
              Demo simulation: {simStatus}
            </p>
          ) : null}
        </div>

        {/* Right Grounded Dispatch Assistant (35%) */}
        <aside className="lg:col-span-4 tomato-card p-5 flex flex-col min-h-[480px] max-h-[680px]">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#E7E5E4] dark:border-[#292524]">
            <div className="flex items-center gap-2.5">
              <span className="h-9 w-9 rounded-xl bg-[#F5F5F4] dark:bg-stone-800 text-espresso dark:text-stone-100 flex items-center justify-center">
                <Bot className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-bold leading-tight">Dispatch Assistant</h2>
                <p className="text-[11px] text-stone-500">Grounded in live telemetry</p>
              </div>
            </div>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#F5F5F4] dark:bg-stone-800 border border-[#E7E5E4] dark:border-[#292524] text-stone-600 dark:text-stone-300">
              source: {latestSource}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5 py-3 border-b border-[#E7E5E4] dark:border-[#292524]">
            {["Where is my rider?", "Why is it late?", "Any delay?"].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => supportMutation.mutate(preset)}
                disabled={supportMutation.isPending}
                className="text-xs font-medium px-3 py-1.5 rounded-full bg-[#F5F5F4] dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 text-stone-700 dark:text-stone-200 transition-colors min-h-[32px]"
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto py-4 space-y-3.5">
            {chatHistory.length === 0 ? (
              <p className="text-xs text-stone-400 text-center py-8 px-4">
                Ask about ETA, rider location, or delays. Answers are verified against live order status and deterministic delay rules.
              </p>
            ) : (
              chatHistory.map((item, idx) => (
                <div key={idx} className="space-y-2.5">
                  <div className="ml-8 rounded-2xl rounded-tr-sm bg-espresso dark:bg-stone-100 text-white dark:text-espresso px-3.5 py-2.5 text-sm">
                    {item.q}
                  </div>
                  <div className="mr-3 rounded-2xl rounded-tl-sm bg-[#F5F5F4] dark:bg-[#0C0A09] border border-[#E7E5E4] dark:border-[#292524] px-3.5 py-3 text-sm space-y-2">
                    <p className="leading-relaxed text-espresso dark:text-stone-100">
                      {item.res.answer}
                    </p>
                    <div className="flex flex-wrap gap-1.5 text-[11px] font-medium">
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900">
                        status: {item.res.status}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-white dark:bg-stone-900 border border-[#E7E5E4] dark:border-stone-700 text-stone-600 dark:text-stone-300">
                        delay: {item.res.delay_reason}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-white dark:bg-stone-900 border border-[#E7E5E4] dark:border-stone-700 text-stone-500">
                        source: {item.res.source}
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
            className="pt-3 border-t border-[#E7E5E4] dark:border-[#292524] flex gap-2"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about ETA, rider, or order..."
              aria-label="Ask dispatch assistant"
              className="tomato-input flex-1"
            />
            <button
              type="submit"
              disabled={supportMutation.isPending || !question.trim()}
              aria-label="Send question"
              className="tomato-btn-primary px-3.5 shrink-0"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </aside>
      </div>
    </div>
  );
}
