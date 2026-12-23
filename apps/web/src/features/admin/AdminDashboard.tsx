import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, Bike, PackageCheck, Timer } from "lucide-react";
import { apiRequest } from "../../lib/api";
import type { OpsDelaysResponse, OpsOverview } from "../../lib/types";
import { EmptyState, ErrorRetry, LoadingSkeleton } from "../../components/States";
import { StatusBadge } from "../../components/StatusBadge";

export function AdminDashboard({ token }: { token: string }) {
  const overviewQuery = useQuery({
    queryKey: ["ops-overview"],
    queryFn: () => apiRequest<OpsOverview>("/api/ops/overview", { token }),
    refetchInterval: 4000,
  });

  const delaysQuery = useQuery({
    queryKey: ["ops-delays"],
    queryFn: () => apiRequest<OpsDelaysResponse>("/api/ops/delays", { token }),
    refetchInterval: 5000,
  });

  if (overviewQuery.isLoading) return <LoadingSkeleton rows={4} />;
  if (overviewQuery.isError) {
    return (
      <ErrorRetry
        message="Unable to load ops metrics."
        onRetry={() => void overviewQuery.refetch()}
      />
    );
  }

  const ov = overviewQuery.data!;
  const stats = [
    { label: "Online Riders", value: ov.online_riders, icon: Bike },
    { label: "Unassigned READY", value: ov.unassigned_ready_orders, icon: AlertTriangle },
    { label: "Delayed Orders", value: ov.delayed_orders, icon: Timer },
    { label: "Delivered", value: ov.orders_by_status.DELIVERED ?? 0, icon: PackageCheck },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold">Operations Dashboard</h1>
        <p className="text-sm text-stone-500">Live fleet, dispatch latency, and delay classification.</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((s) => {
          const Icon = s.icon;
          return (
            <div key={s.label} className="tomato-card p-5 space-y-2">
              <div className="flex items-center justify-between text-stone-500">
                <span className="text-xs font-semibold uppercase tracking-wide">{s.label}</span>
                <Icon className="h-4 w-4 text-tomato-600" />
              </div>
              <p className="text-3xl font-extrabold tabular-nums">{s.value}</p>
            </div>
          );
        })}
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <div className="tomato-card p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-tomato-600" />
            <h2 className="font-bold text-sm">Dispatch Latency</h2>
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm tabular-nums">
            <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-800/60">
              <p className="text-xs text-stone-500">Time to Offer (p50 / p95)</p>
              <p className="font-bold text-lg">
                {ov.metrics.time_to_offer_ms.p50} / {ov.metrics.time_to_offer_ms.p95} ms
              </p>
            </div>
            <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-800/60">
              <p className="text-xs text-stone-500">Time to Accept (p50 / p95)</p>
              <p className="font-bold text-lg">
                {ov.metrics.time_to_accept_ms.p50} / {ov.metrics.time_to_accept_ms.p95} ms
              </p>
            </div>
          </div>
          <p className="text-xs text-stone-500 tabular-nums">
            Offers: {ov.metrics.offers_created} created • {ov.metrics.offers_accepted} accepted •{" "}
            {ov.metrics.offers_expired} expired • Pings: {ov.metrics.location_pings}
          </p>
        </div>

        <div className="tomato-card p-5 space-y-3">
          <h2 className="font-bold text-sm">Orders by Status</h2>
          <div className="grid grid-cols-3 gap-2 text-center tabular-nums">
            {Object.entries(ov.orders_by_status).map(([status, count]) => (
              <div key={status} className="p-2.5 rounded-xl bg-stone-50 dark:bg-stone-800/60">
                <p className="text-[11px] text-stone-500">{status}</p>
                <p className="text-lg font-extrabold">{count}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">
          Delayed Orders ({delaysQuery.data?.total_delayed ?? 0})
        </h2>
        {!delaysQuery.data?.orders.length ? (
          <EmptyState
            title="All orders are on time"
            description="Deterministic delay rules classify kitchen, dispatch, pickup, and travel delays automatically."
          />
        ) : (
          <div className="tomato-card overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="border-b border-stone-200 dark:border-stone-800 text-xs uppercase text-stone-500">
                <tr>
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4">Elapsed</th>
                  <th className="py-3 px-4">Restaurant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {delaysQuery.data.orders.map((d) => (
                  <tr key={d.order_id}>
                    <td className="py-3 px-4 font-mono text-xs">{d.order_id.slice(0, 8)}</td>
                    <td className="py-3 px-4">
                      <StatusBadge status={d.status} />
                    </td>
                    <td className="py-3 px-4 font-semibold text-amber-700 dark:text-amber-300">
                      {d.reason}
                    </td>
                    <td className="py-3 px-4 tabular-nums">{d.elapsed_minutes} min</td>
                    <td className="py-3 px-4">{d.restaurant_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
