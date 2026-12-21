import type { Config, Context } from "@netlify/functions";
import { computeRadarState, distanceMeters } from "../../src/shared/geo.ts";
import { getDb, mapRoomRow, type PlayerRow } from "../../server/db.ts";
import {
  authenticatePlayer,
  errorResponse,
  jsonResponse,
} from "../../server/game.ts";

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

  const targetPlayerId = String(body.targetPlayerId ?? "");
  if (!targetPlayerId) {
    return errorResponse("対象プレイヤーが指定されていません", 400);
  }

  const { room: roomRow, player: hunter } = auth;
  const room = mapRoomRow(roomRow);
  const nowMs = Date.now();
  const radar = computeRadarState(room, nowMs);

  if (room.status !== "playing") {
    return errorResponse("試合中のみ確保できます", 409);
  }
  if (radar.inHeadStart) {
    return errorResponse("逃走猶予中はまだ確保できません", 409);
  }
  if (hunter.role !== "hunter" || hunter.status !== "alive") {
    return errorResponse("鬼のみ確保できます", 403);
  }

  const db = getDb();
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");

    const hunterRes = await client.query<PlayerRow>(
      "SELECT * FROM players WHERE id = $1 AND room_code = $2 FOR UPDATE",
      [hunter.id, code]
    );
    const targetRes = await client.query<PlayerRow>(
      "SELECT * FROM players WHERE id = $1 AND room_code = $2 FOR UPDATE",
      [targetPlayerId, code]
    );

    const h = hunterRes.rows[0];
    const t = targetRes.rows[0];

    if (!h || !t) {
      await client.query("ROLLBACK");
      return errorResponse("対象プレイヤーが見つかりません", 404);
    }
    if (t.role !== "runner" || t.status !== "alive") {
      await client.query("ROLLBACK");
      return errorResponse("すでに確保されています", 409);
    }
    if (
      h.lat === null ||
      h.lng === null ||
      t.lat === null ||
      t.lng === null
    ) {
      await client.query("ROLLBACK");
      return errorResponse("GPS位置情報が取得できていません", 409);
    }

    const dist = distanceMeters(
      Number(h.lat),
      Number(h.lng),
      Number(t.lat),
      Number(t.lng)
    );
    if (dist > room.captureRadiusM + 2) {
      await client.query("ROLLBACK");
      return errorResponse(
        `対象まで約${Math.round(dist)}m離れています（${room.captureRadiusM}m以内で確保可能）`,
        409
      );
    }

    if (room.mode === "swap") {
      await client.query(
        `UPDATE players
         SET role = 'hunter', status = 'alive', captured_at = NOW(), captured_by = $1
         WHERE id = $2`,
        [h.id, t.id]
      );
      await client.query(
        `UPDATE players
         SET role = 'runner', status = 'alive'
         WHERE id = $1`,
        [h.id]
      );
    } else if (room.mode === "infection") {
      await client.query(
        `UPDATE players
         SET role = 'hunter', status = 'alive', captured_at = NOW(), captured_by = $1
         WHERE id = $2`,
        [h.id, t.id]
      );
    } else {
      await client.query(
        `UPDATE players
         SET status = 'captured', captured_at = NOW(), captured_by = $1
         WHERE id = $2`,
        [h.id, t.id]
      );
    }

    await client.query(
      `UPDATE players SET captures_count = captures_count + 1 WHERE id = $1`,
      [h.id]
    );

    const message =
      room.mode === "swap"
        ? `🔄 鬼交代！${h.name} → ${t.name} が新しい鬼になった！`
        : room.mode === "infection"
        ? `${h.name} が ${t.name} を確保！${t.name} が鬼になった！`
        : `${h.name} が ${t.name} を確保した！`;

    await client.query(
      `INSERT INTO callouts (room_code, player_id, player_name, player_role, team_only, kind, code, message, lat, lng)
       VALUES ($1, $2, $3, 'hunter', FALSE, 'capture', 'captured', $4, $5, $6)`,
      [code, h.id, h.name, message, t.lat, t.lng]
    );

    const remRes = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM players WHERE room_code = $1 AND role = 'runner' AND status = 'alive'`,
      [code]
    );
    const remainingRunners = Number(remRes.rows[0]?.cnt ?? 0);

    if (remainingRunners === 0) {
      await client.query(
        `UPDATE rooms SET status = 'finished', winner = 'hunters', finished_at = NOW(), updated_at = NOW() WHERE code = $1`,
        [code]
      );
    }

    await client.query("COMMIT");
    return jsonResponse({
      ok: true,
      capturedName: t.name,
      mode: room.mode,
      remainingRunners,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("capture error:", err);
    return errorResponse("確保処理中にエラーが発生しました", 500);
  } finally {
    client.release();
  }
};

export const config: Config = {
  path: "/api/rooms/:code/capture",
  method: ["POST"],
};
