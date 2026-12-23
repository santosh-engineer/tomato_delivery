import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Clock,
  Coffee,
  Flame,
  Lock,
  Minus,
  Pizza,
  Plus,
  ShoppingBag,
  Sparkles,
  UtensilsCrossed,
} from "lucide-react";
import { apiRequest, ApiError } from "../../lib/api";
import { formatInr, formatRelativeTime } from "../../lib/format";
import type { MenuItem, Order, Restaurant } from "../../lib/types";
import { EmptyState, ErrorRetry, LoadingSkeleton } from "../../components/States";
import { StatusBadge } from "../../components/StatusBadge";
import { OrderTrackingView } from "./OrderTrackingView";

interface CartItem {
  item: MenuItem;
  qty: number;
}

const DISH_STYLES = [
  { tile: "bg-tomato-50 text-tomato-700 dark:bg-tomato-950/60 dark:text-tomato-400", tag: "Bestseller", icon: Flame },
  { tile: "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300", tag: "Chef's Pick", icon: Sparkles },
  { tile: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300", tag: "Fresh", icon: Coffee },
  { tile: "bg-stone-100 text-espresso dark:bg-stone-800 dark:text-stone-200", tag: "Signature", icon: Pizza },
];

export function CustomerPortal({ token }: { token: string }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"browse" | "orders">("browse");
  const [selectedRestaurantId, setSelectedRestaurantId] = useState<string | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [trackingOrder, setTrackingOrder] = useState<Order | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  const restaurantsQuery = useQuery({
    queryKey: ["restaurants"],
    queryFn: () => apiRequest<{ restaurants: Restaurant[] }>("/api/restaurants"),
  });

  const activeRestaurantId =
    selectedRestaurantId ?? restaurantsQuery.data?.restaurants[0]?.id ?? null;

  const menuQuery = useQuery({
    queryKey: ["menu", activeRestaurantId],
    queryFn: () =>
      apiRequest<{ restaurant: Restaurant; items: MenuItem[] }>(
        `/api/restaurants/${activeRestaurantId}/menu`
      ),
    enabled: Boolean(activeRestaurantId),
  });

  const ordersQuery = useQuery({
    queryKey: ["orders"],
    queryFn: () => apiRequest<{ orders: Order[] }>("/api/orders", { token }),
    refetchInterval: 5000,
  });

  const cartCount = useMemo(() => cart.reduce((sum, entry) => sum + entry.qty, 0), [cart]);
  const cartTotal = useMemo(
    () => cart.reduce((sum, entry) => sum + entry.item.price * entry.qty, 0),
    [cart]
  );

  const updateCart = (item: MenuItem, delta: number) => {
    idempotencyKeyRef.current = null;
    setCheckoutError(null);
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.item.id === item.id);
      if (idx === -1 && delta > 0) return [...prev, { item, qty: delta }];
      if (idx === -1) return prev;
      const next = [...prev];
      const existing = next[idx]!;
      const newQty = existing.qty + delta;
      if (newQty <= 0) next.splice(idx, 1);
      else next[idx] = { ...existing, qty: newQty };
      return next;
    });
  };

  const checkoutMutation = useMutation({
    mutationFn: async () => {
      if (!activeRestaurantId || cart.length === 0) throw new Error("Cart is empty");
      if (!idempotencyKeyRef.current) {
        idempotencyKeyRef.current = crypto.randomUUID();
      }
      const order = await apiRequest<Order>("/api/orders", {
        method: "POST",
        token,
        headers: { "Idempotency-Key": idempotencyKeyRef.current },
        body: {
          restaurant_id: activeRestaurantId,
          items: cart.map((c) => ({
            menuItemId: c.item.id,
            name: c.item.name,
            qty: c.qty,
          })),
        },
      });
      await apiRequest(`/api/payments/mock/${order.id}/pay`, { method: "POST", token });
      return apiRequest<Order>(`/api/orders/${order.id}`, { token });
    },
    onSuccess: (order) => {
      idempotencyKeyRef.current = null;
      setCart([]);
      setCheckoutError(null);
      void qc.invalidateQueries({ queryKey: ["orders"] });
      setTrackingOrder(order);
    },
    onError: (err) => {
      setCheckoutError(err instanceof ApiError ? err.message : "Checkout failed. Safe to retry.");
    },
  });

  if (trackingOrder) {
    return (
      <OrderTrackingView
        token={token}
        initialOrder={trackingOrder}
        onBack={() => {
          setTrackingOrder(null);
          void qc.invalidateQueries({ queryKey: ["orders"] });
        }}
        onOrderUpdated={() => {
          void qc.invalidateQueries({ queryKey: ["orders"] });
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-espresso dark:text-white">
            {tab === "browse" ? "Nearby Kitchens" : "Order History"}
          </h1>
          <p className="text-sm text-stone-500 dark:text-stone-400 mt-0.5">
            {tab === "browse"
              ? "Order from live kitchens with idempotent checkout and real-time GPS tracking."
              : "Select any order to open live SSE tracking and dispatch support."}
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-[#F5F5F4] dark:bg-[#1C1917] border border-[#E7E5E4] dark:border-[#292524]">
          <button
            type="button"
            onClick={() => setTab("browse")}
            className={`inline-flex items-center gap-2 min-h-[40px] px-4 rounded-lg text-sm font-semibold transition-colors ${
              tab === "browse"
                ? "bg-white dark:bg-[#0C0A09] text-espresso dark:text-white shadow-sm"
                : "text-stone-500 dark:text-stone-400"
            }`}
          >
            <UtensilsCrossed className="h-4 w-4" />
            Browse
          </button>
          <button
            type="button"
            onClick={() => setTab("orders")}
            className={`inline-flex items-center gap-2 min-h-[40px] px-4 rounded-lg text-sm font-semibold transition-colors ${
              tab === "orders"
                ? "bg-white dark:bg-[#0C0A09] text-espresso dark:text-white shadow-sm"
                : "text-stone-500 dark:text-stone-400"
            }`}
          >
            <Clock className="h-4 w-4" />
            My Orders
            <span className="text-xs px-1.5 py-0.5 rounded-full bg-stone-200/80 dark:bg-stone-800 tabular-nums">
              {ordersQuery.data?.orders.length ?? 0}
            </span>
          </button>
        </div>
      </div>

      {tab === "browse" ? (
        <div className="space-y-6">
          {restaurantsQuery.isLoading ? (
            <LoadingSkeleton rows={3} />
          ) : restaurantsQuery.isError ? (
            <ErrorRetry
              message="Could not load restaurants."
              onRetry={() => void restaurantsQuery.refetch()}
            />
          ) : !restaurantsQuery.data?.restaurants.length ? (
            <EmptyState
              title="No restaurants available"
              description="Seeded kitchens will appear here once initialized."
            />
          ) : (
            <>
              {/* Horizontal Restaurant Selector Pills */}
              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {restaurantsQuery.data.restaurants.map((rest) => {
                  const selected = rest.id === activeRestaurantId;
                  return (
                    <button
                      key={rest.id}
                      type="button"
                      onClick={() => {
                        if (rest.id !== activeRestaurantId) {
                          setSelectedRestaurantId(rest.id);
                          setCart([]);
                          idempotencyKeyRef.current = null;
                        }
                      }}
                      className={`shrink-0 inline-flex items-center gap-2.5 min-h-[44px] px-4 rounded-full border text-sm transition-colors ${
                        selected
                          ? "bg-espresso text-white border-espresso dark:bg-white dark:text-espresso dark:border-white"
                          : "bg-white dark:bg-[#1C1917] text-espresso dark:text-stone-100 border-[#E7E5E4] dark:border-[#292524] hover:border-stone-400 dark:hover:border-stone-600"
                      }`}
                    >
                      <span className="font-semibold">{rest.name}</span>
                      <span
                        className={`text-xs tabular-nums ${
                          selected
                            ? "text-stone-300 dark:text-stone-600"
                            : "text-stone-500 dark:text-stone-400"
                        }`}
                      >
                        {rest.cuisine} · {rest.prep_minutes} min
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="grid lg:grid-cols-12 gap-6 items-start">
                {/* Signature Menu Grid */}
                <div className="lg:col-span-8 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-bold tracking-tight">
                      {menuQuery.data?.restaurant.name ?? "Menu"} — Signature Menu
                    </h2>
                    <span className="text-xs text-stone-500 dark:text-stone-400">
                      Freshly prepared to order
                    </span>
                  </div>

                  {menuQuery.isLoading ? (
                    <LoadingSkeleton rows={4} />
                  ) : (
                    <div className="grid sm:grid-cols-2 gap-4">
                      {menuQuery.data?.items.map((item, idx) => {
                        const qty = cart.find((c) => c.item.id === item.id)?.qty ?? 0;
                        const style = DISH_STYLES[idx % DISH_STYLES.length]!;
                        const Icon = style.icon;
                        return (
                          <div
                            key={item.id}
                            className="tomato-card p-5 flex flex-col justify-between gap-4 hover:border-stone-300 dark:hover:border-stone-700 transition-colors"
                          >
                            <div className="flex gap-3.5 items-start">
                              <span className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 ${style.tile}`}>
                                <Icon className="h-5 w-5" />
                              </span>
                              <div className="min-w-0">
                                <span className="inline-block text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#F5F5F4] dark:bg-stone-800 text-stone-600 dark:text-stone-300 mb-1.5">
                                  {style.tag}
                                </span>
                                <h3 className="font-semibold text-[15px] text-espresso dark:text-white leading-snug">
                                  {item.name}
                                </h3>
                                {item.description ? (
                                  <p className="text-xs text-stone-500 dark:text-stone-400 mt-1 leading-relaxed">
                                    {item.description}
                                  </p>
                                ) : null}
                              </div>
                            </div>

                            <div className="pt-3 border-t border-[#E7E5E4] dark:border-[#292524] flex items-center justify-between">
                              <span className="font-bold text-base tabular-nums text-espresso dark:text-white">
                                {formatInr(item.price)}
                              </span>

                              <div className="inline-flex items-center gap-1 rounded-xl border border-[#E7E5E4] dark:border-[#292524] bg-[#FAFAF9] dark:bg-[#0C0A09] p-1">
                                <button
                                  type="button"
                                  disabled={qty === 0}
                                  aria-label={`Remove one ${item.name}`}
                                  onClick={() => updateCart(item, -1)}
                                  className="h-8 w-8 rounded-lg flex items-center justify-center text-stone-600 dark:text-stone-300 hover:bg-stone-200/70 dark:hover:bg-stone-800 disabled:opacity-35 transition-colors"
                                >
                                  <Minus className="h-3.5 w-3.5" />
                                </button>
                                <span className="text-sm font-bold tabular-nums w-6 text-center">
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Add one ${item.name}`}
                                  onClick={() => updateCart(item, 1)}
                                  className="h-8 w-8 rounded-lg flex items-center justify-center bg-tomato-700 text-white hover:bg-tomato-600 transition-colors"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Sticky Order Summary Drawer */}
                <aside className="lg:col-span-4 tomato-card p-6 lg:sticky lg:top-24 space-y-5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold tracking-tight">Order Summary</h2>
                      <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 tabular-nums">
                        {menuQuery.data?.restaurant.name ?? "Select a kitchen"} ·{" "}
                        {menuQuery.data?.restaurant.prep_minutes ?? 15} min prep
                      </p>
                    </div>
                    <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[#F5F5F4] dark:bg-stone-800 text-stone-700 dark:text-stone-200 tabular-nums">
                      {cartCount} {cartCount === 1 ? "item" : "items"}
                    </span>
                  </div>

                  {cart.length === 0 ? (
                    <div className="py-8 text-center rounded-xl bg-[#FAFAF9] dark:bg-[#0C0A09] border border-dashed border-[#E7E5E4] dark:border-[#292524]">
                      <ShoppingBag className="h-6 w-6 mx-auto text-stone-400 mb-2" />
                      <p className="text-sm font-medium text-stone-600 dark:text-stone-300">
                        Your cart is empty
                      </p>
                      <p className="text-xs text-stone-400 mt-0.5">
                        Tap + on any dish to get started
                      </p>
                    </div>
                  ) : (
                    <>
                      <ul className="space-y-3 text-sm">
                        {cart.map((c) => (
                          <li key={c.item.id} className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-[#F5F5F4] dark:bg-stone-800 tabular-nums">
                                {c.qty}×
                              </span>
                              <span className="truncate">{c.item.name}</span>
                            </span>
                            <span className="font-semibold tabular-nums shrink-0">
                              {formatInr(c.item.price * c.qty)}
                            </span>
                          </li>
                        ))}
                      </ul>

                      <div className="pt-4 border-t border-[#E7E5E4] dark:border-[#292524] flex items-center justify-between">
                        <span className="text-sm font-semibold text-stone-600 dark:text-stone-400">
                          To Pay
                        </span>
                        <span className="text-xl font-bold tabular-nums text-espresso dark:text-white">
                          {formatInr(cartTotal)}
                        </span>
                      </div>

                      <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-900/60 px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                        <Lock className="h-3.5 w-3.5 shrink-0" />
                        <span>Idempotency protection active · No duplicate charges</span>
                      </div>

                      {checkoutError ? (
                        <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400">
                          {checkoutError}
                        </p>
                      ) : null}

                      <button
                        type="button"
                        disabled={checkoutMutation.isPending}
                        onClick={() => checkoutMutation.mutate()}
                        className="tomato-btn-primary w-full"
                      >
                        {checkoutMutation.isPending
                          ? "Placing & Paying..."
                          : `Place Order & Pay ${formatInr(cartTotal)}`}
                        {!checkoutMutation.isPending ? <ArrowRight className="h-4 w-4" /> : null}
                      </button>
                    </>
                  )}
                </aside>
              </div>
            </>
          )}
        </div>
      ) : ordersQuery.isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : ordersQuery.isError ? (
        <ErrorRetry
          message="Could not fetch your orders."
          onRetry={() => void ordersQuery.refetch()}
        />
      ) : !ordersQuery.data?.orders.length ? (
        <EmptyState
          title="No orders yet"
          description="Place your first order to watch live dispatch and rider movement."
          action={
            <button type="button" onClick={() => setTab("browse")} className="tomato-btn-primary">
              Browse Kitchens
            </button>
          }
        />
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {ordersQuery.data.orders.map((ord) => (
            <button
              key={ord.id}
              type="button"
              onClick={() => setTrackingOrder(ord)}
              className="tomato-card p-5 text-left hover:border-tomato-400 dark:hover:border-tomato-700 hover:-translate-y-0.5 transition-all space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-sm text-espresso dark:text-white">
                    {ord.restaurant_name ?? "Restaurant"}
                  </p>
                  <p className="text-[11px] font-mono text-stone-400 mt-0.5">
                    #{ord.id.slice(0, 8)}
                  </p>
                </div>
                <StatusBadge status={ord.status} />
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[#E7E5E4] dark:border-[#292524]">
                <span className="text-sm font-bold tabular-nums">{formatInr(ord.total)}</span>
                <span className="text-xs text-stone-500">
                  {formatRelativeTime(ord.created_at)} · {ord.paid_at ? "Paid" : "Unpaid"}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
