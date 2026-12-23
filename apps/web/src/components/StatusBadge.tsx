import type { OrderStatus } from "../lib/types";

const STATUS_STYLES: Record<OrderStatus, string> = {
  PLACED: "bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-900",
  ACCEPTED: "bg-sky-100 text-sky-900 border-sky-200 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-900",
  READY: "bg-tomato-100 text-tomato-900 border-tomato-200 dark:bg-tomato-950/60 dark:text-tomato-200 dark:border-tomato-900",
  PICKED_UP: "bg-indigo-100 text-indigo-900 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-200 dark:border-indigo-900",
  DELIVERED: "bg-emerald-100 text-emerald-900 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-900",
  CANCELLED: "bg-stone-200 text-stone-700 border-stone-300 dark:bg-stone-800 dark:text-stone-300 dark:border-stone-700",
};

const STATUS_LABELS: Record<OrderStatus, string> = {
  PLACED: "Placed",
  ACCEPTED: "Preparing",
  READY: "Ready for Pickup",
  PICKED_UP: "On the Way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export function StatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border whitespace-nowrap ${STATUS_STYLES[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
