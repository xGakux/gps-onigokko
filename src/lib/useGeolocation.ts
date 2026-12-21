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

export type LocationRequestResult =
  | { ok: true; lat: number; lng: number; accuracy: number | null }
  | { ok: false; reason: "denied" | "unavailable" | "timeout" | "unsupported"; message: string };

/**
 * MUST be invoked synchronously inside a user tap/click handler so iOS Safari
 * and Android Chrome always present the native location permission prompt.
 */
export function requestLocationSync(
  onResult: (res: LocationRequestResult) => void
): () => void {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    onResult({
      ok: false,
      reason: "unsupported",
      message: "このブラウザはGPS位置情報に対応していません",
    });
    return () => {};
  }

  let cancelled = false;
  const finish = (res: LocationRequestResult) => {
    if (cancelled) return;
    cancelled = true;
    onResult(res);
  };

  // Synchronous call directly in the click gesture stack (no preceding await!)
  // Give a generous 25s timeout so the user has plenty of time to tap "Allow" on the OS dialog.
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      finish({
        ok: true,
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy ?? null,
      });
    },
    (err) => {
      if (err.code === err.PERMISSION_DENIED) {
        finish({
          ok: false,
          reason: "denied",
          message: "位置情報の利用がブロックされています",
        });
        return;
      }
      // If high-accuracy timed out indoors, fall back once to Wi-Fi/cell positioning
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          finish({
            ok: true,
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy ?? null,
          });
        },
        (err2) => {
          if (err2.code === err2.PERMISSION_DENIED) {
            finish({
              ok: false,
              reason: "denied",
              message: "位置情報の利用がブロックされています",
            });
          } else if (err2.code === err2.TIMEOUT) {
            finish({
              ok: false,
              reason: "timeout",
              message: "GPS測位がタイムアウトしました（窓際や屋外でお試しください）",
            });
          } else {
            finish({
              ok: false,
              reason: "unavailable",
              message: "現在地を取得できませんでした",
            });
          }
        },
        { enableHighAccuracy: false, maximumAge: 60000, timeout: 8000 }
      );
    },
    {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 25000,
    }
  );

  return () => {
    cancelled = true;
  };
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

  // Read-only permission check (never triggers a browser prompt)
  useEffect(() => {
    if (typeof navigator === "undefined" || !("permissions" in navigator)) return;
    let mounted = true;
    let permStatus: PermissionStatus | null = null;
    const syncState = () => {
      if (!mounted || !permStatus) return;
      const st = permStatus.state;
      if (st === "granted" || st === "prompt" || st === "denied") {
        setGpsPos((prev) => ({
          ...prev,
          permissionState: st,
          error:
            st === "denied"
              ? "位置情報がブロックされています（ブラウザ設定から許可してください）"
              : st === "granted"
              ? null
              : prev.error,
        }));
      }
    };
    navigator.permissions
      .query({ name: "geolocation" })
      .then((status) => {
        permStatus = status;
        syncState();
        status.addEventListener("change", syncState);
      })
      .catch(() => {});

    return () => {
      mounted = false;
      permStatus?.removeEventListener("change", syncState);
    };
  }, []);

  // Continuous tracking only after enabled (inside a room)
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
        msg = "位置情報がブロックされています（ブラウザ設定から許可してください）";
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

    const watchId = navigator.geolocation.watchPosition(onSuccess, onError, {
      enableHighAccuracy: true,
      maximumAge: 3000,
      timeout: 15000,
    });

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [enabled, retryTick]);

  const applyManualFix = useCallback(
    (lat: number, lng: number, accuracy: number | null) => {
      setGpsPos((prev) => ({
        ...prev,
        lat,
        lng,
        accuracy,
        error: null,
        permissionState: "granted",
      }));
    },
    []
  );

  const markDenied = useCallback((msg: string) => {
    setGpsPos((prev) => ({
      ...prev,
      error: msg,
      permissionState: "denied",
    }));
  }, []);

  const requestNow = useCallback(
    () =>
      new Promise<{ lat: number; lng: number } | null>((resolve) => {
        requestLocationSync((res) => {
          if (res.ok) {
            applyManualFix(res.lat, res.lng, res.accuracy);
            resolve({ lat: res.lat, lng: res.lng });
          } else {
            if (res.reason === "denied") {
              markDenied(res.message);
            } else {
              setRetryTick((n) => n + 1);
            }
            resolve(null);
          }
        });
      }),
    [applyManualFix, markDenied]
  );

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
    applyManualFix,
    markDenied,
  };
}
