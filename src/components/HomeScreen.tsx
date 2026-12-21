import { useState } from "react";
import { Compass, Flame, Radio, ShieldAlert, Users } from "lucide-react";
import type { GameMode } from "../shared/types.ts";

interface HomeScreenProps {
  initialNickname: string;
  initialJoinCode: string;
  gpsReady: boolean;
  permissionState: "prompt" | "granted" | "denied" | "unknown";
  gpsError: string | null;
  busy: boolean;
  error: string | null;
  onCreateRoom: (params: {
    playerName: string;
    mode: GameMode;
    durationSec: number;
    initialRadiusM: number;
  }) => void;
  onJoinRoom: (params: { roomCode: string; playerName: string }) => void;
}

export function HomeScreen({
  initialNickname,
  initialJoinCode,
  gpsReady,
  permissionState,
  gpsError,
  busy,
  error,
  onCreateRoom,
  onJoinRoom,
}: HomeScreenProps) {
  const [tab, setTab] = useState<"create" | "join">(
    initialJoinCode ? "join" : "create"
  );
  const [nickname, setNickname] = useState(initialNickname || "");
  const [joinCode, setJoinCode] = useState(initialJoinCode.toUpperCase());
  const [mode, setMode] = useState<GameMode>("swap");
  const [durationSec, setDurationSec] = useState(600);
  const [initialRadiusM, setInitialRadiusM] = useState(250);

  // Synchronous submit handlers (no async/await before geolocation call!) for iOS Safari
  const handleSubmitCreate = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateRoom({
      playerName: nickname.trim() || "ホスト",
      mode,
      durationSec,
      initialRadiusM,
    });
  };

  const handleSubmitJoin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    onJoinRoom({
      roomCode: joinCode.trim().toUpperCase(),
      playerName: nickname.trim() || "ランナー",
    });
  };

  return (
    <div className="screen-scroll home-screen">
      <div className="home-hero">
        <div className="radar-logo" aria-hidden="true">
          <div className="radar-ring r1" />
          <div className="radar-ring r2" />
          <div className="radar-ring r3" />
          <div className="radar-sweep" />
          <div className="radar-dot dot-hunter" />
          <div className="radar-dot dot-runner" />
        </div>
        <div className="brand-badge">GPS REAL-TIME TAG</div>
        <h1 className="brand-title">TAGRADAR</h1>
        <p className="brand-sub">
          街や公園がフィールドになる。定期位置バレ×エリア縮小×増え鬼×定型無線。
        </p>

        <div
          className={`gps-pill ${
            gpsReady || permissionState === "granted" ? "ok" : "warn"
          }`}
        >
          <Compass size={15} />
          <span>
            {gpsReady
              ? "GPS測位OK（現在地を自動反映）"
              : permissionState === "granted"
              ? "位置情報は許可済み（作成・参加時に自動取得）"
              : permissionState === "denied"
              ? "位置情報がブロック中（作成・参加を押すと解除手順を表示）"
              : gpsError
              ? gpsError
              : "ルーム作成・参加を押すと位置情報の許可が出ます"}
          </span>
        </div>
      </div>

      <div className="card home-card">
        <label className="field-label" htmlFor="nickname-input">
          プレイヤー名（ニックネーム）
        </label>
        <input
          id="nickname-input"
          className="text-input"
          type="text"
          maxLength={16}
          placeholder="例：ハヤト / ミオ"
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
        />

        <div className="segmented-tabs">
          <button
            type="button"
            className={`seg-btn ${tab === "create" ? "active" : ""}`}
            onClick={() => setTab("create")}
          >
            <Flame size={16} /> ルームを作成
          </button>
          <button
            type="button"
            className={`seg-btn ${tab === "join" ? "active" : ""}`}
            onClick={() => setTab("join")}
          >
            <Users size={16} /> コードで参加
          </button>
        </div>

        {tab === "create" ? (
          <form className="stack-md" onSubmit={handleSubmitCreate}>
            <div>
              <div className="field-label">ゲームモード</div>
              <div className="mode-grid three-cols">
                <button
                  type="button"
                  className={`mode-card ${mode === "swap" ? "selected" : ""}`}
                  onClick={() => setMode("swap")}
                >
                  <span className="mode-emoji">🔄</span>
                  <strong>交代鬼</strong>
                  <small>捕まると鬼が交代</small>
                </button>
                <button
                  type="button"
                  className={`mode-card ${mode === "infection" ? "selected" : ""}`}
                  onClick={() => setMode("infection")}
                >
                  <span className="mode-emoji">🔥</span>
                  <strong>増え鬼</strong>
                  <small>捕まると鬼が増える</small>
                </button>
                <button
                  type="button"
                  className={`mode-card ${mode === "normal" ? "selected" : ""}`}
                  onClick={() => setMode("normal")}
                >
                  <span className="mode-emoji">🏃</span>
                  <strong>ノーマル</strong>
                  <small>捕まると観戦</small>
                </button>
              </div>
            </div>

            <div className="quick-row">
              <div className="quick-col">
                <div className="field-label">試合時間</div>
                <div className="chip-row">
                  {[
                    { label: "3分", val: 180 },
                    { label: "5分", val: 300 },
                    { label: "10分", val: 600 },
                    { label: "15分", val: 900 },
                  ].map((opt) => (
                    <button
                      key={opt.val}
                      type="button"
                      className={`chip ${durationSec === opt.val ? "active" : ""}`}
                      onClick={() => setDurationSec(opt.val)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <div className="field-label">
                初期エリア半径: <strong>{initialRadiusM}m</strong>（ロビーで地図調整OK）
              </div>
              <input
                type="range"
                min={100}
                max={1500}
                step={50}
                value={initialRadiusM}
                onChange={(e) => setInitialRadiusM(Number(e.target.value))}
                className="range-slider"
              />
            </div>

            {error && <div className="error-box">{error}</div>}

            <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
              {busy ? "位置情報を取得して作成中..." : "ルームを作成する"}
            </button>
          </form>
        ) : (
          <form className="stack-md" onSubmit={handleSubmitJoin}>
            <div>
              <label className="field-label" htmlFor="code-input">
                6文字の招待コード
              </label>
              <input
                id="code-input"
                className="text-input code-input"
                type="text"
                maxLength={8}
                placeholder="例：H7K9P2"
                value={joinCode}
                onChange={(e) =>
                  setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))
                }
                autoCapitalize="characters"
              />
            </div>

            {error && <div className="error-box">{error}</div>}

            <button
              type="submit"
              className="btn btn-cyan btn-lg"
              disabled={busy || joinCode.trim().length < 4}
            >
              {busy ? "位置情報を取得して参加中..." : "このルームに参加する"}
            </button>
          </form>
        )}
      </div>

      <div className="feature-strip">
        <div className="feature-item">
          <Radio size={18} />
          <div>
            <strong>定期位置バレ</strong>
            <span>レーダーで逃走者を定期探知</span>
          </div>
        </div>
        <div className="feature-item">
          <ShieldAlert size={18} />
          <div>
            <strong>安全第一</strong>
            <span>公園など安全な場所で歩きスマホ注意</span>
          </div>
        </div>
      </div>
    </div>
  );
}
