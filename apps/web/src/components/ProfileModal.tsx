import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { LocateFixed, Save, X } from "lucide-react";
import { apiRequest, ApiError } from "../lib/api";
import type { User } from "../lib/types";

interface ProfileModalProps {
  token: string;
  user: User;
  onClose: () => void;
  onUpdated: (user: User) => void;
}

export function ProfileModal({ token, user, onClose, onUpdated }: ProfileModalProps) {
  const [name, setName] = useState(user.name);
  const [lat, setLat] = useState(user.lat !== null ? String(user.lat) : "17.385");
  const [lng, setLng] = useState(user.lng !== null ? String(user.lng) : "78.4867");
  const [cuisine, setCuisine] = useState(user.cuisine ?? "");
  const [prepMinutes, setPrepMinutes] = useState(String(user.prep_minutes ?? 15));
  const [capacity, setCapacity] = useState(String(user.capacity ?? 2));
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  const saveMutation = useMutation({
    mutationFn: () => {
      const parsedLat = Number(lat);
      const parsedLng = Number(lng);
      if (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90) {
        throw new Error("Latitude must be between -90 and 90");
      }
      if (!Number.isFinite(parsedLng) || parsedLng < -180 || parsedLng > 180) {
        throw new Error("Longitude must be between -180 and 180");
      }

      const body: Record<string, unknown> = {
        name: name.trim(),
        lat: parsedLat,
        lng: parsedLng,
      };
      if (user.role === "restaurant") {
        if (cuisine.trim()) body.cuisine = cuisine.trim();
        const prep = Number(prepMinutes);
        if (Number.isInteger(prep) && prep >= 1 && prep <= 180) {
          body.prep_minutes = prep;
        }
      }
      if (user.role === "rider") {
        const cap = Number(capacity);
        if (Number.isInteger(cap) && cap >= 1 && cap <= 10) {
          body.capacity = cap;
        }
      }

      return apiRequest<{ user: User }>("/api/auth/me", {
        method: "PATCH",
        token,
        body,
      });
    },
    onSuccess: (res) => {
      onUpdated(res.user);
      onClose();
    },
    onError: (err) => {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not save profile."
      );
    },
  });

  const handleUseLocation = () => {
    if (!navigator.geolocation) {
      setError("Geolocation is not supported in this browser.");
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(5));
        setLng(pos.coords.longitude.toFixed(5));
        setLocating(false);
      },
      () => {
        setError("Could not read browser location. You can enter coordinates manually.");
        setLocating(false);
      },
      { timeout: 8000 }
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
    >
      <div className="tomato-card w-full max-w-md p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="profile-modal-title" className="text-lg font-bold tracking-tight">
              Edit Profile Details
            </h2>
            <p className="text-xs text-stone-500 mt-0.5 capitalize">
              {user.email} · {user.role}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile dialog"
            className="h-9 w-9 rounded-xl flex items-center justify-center hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            saveMutation.mutate();
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="profile-name" className="block text-xs font-semibold mb-1.5">
              {user.role === "restaurant" ? "Restaurant Name" : "Full Name"}
            </label>
            <input
              id="profile-name"
              type="text"
              required
              minLength={1}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="tomato-input"
            />
          </div>

          {user.role === "restaurant" ? (
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label htmlFor="profile-cuisine" className="block text-xs font-semibold mb-1.5">
                  Cuisine
                </label>
                <input
                  id="profile-cuisine"
                  type="text"
                  maxLength={80}
                  value={cuisine}
                  onChange={(e) => setCuisine(e.target.value)}
                  placeholder="Hyderabadi & Biryani"
                  className="tomato-input"
                />
              </div>
              <div>
                <label htmlFor="profile-prep" className="block text-xs font-semibold mb-1.5">
                  Prep (min)
                </label>
                <input
                  id="profile-prep"
                  type="number"
                  min={1}
                  max={180}
                  value={prepMinutes}
                  onChange={(e) => setPrepMinutes(e.target.value)}
                  className="tomato-input tabular-nums"
                />
              </div>
            </div>
          ) : null}

          {user.role === "rider" ? (
            <div>
              <label htmlFor="profile-capacity" className="block text-xs font-semibold mb-1.5">
                Concurrent Delivery Capacity (1–10)
              </label>
              <input
                id="profile-capacity"
                type="number"
                min={1}
                max={10}
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                className="tomato-input tabular-nums"
              />
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">
                {user.role === "restaurant"
                  ? "Kitchen Coordinates"
                  : user.role === "rider"
                    ? "Default Starting Coordinates"
                    : "Default Delivery Coordinates"}
              </span>
              <button
                type="button"
                disabled={locating}
                onClick={handleUseLocation}
                className="inline-flex items-center gap-1 text-xs font-semibold text-tomato-700 dark:text-tomato-400 hover:underline"
              >
                <LocateFixed className="h-3.5 w-3.5" />
                {locating ? "Locating..." : "Use GPS"}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="profile-lat" className="block text-[11px] text-stone-500 mb-1">
                  Latitude
                </label>
                <input
                  id="profile-lat"
                  type="number"
                  step="any"
                  required
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  className="tomato-input tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="profile-lng" className="block text-[11px] text-stone-500 mb-1">
                  Longitude
                </label>
                <input
                  id="profile-lng"
                  type="number"
                  step="any"
                  required
                  value={lng}
                  onChange={(e) => setLng(e.target.value)}
                  className="tomato-input tabular-nums"
                />
              </div>
            </div>
          </div>

          {error ? (
            <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-3 py-2">
              {error}
            </p>
          ) : null}

          <div className="flex gap-2.5 pt-1">
            <button type="button" onClick={onClose} className="tomato-btn-secondary flex-1">
              Cancel
            </button>
            <button type="submit" disabled={saveMutation.isPending} className="tomato-btn-primary flex-1">
              <Save className="h-4 w-4" />
              {saveMutation.isPending ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
