import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, Minus, Plus, ShoppingCart, UtensilsCrossed } from "lucide-react";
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

export function CustomerPortal({ token }: { token: string }) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"browse" | "orders">("browse");
  const [selectedRestaurantId, setSelectedRestaurantId] = useState<string | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [trackingOrder, setTrackingOrder] = useState<Order | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  // One idempotency key per checkout attempt across retries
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab("browse")}
            className={tab === "browse" ? "tomato-btn-primary text-sm" : "tomato-btn-secondary text-sm"}
          >
            <UtensilsCrossed className="h-4 w-4" />
            Order Food
          </button>
          <button
            type="button"
            onClick={() => setTab("orders")}
            className={tab === "orders" ? "tomato-btn-primary text-sm" : "tomato-btn-secondary text-sm"}
          >
            <Clock className="h-4 w-4" />
            My Orders ({ordersQuery.data?.orders.length ?? 0})
          </button>
        </div>
      </div>

      {tab === "browse" ? (
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-5">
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
                description="Run the seed script to populate sample restaurants and menus."
              />
            ) : (
              <>
                <div className="grid sm:grid-cols-3 gap-3">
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
                        className={`tomato-card p-4 text-left transition-all min-h-[44px] ${
                          selected
                            ? "ring-2 ring-tomato-600 border-tomato-600"
                            : "hover:border-stone-300 dark:hover:border-stone-700"
                        }`}
                      >
                        <p className="font-bold text-sm text-stone-900 dark:text-white">{rest.name}</p>
                        <p className="text-xs text-stone-500 mt-0.5">{rest.cuisine}</p>
                        <p className="text-xs font-medium text-tomato-600 mt-2 tabular-nums">
                          ~{rest.prep_minutes} min prep
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-3">
                  <h2 className="text-lg font-bold">
                    {menuQuery.data?.restaurant.name ?? "Menu"}
                  </h2>
                  {menuQuery.isLoading ? (
                    <LoadingSkeleton rows={4} />
                  ) : (
                    <div className="grid sm:grid-cols-2 gap-3">
                      {menuQuery.data?.items.map((item) => {
                        const qty = cart.find((c) => c.item.id === item.id)?.qty ?? 0;
                        return (
                          <div key={item.id} className="tomato-card p-4 flex flex-col justify-between gap-3">
                            <div>
                              <h3 className="font-semibold text-sm">{item.name}</h3>
                              {item.description ? (
                                <p className="text-xs text-stone-500 mt-1">{item.description}</p>
                              ) : null}
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-sm tabular-nums">
                                {formatInr(item.price)}
                              </span>
                              {qty === 0 ? (
                                <button
                                  type="button"
                                  onClick={() => updateCart(item, 1)}
                                  className="tomato-btn-secondary text-xs px-3 min-h-[40px]"
                                >
                                  <Plus className="h-3.5 w-3.5" /> Add
                                </button>
                              ) : (
                                <div className="inline-flex items-center gap-2 rounded-xl border border-tomato-200 dark:border-tomato-800 bg-tomato-50 dark:bg-tomato-950/50 px-1.5 py-1">
                                  <button
                                    type="button"
                                    aria-label={`Remove one ${item.name}`}
                                    onClick={() => updateCart(item, -1)}
                                    className="h-8 w-8 rounded-lg flex items-center justify-center hover:bg-tomato-100 dark:hover:bg-tomato-900"
                                  >
                                    <Minus className="h-3.5 w-3.5" />
                                  </button>
                                  <span className="text-sm font-bold tabular-nums w-5 text-center">
                                    {qty}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Add one ${item.name}`}
                                    onClick={() => updateCart(item, 1)}
                                    className="h-8 w-8 rounded-lg flex items-center justify-center hover:bg-tomato-100 dark:hover:bg-tomato-900"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <aside className="tomato-card p-5 h-fit sticky top-24 space-y-4">
            <div className="flex items-center gap-2">
              <ShoppingCart className="h-5 w-5 text-tomato-600" />
              <h2 className="font-bold">Your Cart</h2>
            </div>

            {cart.length === 0 ? (
              <p className="text-sm text-stone-500">Add items from a restaurant to place an order.</p>
            ) : (
              <>
                <ul className="space-y-2.5 text-sm">
                  {cart.map((c) => (
                    <li key={c.item.id} className="flex items-center justify-between gap-2">
                      <span>
                        <span className="font-semibold tabular-nums">{c.qty}×</span> {c.item.name}
                      </span>
                      <span className="font-medium tabular-nums">
                        {formatInr(c.item.price * c.qty)}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="pt-3 border-t border-stone-200 dark:border-stone-800 flex items-center justify-between font-bold">
                  <span>Total</span>
                  <span className="tabular-nums">{formatInr(cartTotal)}</span>
                </div>
                {checkoutError ? (
                  <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                    {checkoutError}
                  </p>
                ) : null}
                <button
                  type="button"
                  disabled={checkoutMutation.isPending}
                  onClick={() => checkoutMutation.mutate()}
                  className="tomato-btn-primary w-full"
                >
                  {checkoutMutation.isPending ? "Placing & Paying..." : `Place Order & Pay`}
                </button>
                <p className="text-[11px] text-stone-400">
                  Uses a stable Idempotency-Key across retries and server-signed mock webhook payment.
                </p>
              </>
            )}
          </aside>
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
          description="Place your first order to watch live dispatch and rider tracking."
          action={
            <button type="button" onClick={() => setTab("browse")} className="tomato-btn-primary text-sm">
              Browse Restaurants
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
              className="tomato-card p-5 text-left hover:border-tomato-400 transition-colors space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-bold text-sm">{ord.restaurant_name ?? "Restaurant"}</p>
                <StatusBadge status={ord.status} />
              </div>
              <p className="text-sm font-semibold tabular-nums">{formatInr(ord.total)}</p>
              <p className="text-xs text-stone-500">
                {formatRelativeTime(ord.created_at)} • {ord.paid_at ? "Paid" : "Unpaid"}
              </p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
