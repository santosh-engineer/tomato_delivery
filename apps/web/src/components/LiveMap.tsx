import { useEffect, useRef } from "react";
import L from "leaflet";
import type { GeoPoint } from "../lib/types";

interface LiveMapProps {
  restaurant?: GeoPoint | null;
  dropoff: GeoPoint;
  rider?: GeoPoint | null;
  heightClass?: string;
}

const CARTO_API_KEY = (import.meta.env.VITE_CARTO_API_KEY as string | undefined)?.trim() ?? "";
const CARTO_KEY_QUERY = CARTO_API_KEY ? `?key=${encodeURIComponent(CARTO_API_KEY)}` : "";

const CARTO_LIGHT_URL =
  `https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png${CARTO_KEY_QUERY}`;
const CARTO_DARK_URL =
  `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png${CARTO_KEY_QUERY}`;
const ESRI_FALLBACK_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}";

function isDarkMode(): boolean {
  return document.documentElement.classList.contains("dark");
}

function createPinIcon(label: string, bg: string): L.DivIcon {
  return L.divIcon({
    className: "tomato-map-pin",
    html: `<div style="display:flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:9999px;background:${bg};color:#fff;font-weight:700;font-size:12px;border:3px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,0.28);transition:transform 0.3s ease;">${label}</div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

export function LiveMap({
  restaurant,
  dropoff,
  rider,
  heightClass = "h-[360px]",
}: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const restMarkerRef = useRef<L.Marker | null>(null);
  const dropMarkerRef = useRef<L.Marker | null>(null);
  const riderMarkerRef = useRef<L.Marker | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const hasFitBoundsRef = useRef(false);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [dropoff.lat, dropoff.lng],
      zoom: 14,
      zoomControl: true,
    });

    let switchedToFallback = false;
    const attachTiles = (url: string, attribution: string, subdomains = "abcd") => {
      if (tileLayerRef.current) {
        map.removeLayer(tileLayerRef.current);
      }
      const layer = L.tileLayer(url, {
        attribution,
        subdomains,
        maxZoom: 19,
      });
      layer.on("tileerror", () => {
        if (!switchedToFallback) {
          switchedToFallback = true;
          attachTiles(
            ESRI_FALLBACK_URL,
            "Tiles &copy; Esri &mdash; Source: Esri, TomTom, Garmin, FAO, NOAA, USGS",
            "abc"
          );
        }
      });
      layer.addTo(map);
      tileLayerRef.current = layer;
    };

    const cartoAttribution =
      '&copy; <a href="https://carto.com/attributions" target="_blank" rel="noreferrer">CARTO</a>';

    attachTiles(isDarkMode() ? CARTO_DARK_URL : CARTO_LIGHT_URL, cartoAttribution);

    const observer = new MutationObserver(() => {
      if (!switchedToFallback) {
        attachTiles(isDarkMode() ? CARTO_DARK_URL : CARTO_LIGHT_URL, cartoAttribution);
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    mapRef.current = map;

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      restMarkerRef.current = null;
      dropMarkerRef.current = null;
      riderMarkerRef.current = null;
      routeLineRef.current = null;
      hasFitBoundsRef.current = false;
    };
  }, [dropoff.lat, dropoff.lng]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const points: L.LatLngExpression[] = [[dropoff.lat, dropoff.lng]];

    if (!dropMarkerRef.current) {
      dropMarkerRef.current = L.marker([dropoff.lat, dropoff.lng], {
        icon: createPinIcon("You", "#111827"),
      })
        .bindTooltip("Dropoff", { direction: "top", offset: [0, -16] })
        .addTo(map);
    } else {
      dropMarkerRef.current.setLatLng([dropoff.lat, dropoff.lng]);
    }

    if (restaurant) {
      points.push([restaurant.lat, restaurant.lng]);
      if (!restMarkerRef.current) {
        restMarkerRef.current = L.marker([restaurant.lat, restaurant.lng], {
          icon: createPinIcon("R", "#d4361d"),
        })
          .bindTooltip("Restaurant", { direction: "top", offset: [0, -16] })
          .addTo(map);
      } else {
        restMarkerRef.current.setLatLng([restaurant.lat, restaurant.lng]);
      }
    }

    if (rider) {
      points.push([rider.lat, rider.lng]);
      if (!riderMarkerRef.current) {
        riderMarkerRef.current = L.marker([rider.lat, rider.lng], {
          icon: createPinIcon("Go", "#059669"),
          zIndexOffset: 500,
        })
          .bindTooltip("Rider (Live)", { direction: "top", offset: [0, -16] })
          .addTo(map);
      } else {
        riderMarkerRef.current.setLatLng([rider.lat, rider.lng]);
      }
    }

    const linePoints: L.LatLngExpression[] = [];
    if (restaurant) linePoints.push([restaurant.lat, restaurant.lng]);
    if (rider) linePoints.push([rider.lat, rider.lng]);
    linePoints.push([dropoff.lat, dropoff.lng]);

    if (!routeLineRef.current) {
      routeLineRef.current = L.polyline(linePoints, {
        color: "#d4361d",
        weight: 3,
        opacity: 0.6,
        dashArray: "6 8",
      }).addTo(map);
    } else {
      routeLineRef.current.setLatLngs(linePoints);
    }

    if (!hasFitBoundsRef.current && points.length > 0) {
      const bounds = L.latLngBounds(points);
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15 });
      hasFitBoundsRef.current = true;
    }
  }, [restaurant, dropoff, rider]);

  return (
    <div className={`w-full ${heightClass} rounded-2xl overflow-hidden border border-stone-200 dark:border-stone-800 bg-stone-100 dark:bg-stone-900`}>
      <div ref={containerRef} className="w-full h-full" />
    </div>
  );
}
