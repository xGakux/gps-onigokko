import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  Bot,
  Check,
  Copy,
  Crosshair,
  Dices,
  LogOut,
  Map as MapIcon,
  Play,
  QrCode,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { distanceMeters } from "../shared/geo.ts";
import type {
  PlayerRole,
  RoomSettings,
  SyncResponse,
} from "../shared/types.ts";
import { GameMap, type MapTheme } from "./GameMap.tsx";

interface LobbyScreenProps {
  sync: SyncResponse;
  mapTheme: MapTheme;
  onToggleMapTheme: () => void;
  gpsCoords: { lat: number | null; lng: number | null };
  onRequestGps: () => Promise<{ lat: number; lng: number } | null>;
  busy: boolean;
  error: string | null;
  onUpdateSettings: (patch: Partial<RoomSettings>) => Promise<void>;
  onSetRole: (targetPlayerId: string, role: PlayerRole) => Promise<void>;
  onRandomizeHunters: (hunterCount: number) => Promise<string[]>;
  onAddBot: (role: PlayerRole) => Promise<void>;
  onRemoveBot: (botId: string) => Promise<void>;
  onStartGame: () => Promise<void>;
  onLeave: () => Promise<void>;
}

export function LobbyScreen({
  sync,
  mapTheme,
  onToggleMapTheme,
  gpsCoords,
  onRequestGps,
  busy,
  error,
  onUpdateSettings,
  onSetRole,
  onRandomizeHunters,
  onAddBot,
  onRemoveBot,
  onStartGame,
  onLeave,
}: LobbyScreenProps) {
  const { room, me, players, radar } = sync;
  const isHost = room.hostPlayerId === me.id;

  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [showSettings, setShowSettings] = useState(true);
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [randomHunterCount, setRandomHunterCount] = useState(1);
  const [randomResultText, setRandomResultText] = useState<string | null>(null);

  const inviteUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/?room=${room.code}`
      : `/?room=${room.code}`;

  useEffect(() => {
    if (!showQr) return;
    QRCode.toDataURL(inviteUrl, {
      width: 240,
      margin: 2,
      color: { dark: "#090d14", light: "#ffffff" },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(""));
  }, [showQr, inviteUrl]);

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback
      setCopied(false);
    }
  };

  const huntersCount = players.filter((p) => p.role === "hunter").length;
  const runnersCount = players.filter((p) => p.role === "runner").length;
  const canStart = huntersCount > 0 && runnersCount > 0;

  return (
    <div className="screen-scroll lobby-screen">
      <header className="top-bar">
        <div>
          <span className="eyebrow">ROOM CODE</span>
          <div className="room-code-display">{room.code}</div>
        </div>
        <div className="top-bar-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={handleCopyInvite}
            title="招待リンクをコピー"
          >
            {copied ? <Check size={18} /> : <Copy size={18} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowQr(true)}
            title="QRコードを表示"
          >
            <QrCode size={18} />
          </button>
          <button
            type="button"
            className="icon-btn danger"
            onClick={onLeave}
            title="ルームを退出"
          >
            <LogOut size={18} />
          </button>
        </div>
      </header>

      {copied && (
        <div className="inline-toast">招待リンクをコピーしました！LINE等で共有できます</div>
      )}

      {/* Interactive Zone Preview Map */}
      <section className="card lobby-map-card">
        <div className="section-head">
          <div>
            <strong>プレイエリア設定</strong>
            <small>
              {isHost
                ? "地図をタップしてエリア中心を移動できます"
                : "緑：初期エリア / 黄破線：最終縮小エリア"}
            </small>
          </div>
          <div className="mini-actions">
            <button
              type="button"
              className="mini-btn"
              onClick={onToggleMapTheme}
              title="地図スタイル切替"
            >
              <MapIcon size={14} /> {mapTheme === "dark" ? "標準" : "ダーク"}
            </button>
            {isHost && (
              <button
                type="button"
                className="mini-btn"
                onClick={async () => {
                  let lat = gpsCoords.lat;
                  let lng = gpsCoords.lng;
                  if (lat === null || lng === null) {
                    const fix = await onRequestGps();
                    if (fix) {
                      lat = fix.lat;
                      lng = fix.lng;
                    }
                  }
                  if (lat !== null && lng !== null) {
                    await onUpdateSettings({
                      centerLat: lat,
                      centerLng: lng,
                    });
                    setRecenterSignal((n) => n + 1);
                  }
                }}
              >
                <Crosshair size={14} /> 現在地へ
              </button>
            )}
          </div>
        </div>
        <div className="lobby-map-wrap">
          <GameMap
            mode="lobby"
            room={room}
            radar={radar}
            me={me}
            players={players}
            callouts={[]}
            mapTheme={mapTheme}
            virtualMode={false}
            recenterSignal={recenterSignal}
            onMapTap={
              isHost
                ? (lat, lng) => {
                    void onUpdateSettings({ centerLat: lat, centerLng: lng });
                  }
                : undefined
            }
          />
        </div>
        <div className="zone-meta">
          <span>初期半径: {room.initialRadiusM}m</span>
          <span>最終縮小: {room.minRadiusM}m</span>
          <span>捕獲距離: {room.captureRadiusM}m</span>
        </div>
        {gpsCoords.lat !== null && gpsCoords.lng !== null && (() => {
          const dist = Math.round(
            distanceMeters(
              gpsCoords.lat,
              gpsCoords.lng,
              room.centerLat,
              room.centerLng
            )
          );
          const inside = dist <= room.initialRadiusM;
          return (
            <div
              className="zone-meta"
              style={{
                marginTop: 6,
                color: inside ? "#6ee7b7" : "#fcd34d",
              }}
            >
              <span>
                {inside
                  ? `✅ あなたの現在地はエリア内です（中心から ${dist}m）`
                  : `📍 中心から ${dist}m（現在地を含むよう自動調整されます）`}
              </span>
            </div>
          );
        })()}
      </section>

      {/* Player Roster & Role Toggle */}
      <section className="card">
        <div className="section-head">
          <div>
            <strong>参加者 ({players.length}人)</strong>
            <small>
              👹 鬼 {huntersCount}人 / 🏃 逃走者 {runnersCount}人（ボタンで手動切替OK）
            </small>
          </div>
          {isHost && (
            <div className="mini-actions">
              <button
                type="button"
                className="mini-btn cyan"
                disabled={busy}
                onClick={() => void onAddBot("runner")}
              >
                <Bot size={14} /> +逃走ボット
              </button>
              <button
                type="button"
                className="mini-btn crimson"
                disabled={busy}
                onClick={() => void onAddBot("hunter")}
              >
                <Bot size={14} /> +鬼ボット
              </button>
            </div>
          )}
        </div>

        {isHost && (
          <div className="random-oni-bar">
            <div className="random-oni-counts">
              <span className="muted">鬼の人数</span>
              {[1, 2, 3].map((cnt) => {
                const disabledCount = players.length >= 2 && cnt >= players.length;
                return (
                  <button
                    key={cnt}
                    type="button"
                    disabled={disabledCount}
                    className={`chip sm ${randomHunterCount === cnt ? "active" : ""}`}
                    onClick={() => setRandomHunterCount(cnt)}
                  >
                    {cnt}人
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="btn-random-oni"
              disabled={busy || players.length < 2}
              onClick={async () => {
                const safeCount = Math.min(
                  randomHunterCount,
                  Math.max(1, players.length - 1)
                );
                const chosen = await onRandomizeHunters(safeCount);
                if (chosen.length > 0) {
                  setRandomResultText(`🎲 鬼が決定しました：${chosen.join("・")}`);
                  window.setTimeout(() => setRandomResultText(null), 4500);
                }
              }}
            >
              <Dices size={16} /> 鬼をランダム決定
            </button>
          </div>
        )}

        {randomResultText && (
          <div className="inline-toast random-toast">{randomResultText}</div>
        )}

        <div className="player-list">
          {players.map((p) => {
            const canToggle = isHost || p.id === me.id;
            return (
              <div key={p.id} className="player-row">
                <div className="player-info">
                  <span className={`role-dot ${p.role}`} />
                  <div>
                    <div className="player-name">
                      {p.name}
                      {p.id === room.hostPlayerId && (
                        <span className="tag host">HOST</span>
                      )}
                      {p.id === me.id && <span className="tag me">YOU</span>}
                      {p.isBot && <span className="tag bot">BOT</span>}
                    </div>
                  </div>
                </div>
                <div className="player-controls">
                  <button
                    type="button"
                    className={`role-pill ${p.role}`}
                    disabled={!canToggle || busy}
                    onClick={() =>
                      void onSetRole(
                        p.id,
                        p.role === "hunter" ? "runner" : "hunter"
                      )
                    }
                  >
                    {p.role === "hunter" ? "👹 鬼" : "🏃 逃走者"}
                  </button>
                  {isHost && p.isBot && (
                    <button
                      type="button"
                      className="icon-btn sm"
                      onClick={() => void onRemoveBot(p.id)}
                      title="ボットを削除"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Rule Customization */}
      <section className="card">
        <button
          type="button"
          className="collapse-head"
          onClick={() => setShowSettings((v) => !v)}
        >
          <span className="collapse-title">
            <Settings size={16} /> ルール設定（
            {room.mode === "swap"
              ? "交代鬼"
              : room.mode === "infection"
              ? "増え鬼"
              : "ノーマル"}
            {" / "}
            {Math.round(room.durationSec / 60)}分）
          </span>
          <span className="muted">{showSettings ? "閉じる" : "開く"}</span>
        </button>

        {showSettings && (
          <div className="settings-body">
            <div className="setting-row">
              <span>ルールモード</span>
              <div className="chip-row">
                <button
                  type="button"
                  disabled={!isHost}
                  className={`chip ${room.mode === "swap" ? "active" : ""}`}
                  onClick={() => void onUpdateSettings({ mode: "swap" })}
                >
                  🔄 交代鬼
                </button>
                <button
                  type="button"
                  disabled={!isHost}
                  className={`chip ${room.mode === "infection" ? "active" : ""}`}
                  onClick={() => void onUpdateSettings({ mode: "infection" })}
                >
                  🔥 増え鬼
                </button>
                <button
                  type="button"
                  disabled={!isHost}
                  className={`chip ${room.mode === "normal" ? "active" : ""}`}
                  onClick={() => void onUpdateSettings({ mode: "normal" })}
                >
                  🏃 ノーマル
                </button>
              </div>
            </div>

            <div className="setting-row">
              <span>試合時間</span>
              <div className="chip-row">
                {[180, 300, 600, 900, 1800].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    disabled={!isHost}
                    className={`chip ${room.durationSec === sec ? "active" : ""}`}
                    onClick={() => void onUpdateSettings({ durationSec: sec })}
                  >
                    {sec / 60}分
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <span>初期エリア半径: <strong>{room.initialRadiusM}m</strong></span>
              <input
                type="range"
                min={100}
                max={2000}
                step={50}
                disabled={!isHost}
                value={room.initialRadiusM}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  void onUpdateSettings({
                    initialRadiusM: val,
                    minRadiusM: Math.min(room.minRadiusM, Math.max(30, val - 50)),
                  });
                }}
                className="range-slider"
              />
            </div>

            <div className="setting-row">
              <span>最終縮小半径: <strong>{room.minRadiusM}m</strong></span>
              <input
                type="range"
                min={25}
                max={Math.max(50, room.initialRadiusM - 25)}
                step={10}
                disabled={!isHost}
                value={room.minRadiusM}
                onChange={(e) =>
                  void onUpdateSettings({ minRadiusM: Number(e.target.value) })
                }
                className="range-slider"
              />
            </div>

            <div className="setting-row">
              <span>エリア縮小開始</span>
              <div className="chip-row">
                {[
                  { label: "30秒後", val: 30 },
                  { label: "1分後", val: 60 },
                  { label: "2分後", val: 120 },
                  { label: "3分後", val: 180 },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    disabled={!isHost}
                    className={`chip ${room.shrinkStartSec === opt.val ? "active" : ""}`}
                    onClick={() => void onUpdateSettings({ shrinkStartSec: opt.val })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <span>位置バレ間隔</span>
              <div className="chip-row">
                {[20, 30, 45, 60, 90].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    disabled={!isHost}
                    className={`chip ${room.revealIntervalSec === sec ? "active" : ""}`}
                    onClick={() =>
                      void onUpdateSettings({ revealIntervalSec: sec })
                    }
                  >
                    {sec}秒
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <span>位置バレ公開時間</span>
              <div className="chip-row">
                {[5, 10, 15].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    disabled={!isHost}
                    className={`chip ${room.revealDurationSec === sec ? "active" : ""}`}
                    onClick={() =>
                      void onUpdateSettings({ revealDurationSec: sec })
                    }
                  >
                    {sec}秒間
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <span>
                捕獲可能距離（GPS判定）
                <small style={{ marginLeft: 6, opacity: 0.8 }}>
                  目安: 公園30m / 街中40〜50m / 室内80m
                </small>
              </span>
              <div className="chip-row">
                {[20, 30, 40, 50, 80].map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={!isHost}
                    className={`chip ${room.captureRadiusM === m ? "active" : ""}`}
                    onClick={() => void onUpdateSettings({ captureRadiusM: m })}
                  >
                    {m}m
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <span>逃走猶予時間（開始直後）</span>
              <div className="chip-row">
                {[0, 15, 30].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    disabled={!isHost}
                    className={`chip ${room.headStartSec === sec ? "active" : ""}`}
                    onClick={() => void onUpdateSettings({ headStartSec: sec })}
                  >
                    {sec === 0 ? "なし" : `${sec}秒`}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {error && <div className="error-box">{error}</div>}

      <div className="sticky-footer">
        {isHost ? (
          <button
            type="button"
            className="btn btn-primary btn-lg"
            disabled={!canStart || busy}
            onClick={() => void onStartGame()}
          >
            <Play size={18} />
            {canStart
              ? "ゲーム開始！"
              : "鬼と逃走者をそれぞれ1人以上にしてください"}
          </button>
        ) : (
          <div className="waiting-pill">ホストが試合を開始するのを待っています...</div>
        )}
      </div>

      {showQr && (
        <div className="modal-backdrop" onClick={() => setShowQr(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <strong>QRコードで招待</strong>
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => setShowQr(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="qr-box">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="ルーム招待QRコード" />
              ) : (
                <div>生成中...</div>
              )}
            </div>
            <div className="qr-code-text">{room.code}</div>
            <p className="muted center">
              スマホのカメラで読み取るとそのまま参加画面が開きます
            </p>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleCopyInvite}
            >
              <Copy size={16} /> リンクをコピー
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
