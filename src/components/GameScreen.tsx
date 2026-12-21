import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Crosshair,
  Gamepad2,
  LogOut,
  Map as MapIcon,
  MessageSquare,
  OctagonX,
  Radio,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { getPresetsForRole } from "../shared/callouts.ts";
import { computeRadarState, formatTimeMMSS } from "../shared/geo.ts";
import type { CalloutCode, CalloutItem, SyncResponse } from "../shared/types.ts";
import {
  playCaptureAlert,
  playRadioChime,
  playRevealPing,
  playZoneWarning,
  setMuted,
} from "../lib/sound.ts";
import { GameMap, type MapTheme } from "./GameMap.tsx";

interface GameScreenProps {
  sync: SyncResponse;
  clockOffsetMs: number;
  mapTheme: MapTheme;
  onToggleMapTheme: () => void;
  virtualMode: boolean;
  onToggleVirtualMode: () => void;
  onVirtualTap: (lat: number, lng: number) => void;
  gpsError: string | null;
  onCapture: (targetPlayerId: string) => Promise<void>;
  onSelfCapture: () => Promise<void>;
  onSendCallout: (code: CalloutCode) => Promise<void>;
  onEndGame: () => Promise<void>;
  onLeave: () => Promise<void>;
}

export function GameScreen({
  sync,
  clockOffsetMs,
  mapTheme,
  onToggleMapTheme,
  virtualMode,
  onToggleVirtualMode,
  onVirtualTap,
  gpsError,
  onCapture,
  onSelfCapture,
  onSendCallout,
  onEndGame,
  onLeave,
}: GameScreenProps) {
  const { room, me, players, callouts, nearestHunterM, nearestRunnerM } = sync;
  const isHost = room.hostPlayerId === me.id;

  const [nowMs, setNowMs] = useState(() => Date.now() + clockOffsetMs);
  const [muted, setMutedState] = useState(false);
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [calloutCooldown, setCalloutCooldown] = useState(false);
  const [capturingId, setCapturingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [activeToast, setActiveToast] = useState<CalloutItem | null>(null);

  const prevRevealRef = useRef(false);
  const prevOutOfZoneRef = useRef(false);
  const lastCalloutIdRef = useRef<number>(
    callouts.length > 0 ? callouts[callouts.length - 1].id : 0
  );

  // Smooth local HUD tick (250ms)
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now() + clockOffsetMs);
    }, 250);
    return () => window.clearInterval(id);
  }, [clockOffsetMs]);

  const liveRadar = useMemo(
    () => computeRadarState(room, nowMs),
    [room, nowMs]
  );

  // Trigger reveal sonar sound
  useEffect(() => {
    if (liveRadar.isRevealActive && !prevRevealRef.current) {
      playRevealPing();
    }
    prevRevealRef.current = liveRadar.isRevealActive;
  }, [liveRadar.isRevealActive]);

  // Trigger out-of-zone warning sound
  useEffect(() => {
    if (me.outOfZone && !prevOutOfZoneRef.current) {
      playZoneWarning();
    }
    prevOutOfZoneRef.current = me.outOfZone;
  }, [me.outOfZone]);

  // Detect new callouts / capture broadcasts for toast & sound
  useEffect(() => {
    if (callouts.length === 0) return;
    const newest = callouts[callouts.length - 1];
    if (newest.id > lastCalloutIdRef.current) {
      lastCalloutIdRef.current = newest.id;
      setActiveToast(newest);
      if (newest.kind === "capture") {
        playCaptureAlert();
      } else if (newest.kind === "callout" && newest.playerId !== me.id) {
        playRadioChime();
      }
      const timer = window.setTimeout(() => {
        setActiveToast((curr) => (curr?.id === newest.id ? null : curr));
      }, 3500);
      return () => window.clearTimeout(timer);
    }
  }, [callouts, me.id]);

  // Auto-clear action error after 3.5s so it doesn't linger over the map
  useEffect(() => {
    if (!actionError) return;
    const t = window.setTimeout(() => setActionError(null), 3500);
    return () => window.clearTimeout(t);
  }, [actionError]);

  const aliveHunters = players.filter(
    (p) => p.role === "hunter" && p.status === "alive"
  ).length;
  const aliveRunners = players.filter(
    (p) => p.role === "runner" && p.status === "alive"
  ).length;

  const capturableTargets = players.filter(
    (p) =>
      p.canCapture &&
      (p.distanceFromMeM === null || p.distanceFromMeM <= room.captureRadiusM)
  );
  const presets = getPresetsForRole(me.role);

  const handleToggleMute = () => {
    const next = !muted;
    setMutedState(next);
    setMuted(next);
  };

  const handlePressCallout = async (code: CalloutCode) => {
    if (calloutCooldown) return;
    setCalloutCooldown(true);
    setActionError(null);
    try {
      await onSendCallout(code);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "送信失敗");
    } finally {
      window.setTimeout(() => setCalloutCooldown(false), 2000);
    }
  };

  const handlePressCapture = async (targetId: string) => {
    if (capturingId) return;
    setCapturingId(targetId);
    setActionError(null);
    try {
      await onCapture(targetId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "確保に失敗しました");
    } finally {
      setCapturingId(null);
    }
  };

  const modeLabel =
    room.mode === "swap"
      ? "交代鬼"
      : room.mode === "infection"
      ? "増え鬼"
      : "ノーマル";

  // Show at most ONE compact notification banner at a time so the map stays unobstructed
  const singleBanner = (() => {
    if (actionError) {
      return {
        kind: "danger" as const,
        text: actionError,
        onDismiss: () => setActionError(null),
      };
    }
    if (me.outOfZone && me.status === "alive") {
      return {
        kind: "danger" as const,
        text:
          me.role === "runner"
            ? "⚠️ エリア外！安全エリアに戻ってください（鬼に公開中）"
            : "⚠️ エリア外です！安全エリアに戻ってください",
        onDismiss: undefined,
      };
    }
    if (activeToast) {
      return {
        kind: activeToast.kind === "capture" ? ("capture" as const) : ("toast" as const),
        text:
          activeToast.kind === "capture"
            ? activeToast.message
            : `[無線] ${activeToast.playerName}: ${activeToast.message}`,
        onDismiss: () => setActiveToast(null),
      };
    }
    if (virtualMode) {
      return {
        kind: "virtual" as const,
        text: "🎮 仮想GPS中：地図タップで移動",
        onDismiss: undefined,
      };
    }
    if (gpsError) {
      return {
        kind: "warn" as const,
        text: gpsError,
        onDismiss: undefined,
      };
    }
    return null;
  })();

  const captureCooldownSec = me.captureCooldownSec ?? 0;

  return (
    <div className="game-screen">
      {/* Fullscreen Tactical Map */}
      <GameMap
        mode="game"
        room={room}
        radar={liveRadar}
        me={me}
        players={players}
        callouts={callouts}
        mapTheme={mapTheme}
        virtualMode={virtualMode}
        recenterSignal={recenterSignal}
        onMapTap={virtualMode ? onVirtualTap : undefined}
      />

      {/* Compact Top HUD Overlay (single card + at most 1 notification line) */}
      <div className="hud-top">
        <div
          className={`hud-compact-card ${
            liveRadar.inHeadStart
              ? "headstart"
              : liveRadar.isRevealActive
              ? "revealing"
              : ""
          }`}
        >
          <div className="hud-main-row">
            <div className={`role-chip ${me.status === "captured" ? "captured" : me.role}`}>
              {me.status === "captured"
                ? "👻 観戦"
                : me.role === "hunter"
                ? "👹 鬼"
                : "🏃 逃走"}
            </div>

            <div className="hud-timer">
              <span className="timer-value">
                {formatTimeMMSS(liveRadar.remainingSec)}
              </span>
              <span className="timer-sub">{modeLabel}</span>
            </div>

            <div className="hud-counts">
              {!liveRadar.inHeadStart &&
                me.status === "alive" &&
                me.role === "runner" &&
                nearestHunterM !== null && (
                  <span className="cnt danger-pill">💓{nearestHunterM}m</span>
                )}
              <span className="cnt hunter">👹{aliveHunters}</span>
              <span className="cnt runner">🏃{aliveRunners}</span>
              {isHost ? (
                <button
                  type="button"
                  className="btn-force-end"
                  onClick={() => {
                    if (window.confirm("試合を強制終了してリザルト画面へ進みますか？")) {
                      void onEndGame();
                    }
                  }}
                >
                  <OctagonX size={13} /> 強制終了
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-force-end muted-end"
                  onClick={() => {
                    if (window.confirm("試合から退出してトップ画面に戻りますか？")) {
                      void onLeave();
                    }
                  }}
                >
                  <LogOut size={12} /> 退出
                </button>
              )}
            </div>
          </div>

          <div className="radar-strip-row compact">
            <div className="radar-status-text">
              <Radio size={13} className={liveRadar.isRevealActive ? "spin-pulse" : ""} />
              {liveRadar.inHeadStart ? (
                <span>逃走猶予 残り {Math.ceil(liveRadar.headStartRemainingSec)}秒</span>
              ) : liveRadar.isRevealActive ? (
                <strong>位置バレ中 残り {Math.ceil(liveRadar.revealRemainingSec)}秒</strong>
              ) : (
                <span>
                  位置バレまで <strong>{Math.ceil(liveRadar.nextRevealInSec)}秒</strong>
                </span>
              )}
            </div>

            <div className={`zone-badge ${liveRadar.isShrinking ? "shrinking" : ""}`}>
              {liveRadar.isShrinking
                ? `縮小 ${liveRadar.currentRadiusM}m`
                : `範囲 ${liveRadar.currentRadiusM}m`}
            </div>
          </div>

          <div className="radar-bar-track">
            <div
              className="radar-bar-fill"
              style={{
                width: `${Math.round(
                  (liveRadar.isRevealActive
                    ? liveRadar.revealRemainingSec / Math.max(1, room.revealDurationSec)
                    : liveRadar.revealProgress) * 100
                )}%`,
              }}
            />
          </div>
        </div>

        {/* Single-slot compact notification (never stacks over map; tap to dismiss) */}
        {singleBanner && (
          <div
            className={`hud-single-banner ${singleBanner.kind}`}
            onClick={singleBanner.onDismiss}
          >
            {singleBanner.kind === "danger" && <AlertTriangle size={14} />}
            {singleBanner.kind === "virtual" && <Gamepad2 size={14} />}
            <span className="banner-text">{singleBanner.text}</span>
            {singleBanner.onDismiss && <X size={13} className="banner-close" />}
          </div>
        )}
      </div>

      {/* Right Floating Map Controls */}
      <div className="map-fab-stack">
        <button
          type="button"
          className="fab-btn"
          onClick={() => setRecenterSignal((n) => n + 1)}
          title="現在地へ移動"
        >
          <Crosshair size={19} />
        </button>
        <button
          type="button"
          className={`fab-btn ${virtualMode ? "active-amber" : ""}`}
          onClick={onToggleVirtualMode}
          title="仮想GPSモード（地図タップで移動）"
        >
          <Gamepad2 size={19} />
        </button>
        <button
          type="button"
          className="fab-btn"
          onClick={onToggleMapTheme}
          title="ダーク／標準地図切替"
        >
          <MapIcon size={19} />
        </button>
        <button
          type="button"
          className="fab-btn"
          onClick={handleToggleMute}
          title="サウンド切替"
        >
          {muted ? <VolumeX size={19} /> : <Volume2 size={19} />}
        </button>
        <button
          type="button"
          className={`fab-btn ${showLog ? "active-cyan" : ""}`}
          onClick={() => setShowLog((v) => !v)}
          title="無線ログ"
        >
          <MessageSquare size={19} />
        </button>
      </div>

      {/* Radio Log Drawer */}
      {showLog && (
        <div className="radio-drawer">
          <div className="radio-drawer-head">
            <strong>📡 無線・イベントログ</strong>
            <button
              type="button"
              className="icon-btn sm"
              onClick={() => setShowLog(false)}
            >
              <X size={15} />
            </button>
          </div>
          <div className="radio-drawer-list">
            {callouts.length === 0 ? (
              <div className="muted">まだメッセージはありません</div>
            ) : (
              [...callouts].reverse().map((c) => (
                <div key={c.id} className={`log-item ${c.kind}`}>
                  <span className="log-sender">{c.playerName}</span>
                  <span className="log-msg">{c.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Bottom One-Thumb Action Dock */}
      <div className="hud-bottom">
        {/* Always-visible Capture Dock for Hunters */}
        {me.role === "hunter" && me.status === "alive" && (
          <div className="capture-stack">
            {capturableTargets.length > 0 ? (
              capturableTargets.map((target) => (
                <button
                  key={target.id}
                  type="button"
                  className="btn-capture-pulse"
                  disabled={capturingId === target.id}
                  onClick={() => void handlePressCapture(target.id)}
                >
                  <span className="capture-main">
                    🚨 確保する！ {target.name}
                  </span>
                  <span className="capture-dist">
                    約{target.distanceFromMeM ?? 0}m / 設定{room.captureRadiusM}m
                  </span>
                </button>
              ))
            ) : (
              <button
                type="button"
                className="btn-capture-standby"
                disabled
              >
                <span className="capture-standby-main">
                  {liveRadar.inHeadStart
                    ? `⏳ 逃走猶予中（あと ${Math.ceil(liveRadar.headStartRemainingSec)}秒 で確保解禁）`
                    : captureCooldownSec > 0
                    ? `⏳ 交代クールタイム（あと ${captureCooldownSec}秒 でタッチ可能）`
                    : `🎯 確保（逃走者の ${room.captureRadiusM}m 以内で有効）`}
                </span>
                {!liveRadar.inHeadStart &&
                  captureCooldownSec === 0 &&
                  nearestRunnerM !== null && (
                    <span className="capture-dist">最寄り 約{nearestRunnerM}m</span>
                  )}
              </button>
            )}
          </div>
        )}

        {/* Runner Self-Report Captured Button (useful if physically tagged during GPS drift) */}
        {me.role === "runner" && me.status === "alive" && !liveRadar.inHeadStart && (
          <div className="capture-stack">
            <button
              type="button"
              className="btn-self-captured"
              disabled={capturingId === "self"}
              onClick={async () => {
                if (
                  !window.confirm(
                    room.mode === "swap"
                      ? "鬼に捕まりましたか？（鬼と交代して自分が新しい鬼になります）"
                      : room.mode === "infection"
                      ? "鬼に捕まりましたか？（増え鬼モードのため鬼チームに切り替わります）"
                      : "鬼に捕まりましたか？（観戦モードに切り替わります）"
                  )
                ) {
                  return;
                }
                setCapturingId("self");
                setActionError(null);
                try {
                  await onSelfCapture();
                } catch (err) {
                  setActionError(
                    err instanceof Error ? err.message : "処理に失敗しました"
                  );
                } finally {
                  setCapturingId(null);
                }
              }}
            >
              🏳️ 鬼に捕まった（自己申告）
            </button>
          </div>
        )}

        {/* Preset Team Radio Callout Bar */}
        {me.status === "alive" && (
          <div className="callout-bar">
            {presets.map((p) => (
              <button
                key={p.code}
                type="button"
                className={`callout-btn ${me.role}`}
                disabled={calloutCooldown}
                onClick={() => void handlePressCallout(p.code)}
              >
                <span className="callout-emoji">{p.emoji}</span>
                <span className="callout-label">{p.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
