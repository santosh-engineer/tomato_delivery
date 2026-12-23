import { useEffect, useRef } from "react";
import L from "leaflet";
import type { GeoPoint } from "../lib/types";

interface LiveMapProps {
  restaurant?: GeoPoint | null;
  dropoff: GeoPoint;
  rider?: GeoPoint | null;
  heightClass?: string;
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

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(map);

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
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
