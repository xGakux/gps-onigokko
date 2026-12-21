import { useCallback, useEffect, useRef, useState } from "react";
import {
  captureRunner,
  createRoom,
  joinRoom,
  loadSavedNickname,
  loadSavedSession,
  saveNickname,
  saveSession,
  sendCallout,
  sendRoomAction,
  syncRoom,
} from "./lib/api.ts";
import { playGameStart } from "./lib/sound.ts";
import { useGeolocation } from "./lib/useGeolocation.ts";
import type {
  CalloutCode,
  GameMode,
  PlayerRole,
  RoomSettings,
  SessionCredentials,
  SyncResponse,
} from "./shared/types.ts";
import { GameScreen } from "./components/GameScreen.tsx";
import { type MapTheme } from "./components/GameMap.tsx";
import { HomeScreen } from "./components/HomeScreen.tsx";
import { LobbyScreen } from "./components/LobbyScreen.tsx";
import { ResultScreen } from "./components/ResultScreen.tsx";

function getRoomCodeFromUrl(): string {
  if (typeof window === "undefined") return "";
  const params = new URLSearchParams(window.location.search);
  return (params.get("room") ?? "").trim().toUpperCase();
}

export function App() {
  const [session, setSession] = useState<SessionCredentials | null>(() =>
    loadSavedSession()
  );
  const [gpsEnabled, setGpsEnabled] = useState<boolean>(
    () => loadSavedSession() !== null
  );
  const [sync, setSync] = useState<SyncResponse | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [mapTheme, setMapTheme] = useState<MapTheme>("outdoor");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initialJoinCode] = useState<string>(() => getRoomCodeFromUrl());
  const [initialNickname] = useState<string>(() => loadSavedNickname());

  const {
    position,
    virtualMode,
    setVirtualMode,
    setVirtualCoords,
    rawGps,
    requestNow,
  } = useGeolocation(gpsEnabled);

  const geoRef = useRef(position);
  geoRef.current = position;
  const prevStatusRef = useRef<string | null>(null);
  const autoCenteredRoomRef = useRef<string | null>(null);

  const performSync = useCallback(async (creds: SessionCredentials) => {
    const g = geoRef.current;
    const data = await syncRoom(creds, {
      lat: g.lat,
      lng: g.lng,
      accuracy: g.accuracy,
      heading: g.heading,
    });
    const serverMs = new Date(data.serverTime).getTime();
    setClockOffsetMs(serverMs - Date.now());
    setSync(data);
    setError(null);

    if (prevStatusRef.current === "lobby" && data.room.status === "playing") {
      playGameStart();
    }
    prevStatusRef.current = data.room.status;
  }, []);

  // Poll sync every 1.5s while in a room
  useEffect(() => {
    if (!session) {
      setSync(null);
      prevStatusRef.current = null;
      return;
    }

    let cancelled = false;
    let timer: number | undefined;

    const loop = async () => {
      try {
        await performSync(session);
      } catch (err) {
        if (cancelled) return;
        const status = (err as Error & { status?: number }).status;
        if (status === 401 || status === 404) {
          saveSession(null);
          setSession(null);
          setSync(null);
          setError("ルームが終了したか、セッションが切れました");
          return;
        }
        setError(err instanceof Error ? err.message : "同期エラー");
      }
      if (!cancelled) {
        timer = window.setTimeout(loop, 1500);
      }
    };

    void loop();

    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [session, performSync]);

  // Auto-snap lobby center from fallback Tokyo coords to host's real GPS as soon as GPS locks
  useEffect(() => {
    if (!session || !sync) return;
    if (sync.room.status !== "lobby") return;
    if (sync.room.hostPlayerId !== sync.me.id) return;
    if (rawGps.lat === null || rawGps.lng === null) return;
    if (autoCenteredRoomRef.current === sync.room.code) return;

    const isDefaultFallback =
      Math.abs(sync.room.centerLat - 35.6717) < 0.0005 &&
      Math.abs(sync.room.centerLng - 139.6949) < 0.0005;

    if (isDefaultFallback) {
      autoCenteredRoomRef.current = sync.room.code;
      void sendRoomAction(session, {
        action: "update_settings",
        centerLat: rawGps.lat,
        centerLng: rawGps.lng,
      })
        .then(() => performSync(session))
        .catch(() => {});
    } else {
      autoCenteredRoomRef.current = sync.room.code;
    }
  }, [session, sync, rawGps.lat, rawGps.lng, performSync]);

  const handleCreateRoom = async (params: {
    playerName: string;
    mode: GameMode;
    durationSec: number;
    initialRadiusM: number;
  }) => {
    setBusy(true);
    setError(null);
    try {
      saveNickname(params.playerName);
      let lat = position.lat;
      let lng = position.lng;
      if (lat === null || lng === null) {
        const fresh = await requestNow();
        if (fresh) {
          lat = fresh.lat;
          lng = fresh.lng;
        }
      }
      setGpsEnabled(true);
      const creds = await createRoom({
        ...params,
        centerLat: lat ?? undefined,
        centerLng: lng ?? undefined,
      });
      if (lat !== null && lng !== null) {
        autoCenteredRoomRef.current = creds.roomCode;
      } else {
        autoCenteredRoomRef.current = null;
      }
      saveSession(creds);
      setSession(creds);
      if (typeof window !== "undefined") {
        window.history.replaceState({}, "", `/?room=${creds.roomCode}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "作成に失敗しました");
    } finally {
      setBusy(false);
    }
  };

  const handleJoinRoom = async (params: {
    roomCode: string;
    playerName: string;
  }) => {
    setBusy(true);
    setError(null);
    try {
      saveNickname(params.playerName);
      let lat = position.lat;
      let lng = position.lng;
      if (lat === null || lng === null) {
        const fresh = await requestNow();
        if (fresh) {
          lat = fresh.lat;
          lng = fresh.lng;
        }
      }
      setGpsEnabled(true);
      const creds = await joinRoom({
        roomCode: params.roomCode,
        playerName: params.playerName,
        lat: lat ?? undefined,
        lng: lng ?? undefined,
      });
      saveSession(creds);
      setSession(creds);
      if (typeof window !== "undefined") {
        window.history.replaceState({}, "", `/?room=${creds.roomCode}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "参加に失敗しました");
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (
    actionPayload: Parameters<typeof sendRoomAction>[1]
  ) => {
    if (!session) return null;
    setBusy(true);
    setError(null);
    try {
      const res = await sendRoomAction(session, actionPayload);
      if (actionPayload.action === "leave") {
        saveSession(null);
        setSession(null);
        setSync(null);
        if (typeof window !== "undefined") {
          window.history.replaceState({}, "", "/");
        }
      } else {
        await performSync(session);
      }
      return res;
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作に失敗しました");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMapTheme = () => {
    setMapTheme((t) => (t === "dark" ? "outdoor" : "dark"));
  };

  const handleToggleVirtualMode = () => {
    if (!virtualMode && sync && position.lat === null) {
      setVirtualCoords(sync.room.centerLat, sync.room.centerLng);
      return;
    }
    setVirtualMode((v) => !v);
  };

  const handleVirtualTap = (lat: number, lng: number) => {
    setVirtualCoords(lat, lng);
    if (session) {
      void syncRoom(session, { lat, lng, accuracy: 5, heading: null })
        .then(setSync)
        .catch(() => {});
    }
  };

  const handleCapture = async (targetPlayerId: string) => {
    if (!session) return;
    await captureRunner(session, targetPlayerId);
    await performSync(session);
  };

  const handleSendCallout = async (code: CalloutCode) => {
    if (!session) return;
    await sendCallout(session, code, {
      lat: geoRef.current.lat,
      lng: geoRef.current.lng,
    });
    await performSync(session);
  };

  if (!session) {
    return (
      <HomeScreen
        initialNickname={initialNickname}
        initialJoinCode={initialJoinCode}
        gpsReady={rawGps.lat !== null}
        gpsError={rawGps.error}
        busy={busy}
        error={error}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
      />
    );
  }

  if (!sync) {
    return (
      <div className="loading-screen">
        <div className="radar-logo sm">
          <div className="radar-ring r1" />
          <div className="radar-ring r2" />
          <div className="radar-sweep" />
        </div>
        <p>ルーム {session.roomCode} に接続中...</p>
        {error && <div className="error-box">{error}</div>}
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            saveSession(null);
            setSession(null);
          }}
        >
          トップに戻る
        </button>
      </div>
    );
  }

  if (sync.room.status === "lobby") {
    return (
      <LobbyScreen
        sync={sync}
        mapTheme={mapTheme}
        onToggleMapTheme={handleToggleMapTheme}
        gpsCoords={{ lat: rawGps.lat, lng: rawGps.lng }}
        onRequestGps={requestNow}
        busy={busy}
        error={error}
        onUpdateSettings={async (patch: Partial<RoomSettings>) => {
          if (patch.centerLat !== undefined) {
            autoCenteredRoomRef.current = sync.room.code;
          }
          await runAction({ action: "update_settings", ...patch });
        }}
        onSetRole={async (targetPlayerId: string, role: PlayerRole) => {
          await runAction({ action: "set_role", targetPlayerId, role });
        }}
        onRandomizeHunters={async (hunterCount: number) => {
          const res = await runAction({ action: "randomize_hunters", hunterCount });
          return res?.hunterNames ?? [];
        }}
        onAddBot={async (role: PlayerRole) => {
          await runAction({ action: "add_bot", role });
        }}
        onRemoveBot={async (targetPlayerId: string) => {
          await runAction({ action: "remove_bot", targetPlayerId });
        }}
        onStartGame={async () => {
          await runAction({ action: "start_game" });
        }}
        onLeave={async () => {
          await runAction({ action: "leave" });
        }}
      />
    );
  }

  if (sync.room.status === "playing") {
    return (
      <GameScreen
        sync={sync}
        clockOffsetMs={clockOffsetMs}
        mapTheme={mapTheme}
        onToggleMapTheme={handleToggleMapTheme}
        virtualMode={virtualMode}
        onToggleVirtualMode={handleToggleVirtualMode}
        onVirtualTap={handleVirtualTap}
        gpsError={position.error}
        onCapture={handleCapture}
        onSelfCapture={async () => {
          await runAction({ action: "self_capture" });
        }}
        onSendCallout={handleSendCallout}
        onEndGame={async () => {
          await runAction({ action: "end_game" });
        }}
      />
    );
  }

  return (
    <ResultScreen
      sync={sync}
      busy={busy}
      onResetLobby={async () => {
        await runAction({ action: "reset_lobby" });
      }}
      onLeave={async () => {
        await runAction({ action: "leave" });
      }}
    />
  );
}

export default App;
