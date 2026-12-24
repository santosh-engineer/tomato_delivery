import { useEffect, useState } from "react";
import { Flame, LogOut, Moon, Sun, UserCog } from "lucide-react";
import { apiRequest } from "./lib/api";
import type { User } from "./lib/types";
import { OfflineBanner } from "./components/States";
import { ProfileModal } from "./components/ProfileModal";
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
  const [profileOpen, setProfileOpen] = useState(false);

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
    setProfileOpen(false);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAF9] dark:bg-[#0C0A09] text-espresso dark:text-stone-100">
      {!online ? <OfflineBanner /> : null}

      <header className="sticky top-0 z-30 border-b border-[#E7E5E4] dark:border-[#292524] bg-[#FAFAF9]/90 dark:bg-[#0C0A09]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="h-9 w-9 rounded-xl bg-tomato-700 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Flame className="h-5 w-5" strokeWidth={2.2} />
            </span>
            <span className="font-bold text-[17px] tracking-tight truncate">
              Tomato Live
            </span>
            {user ? (
              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1 rounded-full bg-[#F5F5F4] dark:bg-[#1C1917] border border-[#E7E5E4] dark:border-[#292524] text-stone-600 dark:text-stone-300 capitalize">
                {user.role} Workspace
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!user ? (
              <span className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-900/70 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                Dispatch Engine Operational
              </span>
            ) : null}

            <button
              type="button"
              aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
              onClick={() => setDark((d) => !d)}
              className="h-10 w-10 rounded-xl border border-transparent hover:border-[#E7E5E4] dark:hover:border-[#292524] hover:bg-white dark:hover:bg-[#1C1917] flex items-center justify-center text-stone-600 dark:text-stone-300 transition-colors"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {user ? (
              <>
                <button
                  type="button"
                  onClick={() => setProfileOpen(true)}
                  aria-label="Edit profile details"
                  className="tomato-btn-secondary text-xs min-h-[40px] px-3 max-w-[180px]"
                >
                  <UserCog className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{user.name}</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="tomato-btn-secondary text-xs min-h-[40px] px-3"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign out</span>
                </button>
              </>
            ) : null}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {checkingSession ? (
          <div className="py-24 text-center text-sm text-stone-500">Restoring session...</div>
        ) : !token || !user ? (
          <AuthScreen onAuthenticated={handleAuthenticated} />
        ) : user.role === "customer" ? (
          <CustomerPortal token={token} />
        ) : user.role === "restaurant" ? (
          <RestaurantBoard token={token} restaurantId={user.id} />
        ) : user.role === "rider" ? (
          <RiderConsole token={token} riderId={user.id} />
        ) : (
          <AdminDashboard token={token} />
        )}
      </main>

      {profileOpen && token && user ? (
        <ProfileModal
          token={token}
          user={user}
          onClose={() => setProfileOpen(false)}
          onUpdated={(nextUser) => setUser(nextUser)}
        />
      ) : null}

      <footer className="border-t border-[#E7E5E4] dark:border-[#292524] py-4 px-4 text-center text-xs text-stone-500 dark:text-stone-400">
        Tomato Live · Real-Time Hyperlocal Dispatch Platform · India AI Open 2026
      </footer>
    </div>
  );
}
