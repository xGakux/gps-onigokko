import crypto from "node:crypto";
import {
  bearingDegrees,
  computeRadarState,
  distanceMeters,
  movePoint,
} from "../src/shared/geo.ts";
import type {
  CalloutCode,
  PlayerRole,
  PublicPlayer,
  RadarState,
  RoomState,
  SyncResponse,
} from "../src/shared/types.ts";
import {
  asPlayerRole,
  asPlayerStatus,
  getDb,
  mapCalloutRow,
  mapRoomRow,
  toIso,
  type CalloutRow,
  type PlayerRow,
  type RoomRow,
} from "./db.ts";

const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateRoomCode(): string {
  const bytes = crypto.randomBytes(6);
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

export function generateToken(): string {
  return crypto.randomBytes(24).toString("hex");
}

export function jsonResponse(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

export function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ error: message }, status);
}

export function sanitizeName(raw: unknown, fallback = "プレイヤー"): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim().slice(0, 16);
  return trimmed.length > 0 ? trimmed : fallback;
}

export function clampNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function isValidCoord(lat: unknown, lng: unknown): boolean {
  const a = Number(lat);
  const b = Number(lng);
  return (
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    a >= -90 &&
    a <= 90 &&
    b >= -180 &&
    b <= 180
  );
}

export async function authenticatePlayer(
  roomCode: string,
  req: Request
): Promise<{ player: PlayerRow; room: RoomRow } | null> {
  const token = req.headers.get("x-player-token")?.trim();
  if (!token) return null;

  const db = getDb();
  const code = roomCode.toUpperCase();
  const rooms = await db.sql<RoomRow>`SELECT * FROM rooms WHERE code = ${code} LIMIT 1`;
  if (rooms.length === 0) return null;

  const players = await db.sql<PlayerRow>`
    SELECT * FROM players WHERE room_code = ${code} AND token = ${token} LIMIT 1
  `;
  if (players.length === 0) return null;

  return { room: rooms[0], player: players[0] };
}

export async function insertSystemEvent(params: {
  roomCode: string;
  playerId: string;
  playerName: string;
  playerRole: PlayerRole | "system";
  teamOnly: boolean;
  kind: "callout" | "system" | "capture";
  code: CalloutCode;
  message: string;
  lat?: number | null;
  lng?: number | null;
}): Promise<void> {
  const db = getDb();
  await db.sql`
    INSERT INTO callouts (room_code, player_id, player_name, player_role, team_only, kind, code, message, lat, lng)
    VALUES (
      ${params.roomCode},
      ${params.playerId},
      ${params.playerName},
      ${params.playerRole},
      ${params.teamOnly},
      ${params.kind},
      ${params.code},
      ${params.message},
      ${params.lat ?? null},
      ${params.lng ?? null}
    )
  `;
}

/** Move bot players deterministically inside the play zone & evaluate bot captures */
export async function tickBotsIfNeeded(
  roomRow: RoomRow,
  room: RoomState,
  players: PlayerRow[],
  radar: RadarState,
  nowMs: number
): Promise<PlayerRow[]> {
  const bots = players.filter((p) => p.is_bot && p.status === "alive");
  if (bots.length === 0 || room.status !== "playing") return players;

  const lastTickMs = roomRow.last_bot_tick_at
    ? new Date(roomRow.last_bot_tick_at).getTime()
    : 0;
  const dtSec = Math.min(3, (nowMs - lastTickMs) / 1000);
  if (lastTickMs > 0 && dtSec < 1.1) return players;

  const db = getDb();
  // Atomic gate so concurrent syncs don't double-step bots
  const updatedRoom = await db.sql<{ code: string }>`
    UPDATE rooms
    SET last_bot_tick_at = NOW()
    WHERE code = ${room.code}
      AND (last_bot_tick_at IS NULL OR last_bot_tick_at < NOW() - INTERVAL '1 second')
    RETURNING code
  `;
  if (updatedRoom.length === 0) return players;

  const stepSec = lastTickMs > 0 ? Math.max(1, dtSec) : 1.5;
  const aliveHunters = players.filter(
    (p) => p.role === "hunter" && p.status === "alive" && p.lat !== null && p.lng !== null
  );
  const aliveRunners = players.filter(
    (p) => p.role === "runner" && p.status === "alive" && p.lat !== null && p.lng !== null
  );

  for (const bot of bots) {
    const curLat = bot.lat ?? room.centerLat;
    const curLng = bot.lng ?? room.centerLng;
    const distFromCenter = distanceMeters(curLat, curLng, room.centerLat, room.centerLng);
    let targetBearing = (bot.heading ?? Math.random() * 360) + (Math.random() - 0.5) * 40;
    let speedMps = bot.role === "hunter" ? 3.8 : 3.2;

    if (bot.role === "hunter" && radar.inHeadStart) {
      // Hunters wait near center during head start
      speedMps = 0.6;
    } else if (distFromCenter > radar.currentRadiusM * 0.85) {
      // Steer back into the shrinking safe zone
      targetBearing = bearingDegrees(curLat, curLng, room.centerLat, room.centerLng);
      speedMps = 4.2;
    } else if (bot.role === "hunter") {
      // Chase nearest revealed/out-of-zone runner, or patrol zone
      let bestTarget: { lat: number; lng: number; d: number } | null = null;
      for (const r of aliveRunners) {
        const canSee = radar.isRevealActive || r.out_of_zone;
        const rLat = canSee ? r.lat : r.last_revealed_lat;
        const rLng = canSee ? r.lng : r.last_revealed_lng;
        if (rLat !== null && rLng !== null) {
          const d = distanceMeters(curLat, curLng, rLat, rLng);
          if (!bestTarget || d < bestTarget.d) {
            bestTarget = { lat: rLat, lng: rLng, d };
          }
        }
      }
      if (bestTarget) {
        targetBearing = bearingDegrees(curLat, curLng, bestTarget.lat, bestTarget.lng);
      }
    } else {
      // Runner: flee from closest hunter within 120m
      let closestHunter: { lat: number; lng: number; d: number } | null = null;
      for (const h of aliveHunters) {
        if (h.lat !== null && h.lng !== null) {
          const d = distanceMeters(curLat, curLng, h.lat, h.lng);
          if (d < 120 && (!closestHunter || d < closestHunter.d)) {
            closestHunter = { lat: h.lat, lng: h.lng, d };
          }
        }
      }
      if (closestHunter) {
        targetBearing =
          (bearingDegrees(curLat, curLng, closestHunter.lat, closestHunter.lng) + 180) % 360;
        speedMps = 3.9;
      }
    }

    targetBearing = (targetBearing + 360) % 360;
    const stepM = speedMps * stepSec;
    const next = movePoint(curLat, curLng, stepM, targetBearing);
    const nextDistFromCenter = distanceMeters(
      next.lat,
      next.lng,
      room.centerLat,
      room.centerLng
    );
    const outOfZone = nextDistFromCenter > radar.currentRadiusM;

    bot.lat = next.lat;
    bot.lng = next.lng;
    bot.heading = targetBearing;
    bot.distance_m = Number(bot.distance_m) + stepM;
    bot.out_of_zone = outOfZone;

    await db.sql`
      UPDATE players
      SET
        lat = ${next.lat},
        lng = ${next.lng},
        heading = ${targetBearing},
        distance_m = ${bot.distance_m},
        out_of_zone = ${outOfZone},
        last_seen_at = NOW()
      WHERE id = ${bot.id}
    `;
  }

  return players;
}

/** Check win conditions & update reveal snapshots for alive runners */
export async function evaluateGameState(
  roomRow: RoomRow,
  players: PlayerRow[],
  nowMs: number
): Promise<{ room: RoomState; radar: RadarState }> {
  const db = getDb();
  let room = mapRoomRow(roomRow);
  const radar = computeRadarState(room, nowMs);

  if (room.status === "playing") {
    const aliveRunners = players.filter(
      (p) => p.role === "runner" && p.status === "alive"
    );

    if (aliveRunners.length === 0) {
      await db.sql`
        UPDATE rooms
        SET status = 'finished', winner = 'hunters', finished_at = NOW(), updated_at = NOW()
        WHERE code = ${room.code} AND status = 'playing'
      `;
      room = {
        ...room,
        status: "finished",
        winner: "hunters",
        finishedAt: new Date(nowMs).toISOString(),
      };
    } else if (radar.remainingSec <= 0) {
      await db.sql`
        UPDATE rooms
        SET status = 'finished', winner = 'runners', finished_at = NOW(), updated_at = NOW()
        WHERE code = ${room.code} AND status = 'playing'
      `;
      room = {
        ...room,
        status: "finished",
        winner: "runners",
        finishedAt: new Date(nowMs).toISOString(),
      };
    } else if (radar.isRevealActive) {
      // Snapshot alive runners' locations during active reveal windows
      for (const r of aliveRunners) {
        if (r.lat !== null && r.lng !== null) {
          const lastRevMs = r.last_revealed_at
            ? new Date(r.last_revealed_at).getTime()
            : 0;
          if (nowMs - lastRevMs > 2500) {
            r.last_revealed_lat = r.lat;
            r.last_revealed_lng = r.lng;
            r.last_revealed_at = new Date(nowMs).toISOString();
            await db.sql`
              UPDATE players
              SET last_revealed_lat = ${r.lat}, last_revealed_lng = ${r.lng}, last_revealed_at = NOW()
              WHERE id = ${r.id}
            `;
          }
        }
      }
    }
  }

  return { room, radar };
}

/** Build fog-of-war filtered SyncResponse for a specific caller */
export async function buildSyncResponse(
  room: RoomState,
  caller: PlayerRow,
  allPlayers: PlayerRow[],
  radar: RadarState,
  nowMs: number
): Promise<SyncResponse> {
  const db = getDb();
  const callerRole = asPlayerRole(caller.role);
  const callerStatus = asPlayerStatus(caller.status);
  const isSpectator = callerStatus === "captured" || room.status !== "playing";

  const calloutRows = await db.sql<CalloutRow>`
    SELECT *
    FROM callouts
    WHERE room_code = ${room.code}
      AND created_at > NOW() - INTERVAL '3 minutes'
    ORDER BY id DESC
    LIMIT 30
  `;

  const visibleCallouts = calloutRows
    .filter((c) => {
      if (!c.team_only || isSpectator) return true;
      return c.player_role === callerRole;
    })
    .reverse()
    .map(mapCalloutRow);

  let nearestRunnerM: number | null = null;
  let nearestHunterM: number | null = null;

  const publicPlayers: PublicPlayer[] = allPlayers.map((p) => {
    const role = asPlayerRole(p.role);
    const status = asPlayerStatus(p.status);
    const isSelf = p.id === caller.id;
    const isTeammate = role === callerRole;
    const lastSeenMs = new Date(p.last_seen_at).getTime();
    const online = p.is_bot || nowMs - lastSeenMs < 20000;

    let actualDist: number | null = null;
    if (
      !isSelf &&
      caller.lat !== null &&
      caller.lng !== null &&
      p.lat !== null &&
      p.lng !== null
    ) {
      actualDist = distanceMeters(caller.lat, caller.lng, p.lat, p.lng);
    }

    // Proximity hints (without leaking coordinates!)
    if (
      room.status === "playing" &&
      callerStatus === "alive" &&
      status === "alive" &&
      actualDist !== null
    ) {
      if (
        callerRole === "hunter" &&
        role === "runner" &&
        actualDist <= Math.max(100, room.captureRadiusM + 40)
      ) {
        nearestRunnerM =
          nearestRunnerM === null ? actualDist : Math.min(nearestRunnerM, actualDist);
      }
      if (callerRole === "runner" && role === "hunter" && actualDist <= 60) {
        nearestHunterM =
          nearestHunterM === null ? actualDist : Math.min(nearestHunterM, actualDist);
      }
    }

    // Visibility rules (server-side Fog of War!)
    let isVisible = false;
    let isGhost = false;

    if (isSelf || isSpectator || isTeammate) {
      isVisible = true;
    } else if (callerRole === "hunter" && role === "runner") {
      // Hunters see runners live during reveal windows, when runner is out-of-zone, or within close sight
      if (
        radar.isRevealActive ||
        p.out_of_zone ||
        (actualDist !== null && actualDist <= room.captureRadiusM + 10)
      ) {
        isVisible = true;
      } else if (p.last_revealed_lat !== null && p.last_revealed_lng !== null) {
        isGhost = true;
      }
    } else if (callerRole === "runner" && role === "hunter") {
      // Runners see hunters only during reveal windows or if hunter is within 35m (line-of-sight danger!)
      if (
        radar.isRevealActive ||
        (actualDist !== null && actualDist <= 35)
      ) {
        isVisible = true;
      }
    }

    const gpsTolerance = Math.min(
      12,
      Math.round(((Number(caller.accuracy ?? 0)) + (Number(p.accuracy ?? 0))) / 4)
    );
    const canCapture =
      room.status === "playing" &&
      !radar.inHeadStart &&
      callerRole === "hunter" &&
      callerStatus === "alive" &&
      role === "runner" &&
      status === "alive" &&
      actualDist !== null &&
      actualDist <= room.captureRadiusM + gpsTolerance;

    const exposedLat = isVisible
      ? p.lat !== null
        ? Number(p.lat)
        : null
      : isGhost && p.last_revealed_lat !== null
      ? Number(p.last_revealed_lat)
      : null;

    const exposedLng = isVisible
      ? p.lng !== null
        ? Number(p.lng)
        : null
      : isGhost && p.last_revealed_lng !== null
      ? Number(p.last_revealed_lng)
      : null;

    return {
      id: p.id,
      name: p.name,
      role,
      status,
      isBot: Boolean(p.is_bot),
      isVisible,
      isGhost,
      lat: exposedLat,
      lng: exposedLng,
      accuracy: isVisible && p.accuracy !== null ? Number(p.accuracy) : null,
      heading: isVisible && p.heading !== null ? Number(p.heading) : null,
      lastRevealedAt: toIso(p.last_revealed_at),
      outOfZone: Boolean(p.out_of_zone),
      capturesCount: Number(p.captures_count),
      distanceM: Math.round(Number(p.distance_m)),
      capturedAt: toIso(p.captured_at),
      distanceFromMeM:
        isVisible && actualDist !== null ? Math.round(actualDist) : null,
      canCapture,
      online,
    };
  });

  const me = publicPlayers.find((p) => p.id === caller.id)!;

  return {
    serverTime: new Date(nowMs).toISOString(),
    room,
    me,
    players: publicPlayers,
    callouts: visibleCallouts,
    radar,
    nearestRunnerM: nearestRunnerM !== null ? Math.round(nearestRunnerM) : null,
    nearestHunterM: nearestHunterM !== null ? Math.round(nearestHunterM) : null,
  };
}
