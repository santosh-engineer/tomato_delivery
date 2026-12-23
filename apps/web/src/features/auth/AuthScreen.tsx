import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bike, ChefHat, ShoppingBag } from "lucide-react";
import { apiRequest, ApiError } from "../../lib/api";
import type { DemoAccount, User } from "../../lib/types";

interface AuthScreenProps {
  onAuthenticated: (token: string, user: User) => void;
}

const DEMO_PASSWORD = "tomato-demo-123";

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<"customer" | "restaurant" | "rider">("customer");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const demoQuery = useQuery({
    queryKey: ["demo-accounts"],
    queryFn: () => apiRequest<{ accounts: DemoAccount[] }>("/api/auth/demo-accounts"),
    staleTime: 60_000,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: User }>(
        mode === "login" ? "/api/auth/login" : "/api/auth/register",
        {
          method: "POST",
          body:
            mode === "login"
              ? { email, password }
              : { email, password, name, role },
        }
      );
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in. Please retry.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoLogin = async (account: DemoAccount) => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: User }>("/api/auth/login", {
        method: "POST",
        body: { email: account.email, password: DEMO_PASSWORD },
      });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Demo login failed. Ensure seed has run.");
    } finally {
      setSubmitting(false);
    }
  };

  const demoByRole = {
    customer: demoQuery.data?.accounts.find((a) => a.role === "customer"),
    restaurant: demoQuery.data?.accounts.find((a) => a.role === "restaurant"),
    rider: demoQuery.data?.accounts.find((a) => a.role === "rider"),
  };

  return (
    <div className="min-h-[calc(100vh-72px)] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-5xl grid md:grid-cols-2 gap-8 items-center">
        <div className="space-y-5">
          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-tomato-100 text-tomato-800 dark:bg-tomato-950/60 dark:text-tomato-200 text-xs font-semibold">
            Real-Time Dispatch Engine
          </span>
          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-stone-900 dark:text-white leading-tight">
            Hot food, dispatched in{" "}
            <span className="text-tomato-600 dark:text-tomato-400">seconds</span>.
          </h1>
          <p className="text-base text-stone-600 dark:text-stone-400 leading-relaxed max-w-md">
            Live GPS tracking over SSE, race-safe PostgreSQL dispatch with capacity locking,
            HMAC-signed payment webhooks, and grounded AI support.
          </p>

          {(demoByRole.customer || demoByRole.restaurant || demoByRole.rider) ? (
            <div className="pt-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400 mb-3">
                One-Tap Reviewer Demo Logins
              </p>
              <div className="grid sm:grid-cols-3 gap-2.5">
                {demoByRole.customer ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleDemoLogin(demoByRole.customer!)}
                    className="tomato-btn-secondary flex-col py-3 h-auto text-sm"
                  >
                    <ShoppingBag className="h-4 w-4 text-tomato-600" />
                    <span>Customer</span>
                  </button>
                ) : null}
                {demoByRole.restaurant ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleDemoLogin(demoByRole.restaurant!)}
                    className="tomato-btn-secondary flex-col py-3 h-auto text-sm"
                  >
                    <ChefHat className="h-4 w-4 text-tomato-600" />
                    <span>Restaurant</span>
                  </button>
                ) : null}
                {demoByRole.rider ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleDemoLogin(demoByRole.rider!)}
                    className="tomato-btn-secondary flex-col py-3 h-auto text-sm"
                  >
                    <Bike className="h-4 w-4 text-tomato-600" />
                    <span>Rider</span>
                  </button>
                ) : null}
              </div>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-2">
                Demo accounts have non-admin access only.
              </p>
            </div>
          ) : null}
        </div>

        <div className="tomato-card p-6 sm:p-8">
          <div className="flex gap-1 p-1 rounded-xl bg-stone-100 dark:bg-stone-800 mb-6" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              onClick={() => { setMode("login"); setError(null); }}
              className={`flex-1 min-h-[40px] rounded-lg text-sm font-semibold transition-colors ${
                mode === "login"
                  ? "bg-white dark:bg-stone-900 text-stone-900 dark:text-white shadow-sm"
                  : "text-stone-600 dark:text-stone-400"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              onClick={() => { setMode("register"); setError(null); }}
              className={`flex-1 min-h-[40px] rounded-lg text-sm font-semibold transition-colors ${
                mode === "register"
                  ? "bg-white dark:bg-stone-900 text-stone-900 dark:text-white shadow-sm"
                  : "text-stone-600 dark:text-stone-400"
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {mode === "register" ? (
              <>
                <div>
                  <label htmlFor="auth-name" className="block text-sm font-medium mb-1">
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Priya Sharma"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 focus:outline-none focus:ring-2 focus:ring-tomato-500"
                  />
                </div>
                <div>
                  <label htmlFor="auth-role" className="block text-sm font-medium mb-1">
                    Role
                  </label>
                  <select
                    id="auth-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value as "customer" | "restaurant" | "rider")}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 focus:outline-none focus:ring-2 focus:ring-tomato-500"
                  >
                    <option value="customer">Customer</option>
                    <option value="restaurant">Restaurant</option>
                    <option value="rider">Rider</option>
                  </select>
                </div>
              </>
            ) : null}

            <div>
              <label htmlFor="auth-email" className="block text-sm font-medium mb-1">
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 focus:outline-none focus:ring-2 focus:ring-tomato-500"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-sm font-medium mb-1">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={mode === "register" ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "register" ? "Minimum 8 characters" : "••••••••"}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 focus:outline-none focus:ring-2 focus:ring-tomato-500"
              />
            </div>

            {error ? (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400 font-medium">
                {error}
              </p>
            ) : null}

            <button type="submit" disabled={submitting} className="tomato-btn-primary w-full">
              {submitting ? "Please wait..." : mode === "login" ? "Sign In" : "Create Account"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
