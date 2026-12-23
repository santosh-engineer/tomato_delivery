import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, Navigation, Power } from "lucide-react";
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
    }, 500);
    return () => clearInterval(timer);
  }, [expiresAt]);

  return (
    <span
      className={`text-sm font-extrabold tabular-nums px-2.5 py-1 rounded-full ${
        secondsLeft <= 10
          ? "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300"
          : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
      }`}
    >
      {secondsLeft}s
    </span>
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

  // Send periodic GPS ping every 5s while online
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
      <div className="tomato-card p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`h-12 w-12 rounded-2xl flex items-center justify-center ${
              online
                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                : "bg-stone-200 text-stone-500 dark:bg-stone-800"
            }`}
          >
            <Bike className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold">{online ? "You're Online" : "You're Offline"}</h1>
            <p className="text-xs text-stone-500 tabular-nums">
              Capacity: {activeDeliveries.length}/{activeQuery.data?.capacity ?? 2}
              {lastPingAt ? ` • Last ping ${lastPingAt}` : ""}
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
        <p role="alert" className="text-sm text-red-600 dark:text-red-400 font-medium">
          {actionError}
        </p>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-lg font-bold">Incoming Offers ({offers.length})</h2>
        {offers.length === 0 ? (
          <EmptyState
            title="No pending offers"
            description="Stay online and ready — new offers appear automatically with a 30-second countdown."
          />
        ) : (
          <div className="grid sm:grid-cols-2 gap-4">
            {offers.map((offer) => (
              <div key={offer.offer_id} className="tomato-card p-5 border-tomato-300 dark:border-tomato-800 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold">{offer.restaurant_name}</p>
                    <p className="text-sm text-stone-500 tabular-nums">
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
        <h2 className="text-lg font-bold">Active Deliveries ({activeDeliveries.length})</h2>
        {activeDeliveries.length === 0 ? (
          <EmptyState
            title="No active deliveries"
            description="Accepted orders appear here until you mark them picked up and delivered."
          />
        ) : (
          <div className="grid sm:grid-cols-2 gap-4">
            {activeDeliveries.map((del) => (
              <div key={del.id} className="tomato-card p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold">{del.restaurant_name}</p>
                    <p className="text-xs text-stone-500">
                      Deliver to {del.customer_name} • {formatInr(del.total)}
                    </p>
                  </div>
                  <StatusBadge status={del.status} />
                </div>

                {del.status === "READY" ? (
                  <button
                    type="button"
                    disabled={statusMutation.isPending}
                    onClick={() => statusMutation.mutate({ orderId: del.id, status: "PICKED_UP" })}
                    className="tomato-btn-primary w-full"
                  >
                    <Navigation className="h-4 w-4" />
                    Mark Picked Up
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={statusMutation.isPending}
                    onClick={() => statusMutation.mutate({ orderId: del.id, status: "DELIVERED" })}
                    className="tomato-btn-primary w-full bg-emerald-600 hover:bg-emerald-700"
                  >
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
