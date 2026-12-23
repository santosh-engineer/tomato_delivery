import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, Bike, PackageCheck, Timer } from "lucide-react";
import { apiRequest } from "../../lib/api";
import type { OpsDelaysResponse, OpsOverview } from "../../lib/types";
import { EmptyState, ErrorRetry, LoadingSkeleton } from "../../components/States";
import { StatusBadge } from "../../components/StatusBadge";

const REASON_STYLE: Record<string, string> = {
  NO_RIDER_AVAILABLE: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-900",
  KITCHEN_DELAY: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900",
  PICKUP_DELAY: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900",
  PAYMENT_PENDING: "bg-stone-100 text-stone-700 border-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:border-stone-700",
  RESTAURANT_NOT_ACCEPTING: "bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-900",
  TRAVEL_DELAY: "bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-900",
};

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
    { label: "Online Riders", value: ov.online_riders, icon: Bike, tone: "text-emerald-600" },
    { label: "Unassigned READY", value: ov.unassigned_ready_orders, icon: AlertTriangle, tone: "text-amber-600" },
    { label: "Delayed Orders", value: ov.delayed_orders, icon: Timer, tone: "text-tomato-700" },
    { label: "Delivered Total", value: ov.orders_by_status.DELIVERED ?? 0, icon: PackageCheck, tone: "text-espresso dark:text-stone-200" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Operations Dashboard</h1>
        <p className="text-sm text-stone-500 dark:text-stone-400 mt-0.5">
          Live fleet telemetry, dispatch latency percentiles, and deterministic delay breakdown.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((s) => {
          const Icon = s.icon;
          return (
            <div key={s.label} className="tomato-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-stone-500 dark:text-stone-400">
                  {s.label}
                </span>
                <Icon className={`h-4 w-4 ${s.tone}`} />
              </div>
              <p className="text-3xl font-bold tabular-nums tracking-tight">{s.value}</p>
            </div>
          );
        })}
      </div>

      <div className="grid lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 tomato-card p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-tomato-700" />
              <h2 className="font-bold text-sm">Dispatch Latency</h2>
            </div>
            <span className="text-xs text-stone-500 tabular-nums">
              {ov.metrics.reconciler_reenqueued} reconciler re-enqueues
            </span>
          </div>
          <div className="grid sm:grid-cols-2 gap-3 tabular-nums">
            <div className="p-4 rounded-xl bg-[#FAFAF9] dark:bg-[#0C0A09] border border-[#E7E5E4] dark:border-[#292524]">
              <p className="text-xs font-medium text-stone-500">Time to Offer (p50 / p95)</p>
              <p className="text-2xl font-bold mt-1">
                {ov.metrics.time_to_offer_ms.p50}
                <span className="text-stone-400 font-normal mx-1.5">/</span>
                {ov.metrics.time_to_offer_ms.p95}
                <span className="text-xs font-medium text-stone-500 ml-1">ms</span>
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#FAFAF9] dark:bg-[#0C0A09] border border-[#E7E5E4] dark:border-[#292524]">
              <p className="text-xs font-medium text-stone-500">Time to Accept (p50 / p95)</p>
              <p className="text-2xl font-bold mt-1">
                {ov.metrics.time_to_accept_ms.p50}
                <span className="text-stone-400 font-normal mx-1.5">/</span>
                {ov.metrics.time_to_accept_ms.p95}
                <span className="text-xs font-medium text-stone-500 ml-1">ms</span>
              </p>
            </div>
          </div>
          <p className="text-xs text-stone-500 tabular-nums">
            Offers: {ov.metrics.offers_created} created · {ov.metrics.offers_accepted} accepted ·{" "}
            {ov.metrics.offers_expired} expired · {ov.metrics.location_pings} Redis GPS pings
          </p>
        </div>

        <div className="lg:col-span-5 tomato-card p-6 space-y-4">
          <h2 className="font-bold text-sm">Orders by Status</h2>
          <div className="grid grid-cols-3 gap-2.5 text-center tabular-nums">
            {Object.entries(ov.orders_by_status).map(([status, count]) => (
              <div
                key={status}
                className="p-3 rounded-xl bg-[#FAFAF9] dark:bg-[#0C0A09] border border-[#E7E5E4] dark:border-[#292524]"
              >
                <p className="text-[10px] font-semibold tracking-wide text-stone-500">{status}</p>
                <p className="text-xl font-bold mt-1">{count}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold tracking-tight">Delayed Orders</h2>
          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[#F5F5F4] dark:bg-stone-800 tabular-nums">
            {delaysQuery.data?.total_delayed ?? 0}
          </span>
        </div>

        {!delaysQuery.data?.orders.length ? (
          <EmptyState
            title="All orders are on time"
            description="Deterministic delay rules classify kitchen, dispatch, pickup, and travel delays automatically."
          />
        ) : (
          <div className="tomato-card overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="border-b border-[#E7E5E4] dark:border-[#292524] text-[11px] font-semibold uppercase tracking-wider text-stone-500 bg-[#FAFAF9] dark:bg-[#0C0A09]">
                <tr>
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4">Elapsed</th>
                  <th className="py-3 px-4">Restaurant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E5E4] dark:divide-[#292524]">
                {delaysQuery.data.orders.map((d) => (
                  <tr key={d.order_id} className="hover:bg-[#FAFAF9] dark:hover:bg-[#0C0A09]/60 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs text-stone-600 dark:text-stone-400">
                      #{d.order_id.slice(0, 8)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge status={d.status} />
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                          REASON_STYLE[d.reason] ??
                          "bg-stone-100 text-stone-700 border-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:border-stone-700"
                        }`}
                      >
                        {d.reason}
                      </span>
                    </td>
                    <td className="py-3 px-4 tabular-nums font-medium">{d.elapsed_minutes} min</td>
                    <td className="py-3 px-4 text-stone-700 dark:text-stone-200">{d.restaurant_name}</td>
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
