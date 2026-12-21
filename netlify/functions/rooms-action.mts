import crypto from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { distanceMeters, movePoint } from "../../src/shared/geo.ts";
import { getDb, type PlayerRow } from "../../server/db.ts";
import {
  authenticatePlayer,
  clampNumber,
  errorResponse,
  generateId,
  generateToken,
  insertSystemEvent,
  isValidCoord,
  jsonResponse,
} from "../../server/game.ts";

const BOT_NAMES = [
  "ボット・カイト",
  "ボット・ソラ",
  "ボット・レン",
  "ボット・ミオ",
  "ボット・ハル",
  "ボット・アオイ",
  "ボット・ユイ",
  "ボット・タクミ",
  "ボット・リク",
  "ボット・サクラ",
];

export default async (req: Request, context: Context) => {
  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  const code = (context.params.code ?? "").trim().toUpperCase();
  const auth = await authenticatePlayer(code, req);
  if (!auth) {
    return errorResponse("認証に失敗しました", 401);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const { room, player } = auth;
  const isHost = room.host_player_id === player.id;
  const action = String(body.action ?? "");
  const db = getDb();

  if (action === "update_settings") {
    if (!isHost) return errorResponse("ホストのみ設定を変更できます", 403);
    if (room.status !== "lobby") {
      return errorResponse("試合中は設定を変更できません", 409);
    }

    const mode =
      body.mode === "normal" || body.mode === "infection" || body.mode === "swap"
        ? body.mode
        : room.mode;
    const centerLat = isValidCoord(body.centerLat, body.centerLng)
      ? Number(body.centerLat)
      : Number(room.center_lat);
    const centerLng = isValidCoord(body.centerLat, body.centerLng)
      ? Number(body.centerLng)
      : Number(room.center_lng);
    const initialRadiusM = Math.round(
      clampNumber(body.initialRadiusM, 50, 10000, Number(room.initial_radius_m))
    );
    const minRadiusM = Math.round(
      clampNumber(
        body.minRadiusM,
        20,
        Math.max(20, initialRadiusM - 10),
        Math.min(Number(room.min_radius_m), initialRadiusM - 10)
      )
    );
    const durationSec = Math.round(
      clampNumber(body.durationSec, 60, 7200, Number(room.duration_sec))
    );
    const headStartSec = Math.round(
      clampNumber(body.headStartSec, 0, 120, Number(room.head_start_sec))
    );
    const revealIntervalSec = Math.round(
      clampNumber(body.revealIntervalSec, 15, 300, Number(room.reveal_interval_sec))
    );
    const revealDurationSec = Math.round(
      clampNumber(
        body.revealDurationSec,
        4,
        Math.max(4, revealIntervalSec - 5),
        Number(room.reveal_duration_sec)
      )
    );
    const shrinkStartSec = Math.round(
      clampNumber(
        body.shrinkStartSec,
        0,
        Math.max(0, durationSec - 20),
        Number(room.shrink_start_sec)
      )
    );
    const captureRadiusM = Math.round(
      clampNumber(body.captureRadiusM, 5, 150, Number(room.capture_radius_m))
    );

    let finalCenterLat = centerLat;
    let finalCenterLng = centerLng;
    let finalInitialRadiusM = initialRadiusM;
    if (player.lat !== null && player.lng !== null) {
      const dist = distanceMeters(
        Number(player.lat),
        Number(player.lng),
        finalCenterLat,
        finalCenterLng
      );
      if (dist > finalInitialRadiusM - 20) {
        if (dist <= 9500) {
          finalInitialRadiusM = Math.min(
            10000,
            Math.max(finalInitialRadiusM, Math.ceil((dist + 40) / 25) * 25)
          );
        } else {
          finalCenterLat = Number(player.lat);
          finalCenterLng = Number(player.lng);
        }
      }
    }
    const finalMinRadiusM = Math.min(minRadiusM, Math.max(20, finalInitialRadiusM - 10));

    await db.sql`
      UPDATE rooms
      SET
        mode = ${mode},
        center_lat = ${finalCenterLat},
        center_lng = ${finalCenterLng},
        initial_radius_m = ${finalInitialRadiusM},
        min_radius_m = ${finalMinRadiusM},
        duration_sec = ${durationSec},
        head_start_sec = ${headStartSec},
        reveal_interval_sec = ${revealIntervalSec},
        reveal_duration_sec = ${revealDurationSec},
        shrink_start_sec = ${shrinkStartSec},
        capture_radius_m = ${captureRadiusM},
        updated_at = NOW()
      WHERE code = ${code}
    `;
    return jsonResponse({ ok: true });
  }

  if (action === "set_role") {
    if (room.status !== "lobby") {
      return errorResponse("ロビーでのみ役割を変更できます", 409);
    }
    const targetId = String(body.targetPlayerId ?? player.id);
    if (!isHost && targetId !== player.id) {
      return errorResponse("他プレイヤーの役割はホストのみ変更できます", 403);
    }
    const nextRole = body.role === "hunter" ? "hunter" : "runner";
    await db.sql`
      UPDATE players
      SET role = ${nextRole}
      WHERE id = ${targetId} AND room_code = ${code}
    `;
    return jsonResponse({ ok: true });
  }

  if (action === "randomize_hunters") {
    if (!isHost) return errorResponse("ホストのみランダム選出できます", 403);
    if (room.status !== "lobby") {
      return errorResponse("ロビーでのみ実行できます", 409);
    }
    const allPlayers = await db.sql<PlayerRow>`
      SELECT * FROM players WHERE room_code = ${code}
    `;
    if (allPlayers.length < 2) {
      return errorResponse("ランダム選出には2人以上の参加者が必要です", 400);
    }
    const maxHunters = allPlayers.length - 1;
    const hunterCount = Math.round(clampNumber(body.hunterCount, 1, maxHunters, 1));
    const shuffled = [...allPlayers];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const hunterIds = new Set(shuffled.slice(0, hunterCount).map((p) => p.id));
    for (const p of allPlayers) {
      const role = hunterIds.has(p.id) ? "hunter" : "runner";
      await db.sql`UPDATE players SET role = ${role} WHERE id = ${p.id}`;
    }
    const hunterNames = allPlayers
      .filter((p) => hunterIds.has(p.id))
      .map((p) => p.name);
    return jsonResponse({ ok: true, hunterNames });
  }

  if (action === "add_bot") {
    if (!isHost) return errorResponse("ホストのみボットを追加できます", 403);
    if (room.status !== "lobby") {
      return errorResponse("ロビーでのみボットを追加できます", 409);
    }

    const existingBots = await db.sql<{ id: string }>`
      SELECT id FROM players WHERE room_code = ${code} AND is_bot = TRUE
    `;
    if (existingBots.length >= 10) {
      return errorResponse("ボットは最大10体までです", 409);
    }

    const role = body.role === "hunter" ? "hunter" : "runner";
    const botId = generateId("bot");
    const botToken = generateToken();
    const botName =
      BOT_NAMES[existingBots.length % BOT_NAMES.length] +
      (existingBots.length >= BOT_NAMES.length ? ` ${existingBots.length + 1}` : "");

    const spawnDist =
      (0.15 + Math.random() * 0.5) * Number(room.initial_radius_m);
    const spawnBearing = Math.random() * 360;
    const pos = movePoint(
      Number(room.center_lat),
      Number(room.center_lng),
      spawnDist,
      spawnBearing
    );

    await db.sql`
      INSERT INTO players (id, room_code, token, name, role, status, is_bot, lat, lng, heading)
      VALUES (${botId}, ${code}, ${botToken}, ${botName}, ${role}, 'alive', TRUE, ${pos.lat}, ${pos.lng}, ${spawnBearing})
    `;
    return jsonResponse({ ok: true, botId });
  }

  if (action === "remove_bot") {
    if (!isHost) return errorResponse("ホストのみボットを削除できます", 403);
    const targetId = String(body.targetPlayerId ?? "");
    await db.sql`
      DELETE FROM players WHERE id = ${targetId} AND room_code = ${code} AND is_bot = TRUE
    `;
    return jsonResponse({ ok: true });
  }

  if (action === "start_game") {
    if (!isHost) return errorResponse("ホストのみ試合を開始できます", 403);
    if (room.status !== "lobby") {
      return errorResponse("すでに試合中または終了しています", 409);
    }

    const allPlayers = await db.sql<PlayerRow>`
      SELECT * FROM players WHERE room_code = ${code}
    `;
    const hunters = allPlayers.filter((p) => p.role === "hunter");
    const runners = allPlayers.filter((p) => p.role === "runner");
    if (hunters.length === 0 || runners.length === 0) {
      return errorResponse(
        "鬼と逃走者がそれぞれ1人以上必要です（練習用ボット追加も使えます）",
        400
      );
    }

    // Re-position bots inside the current play zone
    for (const p of allPlayers) {
      if (p.is_bot) {
        const dist =
          p.role === "hunter"
            ? Math.random() * 25
            : (0.25 + Math.random() * 0.45) * Number(room.initial_radius_m);
        const angle = Math.random() * 360;
        const pos = movePoint(
          Number(room.center_lat),
          Number(room.center_lng),
          dist,
          angle
        );
        await db.sql`
          UPDATE players
          SET
            status = 'alive',
            lat = ${pos.lat},
            lng = ${pos.lng},
            heading = ${angle},
            last_revealed_lat = NULL,
            last_revealed_lng = NULL,
            last_revealed_at = NULL,
            captured_at = NULL,
            captured_by = NULL,
            captures_count = 0,
            distance_m = 0,
            out_of_zone = FALSE
          WHERE id = ${p.id}
        `;
      } else {
        await db.sql`
          UPDATE players
          SET
            status = 'alive',
            last_revealed_lat = NULL,
            last_revealed_lng = NULL,
            last_revealed_at = NULL,
            captured_at = NULL,
            captured_by = NULL,
            captures_count = 0,
            distance_m = 0,
            out_of_zone = FALSE
          WHERE id = ${p.id}
        `;
      }
    }

    await db.sql`DELETE FROM callouts WHERE room_code = ${code}`;

    const durationSec = Number(room.duration_sec);
    const now = new Date();
    const endsAt = new Date(now.getTime() + durationSec * 1000);

    await db.sql`
      UPDATE rooms
      SET
        status = 'playing',
        winner = NULL,
        started_at = ${now.toISOString()},
        ends_at = ${endsAt.toISOString()},
        finished_at = NULL,
        last_bot_tick_at = ${now.toISOString()},
        updated_at = NOW()
      WHERE code = ${code}
    `;

    await insertSystemEvent({
      roomCode: code,
      playerId: "system",
      playerName: "システム",
      playerRole: "system",
      teamOnly: false,
      kind: "system",
      code: "started",
      message:
        Number(room.head_start_sec) > 0
          ? `試合開始！${room.head_start_sec}秒間の逃走猶予スタート！`
          : "試合開始！ハンティングスタート！",
    });

    return jsonResponse({ ok: true });
  }

  if (action === "end_game") {
    if (!isHost) return errorResponse("ホストのみ試合を終了できます", 403);
    const aliveRunners = await db.sql<{ id: string }>`
      SELECT id FROM players WHERE room_code = ${code} AND role = 'runner' AND status = 'alive'
    `;
    const winner = aliveRunners.length === 0 ? "hunters" : "runners";
    await db.sql`
      UPDATE rooms
      SET status = 'finished', winner = ${winner}, finished_at = NOW(), updated_at = NOW()
      WHERE code = ${code}
    `;
    return jsonResponse({ ok: true });
  }

  if (action === "reset_lobby") {
    if (!isHost) return errorResponse("ホストのみロビーに戻せます", 403);
    await db.sql`
      UPDATE players
      SET
        status = 'alive',
        last_revealed_lat = NULL,
        last_revealed_lng = NULL,
        last_revealed_at = NULL,
        captured_at = NULL,
        captured_by = NULL,
        captures_count = 0,
        distance_m = 0,
        out_of_zone = FALSE
      WHERE room_code = ${code}
    `;
    await db.sql`DELETE FROM callouts WHERE room_code = ${code}`;
    await db.sql`
      UPDATE rooms
      SET
        status = 'lobby',
        winner = NULL,
        started_at = NULL,
        ends_at = NULL,
        finished_at = NULL,
        updated_at = NOW()
      WHERE code = ${code}
    `;
    return jsonResponse({ ok: true });
  }

  if (action === "self_capture") {
    if (room.status !== "playing") {
      return errorResponse("試合中のみ実行できます", 409);
    }
    if (player.role !== "runner" || player.status !== "alive") {
      return errorResponse("逃走者のみ実行できます", 403);
    }
    if (room.mode === "infection") {
      await db.sql`
        UPDATE players
        SET role = 'hunter', status = 'alive', captured_at = NOW(), captured_by = 'self'
        WHERE id = ${player.id}
      `;
    } else {
      await db.sql`
        UPDATE players
        SET status = 'captured', captured_at = NOW(), captured_by = 'self'
        WHERE id = ${player.id}
      `;
    }
    await insertSystemEvent({
      roomCode: code,
      playerId: player.id,
      playerName: player.name,
      playerRole: "runner",
      teamOnly: false,
      kind: "capture",
      code: "captured",
      message:
        room.mode === "infection"
          ? `${player.name} が捕まった！${player.name} が鬼になった！`
          : `${player.name} が捕まった！`,
      lat: player.lat !== null ? Number(player.lat) : null,
      lng: player.lng !== null ? Number(player.lng) : null,
    });
    const rem = await db.sql<{ cnt: string }>`
      SELECT COUNT(*)::text AS cnt FROM players WHERE room_code = ${code} AND role = 'runner' AND status = 'alive'
    `;
    if (Number(rem[0]?.cnt ?? 0) === 0) {
      await db.sql`
        UPDATE rooms SET status = 'finished', winner = 'hunters', finished_at = NOW(), updated_at = NOW()
        WHERE code = ${code}
      `;
    }
    return jsonResponse({ ok: true });
  }

  if (action === "leave") {
    await db.sql`DELETE FROM players WHERE id = ${player.id}`;
    const remainingHumans = await db.sql<{ id: string }>`
      SELECT id FROM players WHERE room_code = ${code} AND is_bot = FALSE ORDER BY created_at ASC
    `;
    if (remainingHumans.length === 0) {
      await db.sql`DELETE FROM rooms WHERE code = ${code}`;
    } else if (isHost) {
      await db.sql`
        UPDATE rooms SET host_player_id = ${remainingHumans[0].id}, updated_at = NOW()
        WHERE code = ${code}
      `;
    }
    return jsonResponse({ ok: true });
  }

  return errorResponse("不明なアクションです", 400);
};

export const config: Config = {
  path: "/api/rooms/:code/action",
  method: ["POST"],
};
