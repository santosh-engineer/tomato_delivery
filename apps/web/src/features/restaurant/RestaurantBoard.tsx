import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChefHat, CheckCircle2, Flame } from "lucide-react";
import { apiRequest, ApiError } from "../../lib/api";
import { formatInr, formatRelativeTime } from "../../lib/format";
import type { Order, OrderStatus } from "../../lib/types";
import { EmptyState, ErrorRetry, LoadingSkeleton } from "../../components/States";
import { StatusBadge } from "../../components/StatusBadge";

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
  const newPaid = orders.filter((o) => o.status === "PLACED");
  const preparing = orders.filter((o) => o.status === "ACCEPTED");
  const ready = orders.filter((o) => o.status === "READY");

  const columns = [
    {
      title: "New Orders",
      icon: Flame,
      items: newPaid,
      emptyText: "No new orders waiting.",
    },
    {
      title: "Preparing",
      icon: ChefHat,
      items: preparing,
      emptyText: "Kitchen queue is clear.",
    },
    {
      title: "Ready for Pickup",
      icon: CheckCircle2,
      items: ready,
      emptyText: "No orders waiting for pickup.",
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-extrabold">Kitchen Order Board</h1>
          <p className="text-sm text-stone-500">Auto-refreshes every 3 seconds.</p>
        </div>
      </div>

      {transitionMutation.isError ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400 font-medium">
          {transitionMutation.error instanceof ApiError
            ? transitionMutation.error.message
            : "Could not update order status."}
        </p>
      ) : null}

      <div className="grid md:grid-cols-3 gap-5">
        {columns.map((col) => {
          const Icon = col.icon;
          return (
            <section key={col.title} className="space-y-3">
              <div className="flex items-center gap-2 px-1">
                <Icon className="h-4 w-4 text-tomato-600" />
                <h2 className="font-bold text-sm">{col.title}</h2>
                <span className="ml-auto text-xs font-semibold px-2 py-0.5 rounded-full bg-stone-200 dark:bg-stone-800 tabular-nums">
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
                        <p className="font-bold text-sm">{ord.customer_name ?? "Customer"}</p>
                        <p className="text-xs text-stone-500 tabular-nums">
                          {formatInr(ord.total)} • {formatRelativeTime(ord.created_at)}
                        </p>
                      </div>
                      <StatusBadge status={ord.status} />
                    </div>

                    <p className="text-xs font-medium text-stone-500">
                      {ord.paid_at ? "Payment verified" : "Awaiting payment"}
                      {ord.rider_name ? ` • Rider: ${ord.rider_name}` : ""}
                    </p>

                    {ord.status === "PLACED" ? (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={transitionMutation.isPending || !ord.paid_at}
                          onClick={() =>
                            transitionMutation.mutate({ orderId: ord.id, status: "ACCEPTED" })
                          }
                          className="tomato-btn-primary flex-1 text-sm"
                        >
                          {ord.paid_at ? "Accept" : "Awaiting Paid"}
                        </button>
                        <button
                          type="button"
                          disabled={transitionMutation.isPending}
                          onClick={() =>
                            transitionMutation.mutate({ orderId: ord.id, status: "CANCELLED" })
                          }
                          className="tomato-btn-secondary text-sm"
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
                        className="tomato-btn-primary w-full text-sm"
                      >
                        Mark Ready & Dispatch
                      </button>
                    ) : null}

                    {ord.status === "READY" ? (
                      <div className="text-xs text-stone-500 bg-stone-50 dark:bg-stone-800/60 px-3 py-2 rounded-lg">
                        {ord.rider_id
                          ? `Assigned to ${ord.rider_name ?? "rider"} — awaiting pickup.`
                          : "Dispatching nearest available rider..."}
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
