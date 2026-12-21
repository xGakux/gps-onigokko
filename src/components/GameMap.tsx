import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { distanceMeters } from "../shared/geo.ts";
import type { CalloutItem, PublicPlayer, RadarState, RoomState } from "../shared/types.ts";

export type MapTheme = "dark" | "outdoor";

interface GameMapProps {
  mode: "lobby" | "game";
  room: RoomState;
  radar: RadarState;
  me: PublicPlayer;
  players: PublicPlayer[];
  callouts: CalloutItem[];
  mapTheme: MapTheme;
  virtualMode: boolean;
  recenterSignal: number;
  onMapTap?: (lat: number, lng: number) => void;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const TILE_CONFIG: Record<
  MapTheme,
  { url: string; attribution: string; maxZoom: number; subdomains?: string }
> = {
  outdoor: {
    url: "https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png",
    attribution: "&copy; 国土地理院",
    maxZoom: 18,
  },
  dark: {
    url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap &copy; CARTO",
    maxZoom: 19,
    subdomains: "abcd",
  },
};

export function GameMap({
  mode,
  room,
  radar,
  me,
  players,
  callouts,
  mapTheme,
  virtualMode,
  recenterSignal,
  onMapTap,
}: GameMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const activeThemeRef = useRef<MapTheme | null>(null);
  const safeCircleRef = useRef<L.Circle | null>(null);
  const minCircleRef = useRef<L.Circle | null>(null);
  const captureCircleRef = useRef<L.Circle | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const pingLayerRef = useRef<L.LayerGroup | null>(null);
  const onMapTapRef = useRef(onMapTap);
  const lastFittedRef = useRef<{ lat: number; lng: number; radius: number } | null>(null);

  onMapTapRef.current = onMapTap;

  // Initialize Leaflet map once (no CSS filters on tiles so iOS Safari never renders blank)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [room.centerLat, room.centerLng],
      zoom: 16,
      zoomControl: false,
      attributionControl: true,
    });

    const cfg = TILE_CONFIG[mapTheme];
    tileRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
      subdomains: cfg.subdomains ?? "abc",
    }).addTo(map);
    activeThemeRef.current = mapTheme;

    minCircleRef.current = L.circle([room.centerLat, room.centerLng], {
      radius: room.minRadiusM,
      color: "#f59e0b",
      weight: 2,
      dashArray: "6 6",
      fillColor: "#f59e0b",
      fillOpacity: 0.04,
      interactive: false,
    }).addTo(map);

    safeCircleRef.current = L.circle([room.centerLat, room.centerLng], {
      radius: radar.currentRadiusM,
      color: "#10b981",
      weight: 3,
      fillColor: "#10b981",
      fillOpacity: 0.06,
      interactive: false,
    }).addTo(map);

    accuracyCircleRef.current = L.circle([room.centerLat, room.centerLng], {
      radius: 0,
      color: "#38bdf8",
      weight: 1,
      fillColor: "#38bdf8",
      fillOpacity: 0.14,
      interactive: false,
    }).addTo(map);

    captureCircleRef.current = L.circle([room.centerLat, room.centerLng], {
      radius: 0,
      color: "#ff3b5c",
      weight: 1.5,
      dashArray: "4 4",
      fillColor: "#ff3b5c",
      fillOpacity: 0.09,
      interactive: false,
    }).addTo(map);

    pingLayerRef.current = L.layerGroup().addTo(map);
    markerLayerRef.current = L.layerGroup().addTo(map);

    map.on("click", (e: L.LeafletMouseEvent) => {
      onMapTapRef.current?.(e.latlng.lat, e.latlng.lng);
    });

    mapRef.current = map;
    window.setTimeout(() => map.invalidateSize(), 150);

    return () => {
      map.remove();
      mapRef.current = null;
      tileRef.current = null;
      activeThemeRef.current = null;
      safeCircleRef.current = null;
      minCircleRef.current = null;
      captureCircleRef.current = null;
      accuracyCircleRef.current = null;
      markerLayerRef.current = null;
      pingLayerRef.current = null;
      lastFittedRef.current = null;
    };
  }, []);

  // Swap tile layer cleanly only when theme actually changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || activeThemeRef.current === mapTheme) return;
    if (tileRef.current) {
      map.removeLayer(tileRef.current);
    }
    const cfg = TILE_CONFIG[mapTheme];
    tileRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
      subdomains: cfg.subdomains ?? "abc",
    }).addTo(map);
    activeThemeRef.current = mapTheme;
  }, [mapTheme]);

  // Update zone circles & auto-refit when center or radius changes significantly in lobby
  useEffect(() => {
    const map = mapRef.current;
    const safeCircle = safeCircleRef.current;
    const minCircle = minCircleRef.current;
    if (!map || !safeCircle || !minCircle) return;

    const center: L.LatLngExpression = [room.centerLat, room.centerLng];
    const displayRadius =
      mode === "lobby" ? room.initialRadiusM : radar.currentRadiusM;

    safeCircle.setLatLng(center);
    safeCircle.setRadius(displayRadius);
    safeCircle.setStyle({
      color: radar.isShrinking ? "#f59e0b" : "#10b981",
      fillColor: radar.isShrinking ? "#f59e0b" : "#10b981",
    });

    minCircle.setLatLng(center);
    minCircle.setRadius(room.minRadiusM);

    const prev = lastFittedRef.current;
    const needsFit =
      !prev ||
      (mode === "lobby" &&
        (distanceMeters(prev.lat, prev.lng, room.centerLat, room.centerLng) > 120 ||
          Math.abs(prev.radius - displayRadius) > 100));

    if (needsFit) {
      lastFittedRef.current = {
        lat: room.centerLat,
        lng: room.centerLng,
        radius: displayRadius,
      };
      try {
        map.fitBounds(safeCircle.getBounds().pad(0.2));
      } catch {
        map.setView(center, 16);
      }
    }
  }, [
    mode,
    room.centerLat,
    room.centerLng,
    room.initialRadiusM,
    room.minRadiusM,
    radar.currentRadiusM,
    radar.isShrinking,
  ]);

  // Re-center on user action
  useEffect(() => {
    if (recenterSignal === 0) return;
    const map = mapRef.current;
    if (!map) return;
    if (mode === "lobby") {
      map.flyTo([room.centerLat, room.centerLng], 16, { duration: 0.45 });
    } else if (me.lat !== null && me.lng !== null) {
      map.flyTo([me.lat, me.lng], Math.max(map.getZoom(), 17), {
        duration: 0.45,
      });
    } else {
      map.flyTo([room.centerLat, room.centerLng], 16, { duration: 0.45 });
    }
  }, [mode, recenterSignal, me.lat, me.lng, room.centerLat, room.centerLng]);

  // Render player markers, self accuracy & capture ring
  useEffect(() => {
    const markerLayer = markerLayerRef.current;
    const accCircle = accuracyCircleRef.current;
    const capCircle = captureCircleRef.current;
    if (!markerLayer || !accCircle || !capCircle) return;

    markerLayer.clearLayers();

    if (me.lat !== null && me.lng !== null) {
      accCircle.setLatLng([me.lat, me.lng]);
      accCircle.setRadius(me.accuracy ? Math.min(me.accuracy, 80) : 8);

      if (mode === "game" && me.role === "hunter" && me.status === "alive") {
        capCircle.setLatLng([me.lat, me.lng]);
        capCircle.setRadius(room.captureRadiusM);
      } else {
        capCircle.setRadius(0);
      }
    } else {
      accCircle.setRadius(0);
      capCircle.setRadius(0);
    }

    const nowMs = Date.now();
    for (const p of players) {
      if (p.lat === null || p.lng === null) continue;
      if (!p.isVisible && !p.isGhost) continue;

      const isSelf = p.id === me.id;
      const roleClass =
        p.status === "captured"
          ? "marker-captured"
          : p.role === "hunter"
          ? "marker-hunter"
          : "marker-runner";
      const ghostClass = p.isGhost ? "marker-ghost" : "";
      const selfClass = isSelf ? "marker-self" : "";
      const pulseClass =
        (radar.isRevealActive && p.role === "runner" && p.status === "alive") ||
        p.outOfZone
          ? "marker-alert"
          : "";

      const iconChar =
        p.status === "captured"
          ? "👻"
          : p.role === "hunter"
          ? "👹"
          : p.isGhost
          ? "📡"
          : "🏃";

      let subLabel = escapeHtml(p.name);
      if (p.isGhost && p.lastRevealedAt) {
        const ago = Math.max(
          1,
          Math.round((nowMs - new Date(p.lastRevealedAt).getTime()) / 1000)
        );
        subLabel = `${subLabel} (${ago}秒前)`;
      } else if (!isSelf && p.distanceFromMeM !== null) {
        subLabel = `${subLabel} ${p.distanceFromMeM}m`;
      } else if (isSelf) {
        subLabel = virtualMode ? `${subLabel} (仮想)` : "あなた";
      }

      const html = `
        <div class="tr-marker ${roleClass} ${ghostClass} ${selfClass} ${pulseClass}">
          <div class="tr-marker-ring"></div>
          <div class="tr-marker-dot">${iconChar}</div>
          <div class="tr-marker-label">${subLabel}</div>
        </div>
      `;

      const icon = L.divIcon({
        className: "tr-div-icon",
        html,
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      });

      L.marker([p.lat, p.lng], {
        icon,
        zIndexOffset: isSelf ? 1000 : p.role === "hunter" ? 600 : 400,
        interactive: false,
      }).addTo(markerLayer);
    }

    // Center flag marker in lobby mode
    if (mode === "lobby") {
      const centerIcon = L.divIcon({
        className: "tr-div-icon",
        html: `<div class="tr-center-pin">🎯<span>エリア中心</span></div>`,
        iconSize: [80, 36],
        iconAnchor: [40, 18],
      });
      L.marker([room.centerLat, room.centerLng], {
        icon: centerIcon,
        interactive: false,
      }).addTo(markerLayer);
    }
  }, [
    mode,
    players,
    me,
    room.centerLat,
    room.centerLng,
    room.captureRadiusM,
    radar.isRevealActive,
    virtualMode,
  ]);

  // Render recent callout ping beacons on map (last 18 seconds)
  useEffect(() => {
    const pingLayer = pingLayerRef.current;
    if (!pingLayer) return;
    pingLayer.clearLayers();

    if (mode !== "game") return;
    const nowMs = Date.now();
    const recent = callouts.filter((c) => {
      if (c.lat === null || c.lng === null) return false;
      return nowMs - new Date(c.createdAt).getTime() < 18000;
    });

    for (const c of recent) {
      const pingIcon = L.divIcon({
        className: "tr-div-icon",
        html: `
          <div class="tr-ping ${c.kind === "capture" ? "tr-ping-capture" : ""}">
            <div class="tr-ping-wave"></div>
            <div class="tr-ping-bubble">${escapeHtml(c.playerName)}: ${escapeHtml(c.message)}</div>
          </div>
        `,
        iconSize: [160, 48],
        iconAnchor: [80, 24],
      });
      L.marker([c.lat!, c.lng!], {
        icon: pingIcon,
        zIndexOffset: 900,
        interactive: false,
      }).addTo(pingLayer);
    }
  }, [mode, callouts]);

  return (
    <div
      ref={containerRef}
      className={`game-map-canvas map-theme-${mapTheme} ${virtualMode ? "cursor-crosshair" : ""}`}
    />
  );
}
