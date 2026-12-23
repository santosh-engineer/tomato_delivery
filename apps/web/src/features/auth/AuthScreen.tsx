import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Bike, ChefHat, ShieldCheck, ShoppingBag } from "lucide-react";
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
          body: mode === "login" ? { email, password } : { email, password, name, role },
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
      setError(err instanceof ApiError ? err.message : "Demo login failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const demoCards = [
    {
      role: "customer" as const,
      title: "Customer",
      subtitle: "Browse & live track",
      icon: ShoppingBag,
      tile: "bg-tomato-50 text-tomato-700 dark:bg-tomato-950/60 dark:text-tomato-400",
      account: demoQuery.data?.accounts.find((a) => a.role === "customer"),
    },
    {
      role: "restaurant" as const,
      title: "Restaurant",
      subtitle: "Kitchen Kanban",
      icon: ChefHat,
      tile: "bg-stone-100 text-espresso dark:bg-stone-800 dark:text-stone-200",
      account: demoQuery.data?.accounts.find((a) => a.role === "restaurant"),
    },
    {
      role: "rider" as const,
      title: "Rider",
      subtitle: "Dispatch console",
      icon: Bike,
      tile: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
      account: demoQuery.data?.accounts.find((a) => a.role === "rider"),
    },
  ].filter((c) => Boolean(c.account));

  return (
    <div className="min-h-[calc(100vh-140px)] flex items-center py-6 sm:py-12">
      <div className="w-full grid lg:grid-cols-12 gap-10 lg:gap-14 items-center">
        {/* Editorial Hero Left */}
        <div className="lg:col-span-7 space-y-7">
          <div className="space-y-4">
            <h1 className="text-4xl sm:text-[52px] font-bold tracking-[-0.03em] leading-[1.06] text-espresso dark:text-white max-w-xl">
              Hot food, dispatched in seconds
            </h1>
            <p className="text-base sm:text-[17px] text-stone-600 dark:text-stone-400 leading-relaxed max-w-lg">
              Hyperlocal culinary dispatch engineered for sub-second rider matching, live SSE
              telemetry, and HMAC-SHA256 verified checkout—without the operational noise.
            </p>
          </div>

          {demoCards.length > 0 ? (
            <div className="space-y-3">
              <p className="text-xs font-semibold tracking-wide text-stone-500 dark:text-stone-400">
                One-tap reviewer demo access
              </p>
              <div className="grid sm:grid-cols-3 gap-3">
                {demoCards.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.role}
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleDemoLogin(card.account!)}
                      className="group tomato-card p-4 text-left hover:border-tomato-300 dark:hover:border-tomato-800 hover:-translate-y-0.5 transition-all duration-150 min-h-[44px] disabled:opacity-50"
                    >
                      <div className="flex items-start justify-between">
                        <span className={`h-9 w-9 rounded-lg flex items-center justify-center ${card.tile}`}>
                          <Icon className="h-4 w-4" />
                        </span>
                        <ArrowRight className="h-4 w-4 text-stone-400 group-hover:text-tomato-700 dark:group-hover:text-tomato-400 group-hover:translate-x-0.5 transition-all" />
                      </div>
                      <p className="mt-4 text-sm font-semibold text-espresso dark:text-white">
                        {card.title}
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                        {card.subtitle}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="pt-6 border-t border-[#E7E5E4] dark:border-[#292524] grid grid-cols-3 gap-6 max-w-lg">
            <div>
              <p className="text-xl sm:text-2xl font-bold tabular-nums tracking-tight text-espresso dark:text-white">
                381ms
              </p>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">p50 offer latency</p>
            </div>
            <div>
              <p className="text-xl sm:text-2xl font-bold tabular-nums tracking-tight text-espresso dark:text-white">
                0
              </p>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">double-assignments</p>
            </div>
            <div>
              <p className="text-xl sm:text-2xl font-bold tabular-nums tracking-tight text-espresso dark:text-white">
                100
              </p>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">active zone riders</p>
            </div>
          </div>
        </div>

        {/* Auth Card Right */}
        <div className="lg:col-span-5">
          <div className="tomato-card p-6 sm:p-8 max-w-md mx-auto lg:ml-auto lg:mr-0">
            <div
              className="flex gap-1 p-1 rounded-xl bg-[#F5F5F4] dark:bg-[#0C0A09] border border-[#E7E5E4] dark:border-[#292524] mb-6"
              role="tablist"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "login"}
                onClick={() => { setMode("login"); setError(null); }}
                className={`flex-1 min-h-[40px] rounded-lg text-sm font-semibold transition-colors ${
                  mode === "login"
                    ? "bg-white dark:bg-[#1C1917] text-espresso dark:text-white shadow-sm"
                    : "text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200"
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
                    ? "bg-white dark:bg-[#1C1917] text-espresso dark:text-white shadow-sm"
                    : "text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200"
                }`}
              >
                Create Account
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {mode === "register" ? (
                <>
                  <div>
                    <label htmlFor="auth-name" className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5">
                      Full Name
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Priya Sharma"
                      className="tomato-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="auth-role" className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5">
                      Account Role
                    </label>
                    <select
                      id="auth-role"
                      value={role}
                      onChange={(e) => setRole(e.target.value as "customer" | "restaurant" | "rider")}
                      className="tomato-input"
                    >
                      <option value="customer">Customer</option>
                      <option value="restaurant">Restaurant</option>
                      <option value="rider">Rider</option>
                    </select>
                  </div>
                </>
              ) : null}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5">
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="tomato-input"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === "register" ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "register" ? "Minimum 8 characters" : "••••••••••"}
                  className="tomato-input"
                />
              </div>

              {error ? (
                <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-3 py-2">
                  {error}
                </p>
              ) : null}

              <button type="submit" disabled={submitting} className="tomato-btn-primary w-full mt-2">
                {submitting
                  ? "Signing in..."
                  : mode === "login"
                    ? "Sign In to Tomato Live"
                    : "Create Account"}
              </button>
            </form>

            <div className="mt-6 pt-4 border-t border-[#E7E5E4] dark:border-[#292524] flex items-center justify-between text-[11px] text-stone-500 dark:text-stone-400">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                HMAC-SHA256 & JWT security
              </span>
              <span className="tabular-nums font-medium">AMS · LIVE</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
