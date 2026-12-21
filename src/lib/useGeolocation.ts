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

/**
 * Trigger a fresh one-shot geolocation fix (works best inside a user tap on iOS Safari / Android Chrome).
 */
export function requestCurrentLocation(
  timeoutMs = 6000
): Promise<{ lat: number; lng: number; accuracy: number | null } | null> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (
      val: { lat: number; lng: number; accuracy: number | null } | null
    ) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const fallbackTimer = window.setTimeout(() => finish(null), timeoutMs + 500);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        window.clearTimeout(fallbackTimer);
        finish({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy ?? null,
        });
      },
      () => {
        // Retry once with lower accuracy (Wi-Fi/cell) in case high-accuracy GPS timed out indoors
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            window.clearTimeout(fallbackTimer);
            finish({
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              accuracy: pos.coords.accuracy ?? null,
            });
          },
          () => {
            window.clearTimeout(fallbackTimer);
            finish(null);
          },
          { enableHighAccuracy: false, maximumAge: 120000, timeout: 3000 }
        );
      },
      {
        enableHighAccuracy: true,
        maximumAge: 30000,
        timeout: timeoutMs,
      }
    );
  });
}

export function useGeolocation(enabled: boolean) {
  const [virtualMode, setVirtualMode] = useState(false);
  const [virtualPos, setVirtualPos] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [retryTick, setRetryTick] = useState(0);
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
        error:
          "このブラウザはGPS位置情報に対応していません（仮想GPSモードを利用できます）",
        permissionState: "denied",
      }));
      return;
    }

    const onSuccess = (pos: GeolocationPosition) => {
      setGpsPos({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy ?? null,
        heading:
          typeof pos.coords.heading === "number" &&
          !Number.isNaN(pos.coords.heading)
            ? pos.coords.heading
            : null,
        error: null,
        permissionState: "granted",
      });
    };

    const onError = (err: GeolocationPositionError) => {
      let msg = "GPSを取得できませんでした";
      if (err.code === err.PERMISSION_DENIED) {
        msg = "位置情報の許可が必要です（ブラウザ設定で位置情報を許可してください）";
      } else if (err.code === err.POSITION_UNAVAILABLE) {
        msg = "GPS電波を受信できません（屋外または仮想GPSモードをお試しください）";
      } else if (err.code === err.TIMEOUT) {
        msg = "GPS測位がタイムアウトしました。再試行中...";
      }
      setGpsPos((prev) => ({
        ...prev,
        error: msg,
        permissionState:
          err.code === err.PERMISSION_DENIED ? "denied" : prev.permissionState,
      }));
    };

    // Quick initial fix (allows cached/network position first for instant map centering)
    navigator.geolocation.getCurrentPosition(onSuccess, () => {}, {
      enableHighAccuracy: false,
      maximumAge: 60000,
      timeout: 5000,
    });

    const watchId = navigator.geolocation.watchPosition(onSuccess, onError, {
      enableHighAccuracy: true,
      maximumAge: 3000,
      timeout: 15000,
    });

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [enabled, retryTick]);

  const requestNow = useCallback(async () => {
    const fix = await requestCurrentLocation(6000);
    if (fix) {
      setGpsPos((prev) => ({
        ...prev,
        lat: fix.lat,
        lng: fix.lng,
        accuracy: fix.accuracy,
        error: null,
        permissionState: "granted",
      }));
    } else {
      setRetryTick((n) => n + 1);
    }
    return fix;
  }, []);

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
    requestNow,
  };
}
