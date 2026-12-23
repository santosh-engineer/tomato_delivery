import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, CheckCircle2, Navigation, Power } from "lucide-react";
import { apiRequest, ApiError } from "../../lib/api";
import { formatInr } from "../../lib/format";
import type { OrderStatus, RiderActiveState, RiderOffer } from "../../lib/types";
import { EmptyState, ErrorRetry, LoadingSkeleton } from "../../components/States";
import { StatusBadge } from "../../components/StatusBadge";

function OfferCountdown({ expiresAt }: { expiresAt: string }) {
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000))
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft(
        Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000))
      );
    }, 300);
    return () => clearInterval(timer);
  }, [expiresAt]);

  const pct = Math.min(100, Math.max(0, (secondsLeft / 30) * 100));
  const urgent = secondsLeft <= 10;

  return (
    <div className="space-y-1.5 w-24 text-right shrink-0">
      <span
        className={`inline-block text-sm font-bold tabular-nums px-2.5 py-0.5 rounded-full ${
          urgent
            ? "bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900"
            : "bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900"
        }`}
      >
        {secondsLeft}s
      </span>
      <div className="h-1.5 w-full rounded-full bg-stone-200 dark:bg-stone-800 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            urgent ? "bg-red-600" : "bg-amber-500"
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function RiderConsole({ token, riderId }: { token: string; riderId: string }) {
  const qc = useQueryClient();
  const [lastPingAt, setLastPingAt] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const activeQuery = useQuery({
    queryKey: ["rider-active", riderId],
    queryFn: () => apiRequest<RiderActiveState>(`/api/riders/${riderId}/active`, { token }),
    refetchInterval: 3000,
  });

  const offersQuery = useQuery({
    queryKey: ["rider-offers", riderId],
    queryFn: () =>
      apiRequest<{ offers: RiderOffer[] }>(`/api/riders/${riderId}/offers`, { token }),
    refetchInterval: 1500,
  });

  const online = activeQuery.data?.online ?? false;

  useEffect(() => {
    if (!online) return;
    let lat = activeQuery.data?.location?.lat ?? 17.3885;
    let lng = activeQuery.data?.location?.lng ?? 78.4842;

    const sendPing = () => {
      lat += (Math.random() - 0.5) * 0.0004;
      lng += (Math.random() - 0.5) * 0.0004;
      void apiRequest(`/api/riders/${riderId}/location`, {
        method: "POST",
        token,
        body: { lat, lng },
      }).then(() => setLastPingAt(new Date().toLocaleTimeString()));
    };

    const timer = setInterval(sendPing, 5000);
    return () => clearInterval(timer);
  }, [online, riderId, token, activeQuery.data?.location?.lat, activeQuery.data?.location?.lng]);

  const toggleOnlineMutation = useMutation({
    mutationFn: (nextOnline: boolean) =>
      apiRequest(`/api/riders/${riderId}/status`, {
        method: "POST",
        token,
        body: { online: nextOnline },
      }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ["rider-active", riderId] });
    },
  });

  const acceptOfferMutation = useMutation({
    mutationFn: (offerId: string) =>
      apiRequest(`/api/riders/${riderId}/offers/${offerId}/accept`, {
        method: "POST",
        token,
      }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ["rider-offers", riderId] });
      void qc.invalidateQueries({ queryKey: ["rider-active", riderId] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiError ? err.message : "Could not accept offer.");
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ orderId, status }: { orderId: string; status: OrderStatus }) =>
      apiRequest(`/api/orders/${orderId}/status`, {
        method: "POST",
        token,
        body: { status },
      }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ["rider-active", riderId] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiError ? err.message : "Could not update delivery.");
    },
  });

  if (activeQuery.isLoading) return <LoadingSkeleton rows={3} />;
  if (activeQuery.isError) {
    return (
      <ErrorRetry
        message="Unable to load rider status."
        onRetry={() => void activeQuery.refetch()}
      />
    );
  }

  const offers = offersQuery.data?.offers ?? [];
  const activeDeliveries = activeQuery.data?.active_deliveries ?? [];

  return (
    <div className="space-y-6">
      <div className="tomato-card p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div
            className={`h-12 w-12 rounded-2xl flex items-center justify-center ${
              online
                ? "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900"
                : "bg-[#F5F5F4] text-stone-500 border border-[#E7E5E4] dark:bg-stone-800 dark:border-stone-700"
            }`}
          >
            <Bike className="h-6 w-6" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight">
                {online ? "Online · Ready for Offers" : "Offline"}
              </h1>
              <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[#F5F5F4] dark:bg-stone-800 border border-[#E7E5E4] dark:border-[#292524] tabular-nums">
                Capacity {activeDeliveries.length}/{activeQuery.data?.capacity ?? 2}
              </span>
            </div>
            <p className="text-xs text-stone-500 mt-1 tabular-nums">
              {online
                ? `GPS ping active every 5s${lastPingAt ? ` · Last ping ${lastPingAt}` : ""}`
                : "Go online to start receiving nearby delivery offers."}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={toggleOnlineMutation.isPending}
          onClick={() => toggleOnlineMutation.mutate(!online)}
          className={online ? "tomato-btn-secondary" : "tomato-btn-primary"}
        >
          <Power className="h-4 w-4" />
          {online ? "Go Offline" : "Go Online"}
        </button>
      </div>

      {actionError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400 font-medium bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-4 py-2.5">
          {actionError}
        </p>
      ) : null}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold tracking-tight">Incoming Offers</h2>
          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[#F5F5F4] dark:bg-stone-800 tabular-nums">
            {offers.length}
          </span>
        </div>

        {offers.length === 0 ? (
          <EmptyState
            title="No pending offers"
            description="Stay online — new offers appear automatically with a 30-second countdown."
          />
        ) : (
          <div className="grid sm:grid-cols-2 gap-4">
            {offers.map((offer) => (
              <div
                key={offer.offer_id}
                className="tomato-card p-5 border-amber-300 dark:border-amber-800 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                      New Dispatch Offer
                    </p>
                    <p className="font-bold text-base mt-0.5">{offer.restaurant_name}</p>
                    <p className="text-sm text-stone-500 tabular-nums mt-0.5">
                      Order value {formatInr(offer.total)}
                    </p>
                  </div>
                  <OfferCountdown expiresAt={offer.expires_at} />
                </div>
                <button
                  type="button"
                  disabled={acceptOfferMutation.isPending}
                  onClick={() => acceptOfferMutation.mutate(offer.offer_id)}
                  className="tomato-btn-primary w-full"
                >
                  Accept Delivery
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold tracking-tight">Active Deliveries</h2>
          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[#F5F5F4] dark:bg-stone-800 tabular-nums">
            {activeDeliveries.length}
          </span>
        </div>

        {activeDeliveries.length === 0 ? (
          <EmptyState
            title="No active deliveries"
            description="Accepted orders appear here until you mark them picked up and delivered."
          />
        ) : (
          <div className="grid sm:grid-cols-2 gap-4">
            {activeDeliveries.map((del) => (
              <div key={del.id} className="tomato-card p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-base">{del.restaurant_name}</p>
                    <p className="text-xs text-stone-500 mt-0.5 tabular-nums">
                      Deliver to {del.customer_name} · {formatInr(del.total)}
                    </p>
                  </div>
                  <StatusBadge status={del.status} />
                </div>

                {del.status === "READY" ? (
                  <button
                    type="button"
                    disabled={statusMutation.isPending}
                    onClick={() => statusMutation.mutate({ orderId: del.id, status: "PICKED_UP" })}
                    className="tomato-btn-dark w-full"
                  >
                    <Navigation className="h-4 w-4" />
                    Mark Picked Up
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={statusMutation.isPending}
                    onClick={() => statusMutation.mutate({ orderId: del.id, status: "DELIVERED" })}
                    className="inline-flex items-center justify-center gap-2 min-h-[44px] w-full px-5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Mark Delivered
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
