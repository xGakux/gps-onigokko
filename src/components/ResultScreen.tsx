import { LogOut, RotateCcw, Trophy } from "lucide-react";
import { formatDistance } from "../shared/geo.ts";
import type { SyncResponse } from "../shared/types.ts";

interface ResultScreenProps {
  sync: SyncResponse;
  busy: boolean;
  onResetLobby: () => Promise<void>;
  onLeave: () => Promise<void>;
}

export function ResultScreen({
  sync,
  busy,
  onResetLobby,
  onLeave,
}: ResultScreenProps) {
  const { room, me, players } = sync;
  const isHost = room.hostPlayerId === me.id;
  const huntersWon = room.winner === "hunters";
  const isSwapMode = room.mode === "swap";
  const finalHunters = players.filter((p) => p.role === "hunter");

  const sortedPlayers = [...players].sort((a, b) => {
    if (b.capturesCount !== a.capturesCount) {
      return b.capturesCount - a.capturesCount;
    }
    return b.distanceM - a.distanceM;
  });

  const totalCaptures = players.reduce((sum, p) => sum + p.capturesCount, 0);
  const survivedRunners = players.filter(
    (p) => p.role === "runner" && p.status === "alive"
  ).length;

  return (
    <div className="screen-scroll result-screen">
      <div className={`victory-banner ${huntersWon ? "hunters" : "runners"}`}>
        <Trophy size={42} />
        <div className="victory-tag">MATCH FINISHED</div>
        <h1>
          {isSwapMode
            ? "🔄 交代鬼 タイムアップ！"
            : huntersWon
            ? "👹 鬼チームの完全勝利！"
            : "🏃 逃走者チームの逃げ切り！"}
        </h1>
        <p>
          {isSwapMode
            ? `最後に鬼だった人：${finalHunters.map((p) => p.name).join("・") || "なし"}`
            : huntersWon
            ? "すべての逃走者を確保しました！"
            : `${survivedRunners}人の逃走者が制限時間を生き残りました！`}
        </p>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <span>ルール</span>
          <strong>
            {room.mode === "swap"
              ? "🔄 交代鬼"
              : room.mode === "infection"
              ? "🔥 増え鬼"
              : "🏃 ノーマル"}
          </strong>
        </div>
        <div className="stat-card">
          <span>総確保数</span>
          <strong>{totalCaptures} 回</strong>
        </div>
        <div className="stat-card">
          <span>あなたの移動距離</span>
          <strong>{formatDistance(me.distanceM)}</strong>
        </div>
      </div>

      <section className="card">
        <div className="section-head">
          <strong>プレイヤー戦績</strong>
        </div>
        <div className="player-list">
          {sortedPlayers.map((p) => (
            <div key={p.id} className="player-row">
              <div className="player-info">
                <span className={`role-dot ${p.role}`} />
                <div>
                  <div className="player-name">
                    {p.name}
                    {p.id === me.id && <span className="tag me">YOU</span>}
                    {p.isBot && <span className="tag bot">BOT</span>}
                  </div>
                  <div className="player-sub">
                    {p.role === "hunter"
                      ? "👹 鬼"
                      : p.status === "captured"
                      ? "👻 確保済み"
                      : "🏃 逃げ切り成功"}
                  </div>
                </div>
              </div>
              <div className="result-metrics">
                {p.capturesCount > 0 && (
                  <span className="metric-badge crimson">
                    確保 {p.capturesCount}
                  </span>
                )}
                <span className="metric-badge">{formatDistance(p.distanceM)}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="sticky-footer stack-sm">
        {isHost ? (
          <button
            type="button"
            className="btn btn-primary btn-lg"
            disabled={busy}
            onClick={() => void onResetLobby()}
          >
            <RotateCcw size={18} /> ロビーに戻って再戦する
          </button>
        ) : (
          <div className="waiting-pill">
            ホストがロビーに戻すのを待っています...
          </div>
        )}
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => void onLeave()}
        >
          <LogOut size={16} /> ルームを退出
        </button>
      </div>
    </div>
  );
}
