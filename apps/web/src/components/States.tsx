import { AlertTriangle, RefreshCw, WifiOff } from "lucide-react";

export function LoadingSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading content">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-20 rounded-2xl bg-stone-200/70 dark:bg-stone-800/70 animate-pulse"
        />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="tomato-card p-8 text-center">
      <h3 className="text-base font-semibold text-stone-900 dark:text-stone-100">{title}</h3>
      <p className="mt-1 text-sm text-stone-500 dark:text-stone-400 max-w-md mx-auto">
        {description}
      </p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function ErrorRetry({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="tomato-card p-6 border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
        <div className="flex-1">
          <p className="text-sm font-semibold text-red-900 dark:text-red-200">
            Something went wrong
          </p>
          <p className="text-sm text-red-700 dark:text-red-300 mt-0.5">{message}</p>
          <button type="button" onClick={onRetry} className="tomato-btn-secondary mt-3 text-sm">
            <RefreshCw className="h-4 w-4" />
            Retry
          </button>
        </div>
      </div>
    </div>
  );
}

export function OfflineBanner() {
  return (
    <div
      role="status"
      className="bg-amber-500 text-stone-950 px-4 py-2 text-sm font-medium flex items-center justify-center gap-2"
    >
      <WifiOff className="h-4 w-4" />
      You appear to be offline. Live updates will resume when connected.
    </div>
  );
}
