import { useCallback, useEffect, useState } from "react";

export interface GeoPosition {
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  heading: number | null;
  source: "gps" | "virtual" | "none";
  error: string | null;
  permissionState: "prompt" | "granted" | "denied" | "unknown";
}

export function useGeolocation(enabled: boolean) {
  const [virtualMode, setVirtualMode] = useState(false);
  const [virtualPos, setVirtualPos] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [gpsPos, setGpsPos] = useState<{
    lat: number | null;
    lng: number | null;
    accuracy: number | null;
    heading: number | null;
    error: string | null;
    permissionState: "prompt" | "granted" | "denied" | "unknown";
  }>({
    lat: null,
    lng: null,
    accuracy: null,
    heading: null,
    error: null,
    permissionState: "unknown",
  });

  useEffect(() => {
    if (!enabled) return;
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGpsPos((prev) => ({
        ...prev,
        error: "このブラウザはGPS位置情報に対応していません（仮想GPSモードを利用できます）",
        permissionState: "denied",
      }));
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsPos({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy ?? null,
          heading:
            typeof pos.coords.heading === "number" && !Number.isNaN(pos.coords.heading)
              ? pos.coords.heading
              : null,
          error: null,
          permissionState: "granted",
        });
      },
      (err) => {
        let msg = "GPSを取得できませんでした";
        if (err.code === err.PERMISSION_DENIED) {
          msg = "位置情報の許可が拒否されました（設定から許可するか仮想GPSを使用）";
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          msg = "GPS電波を受信できません（屋外または仮想GPSモードをお試しください）";
        } else if (err.code === err.TIMEOUT) {
          msg = "GPS測位がタイムアウトしました。再試行中...";
        }
        setGpsPos((prev) => ({
          ...prev,
          error: msg,
          permissionState: err.code === err.PERMISSION_DENIED ? "denied" : prev.permissionState,
        }));
      },
      {
        enableHighAccuracy: true,
        maximumAge: 2000,
        timeout: 12000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [enabled]);

  const setVirtualCoords = useCallback((lat: number, lng: number) => {
    setVirtualPos({ lat, lng });
    setVirtualMode(true);
  }, []);

  const position: GeoPosition =
    virtualMode && virtualPos
      ? {
          lat: virtualPos.lat,
          lng: virtualPos.lng,
          accuracy: 5,
          heading: null,
          source: "virtual",
          error: null,
          permissionState: gpsPos.permissionState,
        }
      : {
          lat: gpsPos.lat,
          lng: gpsPos.lng,
          accuracy: gpsPos.accuracy,
          heading: gpsPos.heading,
          source: gpsPos.lat !== null ? "gps" : "none",
          error: gpsPos.error,
          permissionState: gpsPos.permissionState,
        };

  return {
    position,
    virtualMode,
    setVirtualMode,
    setVirtualCoords,
    rawGps: gpsPos,
  };
}
