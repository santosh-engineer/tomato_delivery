import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bike,
  CheckCircle2,
  LocateFixed,
  MapPin,
  Navigation,
  Power,
  XCircle,
} from "lucide-react";
import { apiRequest, ApiError } from "../../lib/api";
import { formatDistance, formatInr, formatRelativeTime } from "../../lib/format";
import type { GeoPoint, Order, OrderStatus, RiderActiveState, RiderOffer } from "../../lib/types";
import { LiveMap } from "../../components/LiveMap";
import { EmptyState, ErrorRetry, LoadingSkeleton } from "../../components/States";
import { StatusBadge } from "../../components/StatusBadge";

function approxDistanceM(a: GeoPoint | null | undefined, b: GeoPoint | null | undefined): number | null {
  if (!a || !b) return null;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h))));
}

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
  const [currentLoc, setCurrentLoc] = useState<GeoPoint | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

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

  const historyQuery = useQuery({
    queryKey: ["rider-history", riderId],
    queryFn: () => apiRequest<{ orders: Order[] }>("/api/orders", { token }),
    refetchInterval: 5000,
  });

  const online = activeQuery.data?.online ?? false;
  const riderPoint = currentLoc ?? activeQuery.data?.location ?? { lat: 17.3885, lng: 78.4842 };

  useEffect(() => {
    if (!online) return;
    let lat = riderPoint.lat;
    let lng = riderPoint.lng;

    const sendPing = () => {
      lat += (Math.random() - 0.5) * 0.00025;
      lng += (Math.random() - 0.5) * 0.00025;
      void apiRequest(`/api/riders/${riderId}/location`, {
        method: "POST",
        token,
        body: { lat, lng },
      }).then(() => {
        setCurrentLoc({ lat, lng });
        setLastPingAt(new Date().toLocaleTimeString());
      });
    };

    const timer = setInterval(sendPing, 5000);
    return () => clearInterval(timer);
    // Keep stable polling interval once online toggles
  }, [online, riderId, token]);

  const toggleOnlineMutation = useMutation({
    mutationFn: (nextOnline: boolean) =>
      apiRequest(`/api/riders/${riderId}/status`, {
        method: "POST",
        token,
        body: { online: nextOnline, lat: riderPoint.lat, lng: riderPoint.lng },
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

  const declineOfferMutation = useMutation({
    mutationFn: (offerId: string) =>
      apiRequest(`/api/riders/${riderId}/offers/${offerId}/decline`, {
        method: "POST",
        token,
      }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ["rider-offers", riderId] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiError ? err.message : "Could not decline offer.");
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
      void qc.invalidateQueries({ queryKey: ["rider-history", riderId] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiError ? err.message : "Could not update delivery.");
    },
  });

  const handleMoveToward = async (target: GeoPoint) => {
    const nextLat = riderPoint.lat + (target.lat - riderPoint.lat) * 0.45;
    const nextLng = riderPoint.lng + (target.lng - riderPoint.lng) * 0.45;
    try {
      await apiRequest(`/api/riders/${riderId}/location`, {
        method: "POST",
        token,
        body: { lat: nextLat, lng: nextLng },
      });
      setCurrentLoc({ lat: nextLat, lng: nextLng });
      setLastPingAt(new Date().toLocaleTimeString());
    } catch {
      setActionError("Could not send GPS step update.");
    }
  };

  const handleSyncBrowserGps = () => {
    if (!navigator.geolocation) {
      setActionError("Geolocation is not supported in this browser.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        void apiRequest(`/api/riders/${riderId}/location`, {
          method: "POST",
          token,
          body: next,
        })
          .then(() => {
            setCurrentLoc(next);
            setLastPingAt(new Date().toLocaleTimeString());
            setActionError(null);
          })
          .finally(() => setLocating(false));
      },
      () => {
        setActionError("Could not read GPS location from browser.");
        setLocating(false);
      },
      { timeout: 8000 }
    );
  };

  const completedDeliveries = useMemo(
    () => (historyQuery.data?.orders ?? []).filter((o) => o.status === "DELIVERED"),
    [historyQuery.data?.orders]
  );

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
  const focusDelivery = activeDeliveries[0] ?? null;
  const focusOffer = offers[0] ?? null;
  const mapDropoff = focusDelivery?.dropoff ?? focusOffer?.dropoff ?? riderPoint;
  const mapRestaurant = focusDelivery?.restaurant_location ?? focusOffer?.restaurant_location ?? null;
  const estimatedEarnings = completedDeliveries.length * 45;

  return (
    <div className="space-y-6">
      {/* Rider Status Bar */}
      <div className="tomato-card p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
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
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight">
                {online ? "Online · Ready for Offers" : "Offline"}
              </h1>
              <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[#F5F5F4] dark:bg-stone-800 border border-[#E7E5E4] dark:border-[#292524] tabular-nums">
                Capacity {activeDeliveries.length}/{activeQuery.data?.capacity ?? 2}
              </span>
            </div>
            <p className="text-xs text-stone-500 mt-1 tabular-nums">
              {online
                ? `GPS ping every 5s · ${riderPoint.lat.toFixed(4)}, ${riderPoint.lng.toFixed(4)}${lastPingAt ? ` · ${lastPingAt}` : ""}`
                : "Go online to receive nearby delivery offers."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={locating}
            onClick={handleSyncBrowserGps}
            className="tomato-btn-secondary text-xs min-h-[42px]"
          >
            <LocateFixed className="h-4 w-4" />
            {locating ? "Syncing..." : "Use My GPS"}
          </button>
          <button
            type="button"
            disabled={toggleOnlineMutation.isPending}
            onClick={() => toggleOnlineMutation.mutate(!online)}
            className={online ? "tomato-btn-secondary min-h-[42px]" : "tomato-btn-primary min-h-[42px]"}
          >
            <Power className="h-4 w-4" />
            {online ? "Go Offline" : "Go Online"}
          </button>
        </div>
      </div>

      {/* Stats Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="tomato-card p-4">
          <p className="text-xs font-medium text-stone-500">Incoming Offers</p>
          <p className="text-2xl font-bold tabular-nums mt-1">{offers.length}</p>
        </div>
        <div className="tomato-card p-4">
          <p className="text-xs font-medium text-stone-500">Active Deliveries</p>
          <p className="text-2xl font-bold tabular-nums mt-1">
            {activeDeliveries.length}/{activeQuery.data?.capacity ?? 2}
          </p>
        </div>
        <div className="tomato-card p-4">
          <p className="text-xs font-medium text-stone-500">Completed Trips</p>
          <p className="text-2xl font-bold tabular-nums mt-1">{completedDeliveries.length}</p>
        </div>
        <div className="tomato-card p-4">
          <p className="text-xs font-medium text-stone-500">Est. Earnings</p>
          <p className="text-2xl font-bold tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">
            {formatInr(estimatedEarnings)}
          </p>
        </div>
      </div>

      {actionError ? (
        <p
          role="alert"
          className="text-sm text-red-700 dark:text-red-400 font-medium bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-4 py-2.5"
        >
          {actionError}
        </p>
      ) : null}

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-6">
          {/* Incoming Offers */}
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
              <div className="space-y-3">
                {offers.map((offer) => {
                  const pickupM = approxDistanceM(riderPoint, offer.restaurant_location);
                  const dropM = approxDistanceM(offer.restaurant_location, offer.dropoff);
                  return (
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
                          <p className="text-xs text-stone-500 tabular-nums mt-1 flex flex-wrap items-center gap-2">
                            <span>Value {formatInr(offer.total)}</span>
                            {pickupM !== null ? <span>· Pickup {formatDistance(pickupM)}</span> : null}
                            {dropM !== null ? <span>· Trip {formatDistance(dropM)}</span> : null}
                          </p>
                        </div>
                        <OfferCountdown expiresAt={offer.expires_at} />
                      </div>
                      <div className="flex gap-2.5">
                        <button
                          type="button"
                          disabled={acceptOfferMutation.isPending || declineOfferMutation.isPending}
                          onClick={() => acceptOfferMutation.mutate(offer.offer_id)}
                          className="tomato-btn-primary flex-1"
                        >
                          Accept Delivery
                        </button>
                        <button
                          type="button"
                          disabled={declineOfferMutation.isPending || acceptOfferMutation.isPending}
                          onClick={() => declineOfferMutation.mutate(offer.offer_id)}
                          className="tomato-btn-secondary px-4"
                        >
                          <XCircle className="h-4 w-4" />
                          Decline
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Active Deliveries */}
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
              <div className="space-y-3">
                {activeDeliveries.map((del) => {
                  const target =
                    del.status === "READY"
                      ? del.restaurant_location ?? del.dropoff
                      : del.dropoff;
                  const distM = approxDistanceM(riderPoint, target);
                  return (
                    <div key={del.id} className="tomato-card p-5 space-y-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-base">{del.restaurant_name}</p>
                          <p className="text-xs text-stone-500 mt-0.5 tabular-nums flex flex-wrap items-center gap-1.5">
                            <MapPin className="h-3.5 w-3.5 text-tomato-700" />
                            <span>
                              {del.status === "READY" ? "Pickup at kitchen" : `Deliver to ${del.customer_name}`}
                            </span>
                            {distM !== null ? <span>· {formatDistance(distM)} away</span> : null}
                          </p>
                        </div>
                        <StatusBadge status={del.status} />
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleMoveToward(target)}
                          className="tomato-btn-secondary text-xs flex-1"
                        >
                          <Navigation className="h-3.5 w-3.5" />
                          Step Move (GPS)
                        </button>

                        {del.status === "READY" ? (
                          <button
                            type="button"
                            disabled={statusMutation.isPending}
                            onClick={() =>
                              statusMutation.mutate({ orderId: del.id, status: "PICKED_UP" })
                            }
                            className="tomato-btn-dark flex-1"
                          >
                            Mark Picked Up
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={statusMutation.isPending}
                            onClick={() =>
                              statusMutation.mutate({ orderId: del.id, status: "DELIVERED" })
                            }
                            className="inline-flex items-center justify-center gap-2 min-h-[44px] flex-1 px-5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            Mark Delivered
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Live Map + Recent Completed */}
        <div className="lg:col-span-5 space-y-6">
          <div className="tomato-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">Live Route Map</h2>
              <span className="text-[11px] text-stone-500 tabular-nums">
                {focusDelivery ? "Active delivery" : focusOffer ? "Offer preview" : "Current position"}
              </span>
            </div>
            <LiveMap
              restaurant={mapRestaurant}
              dropoff={mapDropoff}
              rider={riderPoint}
              heightClass="h-[300px]"
            />
          </div>

          <div className="tomato-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">Recent Completed Trips</h2>
              <span className="text-xs font-semibold tabular-nums text-stone-500">
                {completedDeliveries.length}
              </span>
            </div>
            {completedDeliveries.length === 0 ? (
              <p className="text-xs text-stone-500 py-3">
                Completed deliveries and estimated trip payouts will appear here.
              </p>
            ) : (
              <ul className="divide-y divide-[#E7E5E4] dark:divide-[#292524] text-sm">
                {completedDeliveries.slice(0, 5).map((ord) => (
                  <li key={ord.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-xs truncate">
                        {ord.restaurant_name ?? "Kitchen"}
                      </p>
                      <p className="text-[11px] text-stone-500">
                        {formatRelativeTime(ord.delivered_at ?? ord.updated_at)}
                      </p>
                    </div>
                    <span className="text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      +{formatInr(45)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
