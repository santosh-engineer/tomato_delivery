import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiError } from "../../lib/api";
import { formatInr, formatRelativeTime } from "../../lib/format";
import type { Order, OrderStatus } from "../../lib/types";
import { EmptyState, ErrorRetry, LoadingSkeleton } from "../../components/States";

export function RestaurantBoard({ token }: { token: string }) {
  const qc = useQueryClient();

  const ordersQuery = useQuery({
    queryKey: ["restaurant-orders"],
    queryFn: () => apiRequest<{ orders: Order[] }>("/api/orders", { token }),
    refetchInterval: 3000,
  });

  const transitionMutation = useMutation({
    mutationFn: ({ orderId, status }: { orderId: string; status: OrderStatus }) =>
      apiRequest(`/api/orders/${orderId}/status`, {
        method: "POST",
        token,
        body: { status },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["restaurant-orders"] });
    },
  });

  if (ordersQuery.isLoading) return <LoadingSkeleton rows={4} />;
  if (ordersQuery.isError) {
    return (
      <ErrorRetry
        message="Unable to load incoming orders."
        onRetry={() => void ordersQuery.refetch()}
      />
    );
  }

  const orders = ordersQuery.data?.orders ?? [];
  const columns = [
    {
      key: "new",
      title: "New Orders",
      items: orders.filter((o) => o.status === "PLACED"),
      emptyText: "No new orders waiting.",
      countStyle: "bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-200",
    },
    {
      key: "preparing",
      title: "Preparing",
      items: orders.filter((o) => o.status === "ACCEPTED"),
      emptyText: "Kitchen queue is clear.",
      countStyle: "bg-white dark:bg-stone-800 text-stone-700 dark:text-stone-200",
    },
    {
      key: "ready",
      title: "Ready",
      items: orders.filter((o) => o.status === "READY"),
      emptyText: "No orders waiting for pickup.",
      countStyle: "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300",
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Kitchen Kanban Board</h1>
        <p className="text-sm text-stone-500 dark:text-stone-400 mt-0.5">
          Real-time kitchen throughput and automated rider dispatch · auto-refreshes every 3s.
        </p>
      </div>

      {transitionMutation.isError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400 font-medium bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-4 py-2.5">
          {transitionMutation.error instanceof ApiError
            ? transitionMutation.error.message
            : "Could not update order status."}
        </p>
      ) : null}

      <div className="grid md:grid-cols-3 gap-5 items-start">
        {columns.map((col) => (
          <section key={col.key} className="tomato-surface-recessed p-4 space-y-3">
            <div className="flex items-center justify-between px-1 pb-1">
              <h2 className="font-bold text-sm text-espresso dark:text-stone-100">{col.title}</h2>
              <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full border border-[#E7E5E4] dark:border-[#292524] tabular-nums ${col.countStyle}`}>
                {col.items.length}
              </span>
            </div>

            {col.items.length === 0 ? (
              <EmptyState title={col.title} description={col.emptyText} />
            ) : (
              col.items.map((ord) => (
                <div key={ord.id} className="tomato-card p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-sm font-mono">#{ord.id.slice(0, 8)}</p>
                      <p className="text-xs text-stone-500 mt-0.5">
                        {ord.customer_name ?? "Customer"} ·{" "}
                        <span className="tabular-nums font-semibold text-espresso dark:text-stone-200">
                          {formatInr(ord.total)}
                        </span>
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full tabular-nums ${
                        ord.status === "READY" && ord.rider_id
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : ord.status === "PLACED" && ord.paid_at
                            ? "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                            : "bg-[#F5F5F4] text-stone-600 dark:bg-stone-800 dark:text-stone-300"
                      }`}
                    >
                      {ord.status === "READY"
                        ? ord.rider_id
                          ? "Rider assigned"
                          : "Dispatching..."
                        : formatRelativeTime(ord.created_at)}
                    </span>
                  </div>

                  {ord.status === "PLACED" ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={transitionMutation.isPending || !ord.paid_at}
                        onClick={() =>
                          transitionMutation.mutate({ orderId: ord.id, status: "ACCEPTED" })
                        }
                        className="tomato-btn-primary flex-1"
                      >
                        {ord.paid_at ? "Accept & Prep" : "Awaiting Payment"}
                      </button>
                      <button
                        type="button"
                        disabled={transitionMutation.isPending}
                        onClick={() =>
                          transitionMutation.mutate({ orderId: ord.id, status: "CANCELLED" })
                        }
                        className="tomato-btn-secondary px-3"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : null}

                  {ord.status === "ACCEPTED" ? (
                    <button
                      type="button"
                      disabled={transitionMutation.isPending}
                      onClick={() =>
                        transitionMutation.mutate({ orderId: ord.id, status: "READY" })
                      }
                      className="tomato-btn-dark w-full"
                    >
                      Mark Ready
                    </button>
                  ) : null}

                  {ord.status === "READY" ? (
                    <div className="text-xs font-medium text-center text-stone-600 dark:text-stone-300 py-2.5 px-3 rounded-xl bg-[#FAFAF9] dark:bg-[#0C0A09] border border-[#E7E5E4] dark:border-[#292524]">
                      {ord.rider_id
                        ? `Assigned to ${ord.rider_name ?? "rider"} · Awaiting pickup`
                        : "Matching nearest free rider..."}
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
