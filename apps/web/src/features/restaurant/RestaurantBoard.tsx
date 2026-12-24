import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChefHat,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Trash2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { apiRequest, ApiError } from "../../lib/api";
import { formatInr, formatRelativeTime } from "../../lib/format";
import type { MenuItem, Order, OrderStatus, Restaurant } from "../../lib/types";
import { EmptyState, ErrorRetry, LoadingSkeleton } from "../../components/States";

interface MenuFormState {
  id?: string;
  name: string;
  description: string;
  price: string;
  available: boolean;
}

export function RestaurantBoard({
  token,
  restaurantId,
}: {
  token: string;
  restaurantId: string;
}) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"orders" | "menu">("orders");
  const [menuForm, setMenuForm] = useState<MenuFormState | null>(null);
  const [menuError, setMenuError] = useState<string | null>(null);

  const ordersQuery = useQuery({
    queryKey: ["restaurant-orders"],
    queryFn: () => apiRequest<{ orders: Order[] }>("/api/orders", { token }),
    refetchInterval: 3000,
  });

  const menuQuery = useQuery({
    queryKey: ["restaurant-menu", restaurantId],
    queryFn: () =>
      apiRequest<{ restaurant: Restaurant; items: MenuItem[] }>(
        `/api/restaurants/${restaurantId}/menu?includeUnavailable=true`,
        { token }
      ),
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

  const saveMenuMutation = useMutation({
    mutationFn: (form: MenuFormState) => {
      const priceNum = Number(form.price);
      if (!Number.isFinite(priceNum) || priceNum <= 0) {
        throw new Error("Price must be greater than 0");
      }
      const body = {
        name: form.name.trim(),
        description: form.description.trim() || undefined,
        price: priceNum,
        available: form.available,
      };
      if (form.id) {
        return apiRequest<MenuItem>(`/api/restaurants/${restaurantId}/menu/${form.id}`, {
          method: "PATCH",
          token,
          body: {
            ...body,
            description: form.description.trim() || null,
          },
        });
      }
      return apiRequest<MenuItem>(`/api/restaurants/${restaurantId}/menu`, {
        method: "POST",
        token,
        body,
      });
    },
    onSuccess: () => {
      setMenuForm(null);
      setMenuError(null);
      void qc.invalidateQueries({ queryKey: ["restaurant-menu", restaurantId] });
      void qc.invalidateQueries({ queryKey: ["menu", restaurantId] });
    },
    onError: (err) => {
      setMenuError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not save menu item."
      );
    },
  });

  const toggleAvailabilityMutation = useMutation({
    mutationFn: ({ itemId, available }: { itemId: string; available: boolean }) =>
      apiRequest(`/api/restaurants/${restaurantId}/menu/${itemId}`, {
        method: "PATCH",
        token,
        body: { available },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["restaurant-menu", restaurantId] });
      void qc.invalidateQueries({ queryKey: ["menu", restaurantId] });
    },
  });

  const deleteItemMutation = useMutation({
    mutationFn: (itemId: string) =>
      apiRequest(`/api/restaurants/${restaurantId}/menu/${itemId}`, {
        method: "DELETE",
        token,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["restaurant-menu", restaurantId] });
      void qc.invalidateQueries({ queryKey: ["menu", restaurantId] });
    },
  });

  const orders = ordersQuery.data?.orders ?? [];
  const menuItems = menuQuery.data?.items ?? [];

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
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
            {tab === "orders" ? "Kitchen Kanban Board" : "Menu Management"}
          </h1>
          <p className="text-sm text-stone-500 dark:text-stone-400 mt-0.5">
            {tab === "orders"
              ? "Real-time kitchen throughput and automated rider dispatch · auto-refreshes every 3s."
              : "Add new dishes, update prices, or mark items sold out instantly."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex p-1 rounded-xl bg-[#F5F5F4] dark:bg-[#1C1917] border border-[#E7E5E4] dark:border-[#292524]">
            <button
              type="button"
              onClick={() => setTab("orders")}
              className={`inline-flex items-center gap-2 min-h-[40px] px-4 rounded-lg text-sm font-semibold transition-colors ${
                tab === "orders"
                  ? "bg-white dark:bg-[#0C0A09] text-espresso dark:text-white shadow-sm"
                  : "text-stone-500 dark:text-stone-400"
              }`}
            >
              <ChefHat className="h-4 w-4" />
              Orders
            </button>
            <button
              type="button"
              onClick={() => setTab("menu")}
              className={`inline-flex items-center gap-2 min-h-[40px] px-4 rounded-lg text-sm font-semibold transition-colors ${
                tab === "menu"
                  ? "bg-white dark:bg-[#0C0A09] text-espresso dark:text-white shadow-sm"
                  : "text-stone-500 dark:text-stone-400"
              }`}
            >
              <UtensilsCrossed className="h-4 w-4" />
              Menu
              <span className="text-xs px-1.5 py-0.5 rounded-full bg-stone-200/80 dark:bg-stone-800 tabular-nums">
                {menuItems.length}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setTab("menu");
              setMenuError(null);
              setMenuForm({ name: "", description: "", price: "", available: true });
            }}
            className="tomato-btn-primary min-h-[44px]"
          >
            <Plus className="h-4 w-4" />
            Add Item
          </button>
        </div>
      </div>

      {tab === "orders" ? (
        ordersQuery.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : ordersQuery.isError ? (
          <ErrorRetry
            message="Unable to load incoming orders."
            onRetry={() => void ordersQuery.refetch()}
          />
        ) : (
          <>
            {transitionMutation.isError ? (
              <p
                role="alert"
                className="text-sm text-red-700 dark:text-red-400 font-medium bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-4 py-2.5"
              >
                {transitionMutation.error instanceof ApiError
                  ? transitionMutation.error.message
                  : "Could not update order status."}
              </p>
            ) : null}

            <div className="grid md:grid-cols-3 gap-5 items-start">
              {columns.map((col) => (
                <section key={col.key} className="tomato-surface-recessed p-4 space-y-3">
                  <div className="flex items-center justify-between px-1 pb-1">
                    <h2 className="font-bold text-sm text-espresso dark:text-stone-100">
                      {col.title}
                    </h2>
                    <span
                      className={`text-xs font-bold px-2.5 py-0.5 rounded-full border border-[#E7E5E4] dark:border-[#292524] tabular-nums ${col.countStyle}`}
                    >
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
          </>
        )
      ) : menuQuery.isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : menuQuery.isError ? (
        <ErrorRetry
          message="Could not load menu items."
          onRetry={() => void menuQuery.refetch()}
        />
      ) : menuItems.length === 0 ? (
        <EmptyState
          title="No menu items yet"
          description="Add your first dish so customers can browse and place orders immediately."
          action={
            <button
              type="button"
              onClick={() => {
                setMenuError(null);
                setMenuForm({ name: "", description: "", price: "", available: true });
              }}
              className="tomato-btn-primary"
            >
              <Plus className="h-4 w-4" />
              Add First Dish
            </button>
          }
        />
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {menuItems.map((item) => {
            const isAvailable = item.available !== false;
            return (
              <div
                key={item.id}
                className={`tomato-card p-5 flex flex-col justify-between gap-4 ${
                  !isAvailable ? "opacity-70" : ""
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-bold text-base leading-snug">{item.name}</h3>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 border ${
                        isAvailable
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900"
                          : "bg-stone-100 text-stone-600 border-stone-200 dark:bg-stone-800 dark:text-stone-400 dark:border-stone-700"
                      }`}
                    >
                      {isAvailable ? "Available" : "Sold Out"}
                    </span>
                  </div>
                  {item.description ? (
                    <p className="text-xs text-stone-500 dark:text-stone-400 leading-relaxed">
                      {item.description}
                    </p>
                  ) : null}
                  <p className="text-lg font-bold tabular-nums">{formatInr(item.price)}</p>
                </div>

                <div className="pt-3 border-t border-[#E7E5E4] dark:border-[#292524] flex items-center gap-2">
                  <button
                    type="button"
                    disabled={toggleAvailabilityMutation.isPending}
                    onClick={() =>
                      toggleAvailabilityMutation.mutate({
                        itemId: item.id,
                        available: !isAvailable,
                      })
                    }
                    className="tomato-btn-secondary flex-1 min-h-[38px] text-xs px-2.5"
                  >
                    {isAvailable ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    {isAvailable ? "Mark Out" : "Enable"}
                  </button>
                  <button
                    type="button"
                    aria-label={`Edit ${item.name}`}
                    onClick={() => {
                      setMenuError(null);
                      setMenuForm({
                        id: item.id,
                        name: item.name,
                        description: item.description ?? "",
                        price: String(item.price),
                        available: isAvailable,
                      });
                    }}
                    className="tomato-btn-secondary min-h-[38px] px-3"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${item.name}`}
                    disabled={deleteItemMutation.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete "${item.name}" from your menu?`)) {
                        deleteItemMutation.mutate(item.id);
                      }
                    }}
                    className="tomato-btn-secondary min-h-[38px] px-3 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Menu Item Modal */}
      {menuForm ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="menu-modal-title"
        >
          <div className="tomato-card w-full max-w-md p-6 space-y-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 id="menu-modal-title" className="text-lg font-bold tracking-tight">
                  {menuForm.id ? "Edit Menu Item" : "Add New Menu Item"}
                </h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  Changes appear immediately to customers browsing your kitchen.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close dialog"
                onClick={() => setMenuForm(null)}
                className="h-9 w-9 rounded-xl flex items-center justify-center hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setMenuError(null);
                saveMenuMutation.mutate(menuForm);
              }}
              className="space-y-4"
            >
              <div>
                <label htmlFor="item-name" className="block text-xs font-semibold mb-1.5">
                  Dish Name
                </label>
                <input
                  id="item-name"
                  type="text"
                  required
                  maxLength={120}
                  value={menuForm.name}
                  onChange={(e) => setMenuForm({ ...menuForm, name: e.target.value })}
                  placeholder="Hyderabadi Chicken Biryani"
                  className="tomato-input"
                />
              </div>

              <div>
                <label htmlFor="item-desc" className="block text-xs font-semibold mb-1.5">
                  Description (optional)
                </label>
                <textarea
                  id="item-desc"
                  rows={2}
                  maxLength={400}
                  value={menuForm.description}
                  onChange={(e) => setMenuForm({ ...menuForm, description: e.target.value })}
                  placeholder="Slow-cooked saffron basmati rice with tender chicken"
                  className="tomato-input py-2.5 resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 items-end">
                <div>
                  <label htmlFor="item-price" className="block text-xs font-semibold mb-1.5">
                    Price (INR ₹)
                  </label>
                  <input
                    id="item-price"
                    type="number"
                    step="0.01"
                    min="1"
                    max="100000"
                    required
                    value={menuForm.price}
                    onChange={(e) => setMenuForm({ ...menuForm, price: e.target.value })}
                    placeholder="280"
                    className="tomato-input tabular-nums"
                  />
                </div>
                <label className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl border border-[#E7E5E4] dark:border-[#292524] text-sm font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={menuForm.available}
                    onChange={(e) => setMenuForm({ ...menuForm, available: e.target.checked })}
                    className="h-4 w-4 accent-tomato-700"
                  />
                  Available
                </label>
              </div>

              {menuError ? (
                <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-3 py-2">
                  {menuError}
                </p>
              ) : null}

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setMenuForm(null)}
                  className="tomato-btn-secondary flex-1"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saveMenuMutation.isPending}
                  className="tomato-btn-primary flex-1"
                >
                  {saveMenuMutation.isPending
                    ? "Saving..."
                    : menuForm.id
                      ? "Save Changes"
                      : "Add to Menu"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
