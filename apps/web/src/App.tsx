import { useEffect, useState } from "react";
import { LogOut, Moon, Sun } from "lucide-react";
import { apiRequest } from "./lib/api";
import type { User } from "./lib/types";
import { OfflineBanner } from "./components/States";
import { AuthScreen } from "./features/auth/AuthScreen";
import { CustomerPortal } from "./features/customer/CustomerPortal";
import { RestaurantBoard } from "./features/restaurant/RestaurantBoard";
import { RiderConsole } from "./features/rider/RiderConsole";
import { AdminDashboard } from "./features/admin/AdminDashboard";

const STORAGE_TOKEN = "tomato_live_token";
const STORAGE_THEME = "tomato_live_theme";

export function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(STORAGE_TOKEN));
  const [user, setUser] = useState<User | null>(null);
  const [checkingSession, setCheckingSession] = useState(Boolean(localStorage.getItem(STORAGE_TOKEN)));
  const [online, setOnline] = useState(navigator.onLine);
  const [dark, setDark] = useState(() => localStorage.getItem(STORAGE_THEME) === "dark");

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem(STORAGE_THEME, dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (!token) {
      setCheckingSession(false);
      return;
    }
    let active = true;
    apiRequest<{ user: User }>("/api/auth/me", { token })
      .then((res) => {
        if (active) setUser(res.user);
      })
      .catch(() => {
        if (active) {
          localStorage.removeItem(STORAGE_TOKEN);
          setToken(null);
          setUser(null);
        }
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleAuthenticated = (nextToken: string, nextUser: User) => {
    localStorage.setItem(STORAGE_TOKEN, nextToken);
    setToken(nextToken);
    setUser(nextUser);
  };

  const handleLogout = () => {
    localStorage.removeItem(STORAGE_TOKEN);
    setToken(null);
    setUser(null);
  };

  return (
    <div className="min-h-screen flex flex-col">
      {!online ? <OfflineBanner /> : null}

      <header className="sticky top-0 z-30 border-b border-stone-200 dark:border-stone-800 bg-white/90 dark:bg-stone-950/90 backdrop-blur">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-tomato-600 text-white font-black flex items-center justify-center shadow-sm">
              T
            </span>
            <span className="font-extrabold text-lg tracking-tight">
              Tomato <span className="text-tomato-600">Live</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="/docs"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex text-xs font-semibold px-3 py-2 rounded-lg text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
            >
              API Docs
            </a>

            <button
              type="button"
              aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
              onClick={() => setDark((d) => !d)}
              className="h-10 w-10 rounded-xl flex items-center justify-center hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {user ? (
              <>
                <span className="hidden md:inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-stone-100 dark:bg-stone-800 capitalize">
                  {user.name} • {user.role}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="tomato-btn-secondary text-xs min-h-[40px] px-3"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              </>
            ) : null}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-6">
        {checkingSession ? (
          <div className="py-20 text-center text-sm text-stone-500">Restoring session...</div>
        ) : !token || !user ? (
          <AuthScreen onAuthenticated={handleAuthenticated} />
        ) : user.role === "customer" ? (
          <CustomerPortal token={token} />
        ) : user.role === "restaurant" ? (
          <RestaurantBoard token={token} />
        ) : user.role === "rider" ? (
          <RiderConsole token={token} riderId={user.id} />
        ) : (
          <AdminDashboard token={token} />
        )}
      </main>

      <footer className="border-t border-stone-200 dark:border-stone-800 py-4 px-4 text-center text-xs text-stone-500">
        Tomato Live — Built for India AI Open 2026 (Backend Engineering Track)
      </footer>
    </div>
  );
}
