import type { Config, Context } from "@netlify/functions";
import { computeRadarState, distanceMeters } from "../../src/shared/geo.ts";
import { getDb, mapRoomRow, type PlayerRow } from "../../server/db.ts";
import {
  authenticatePlayer,
  buildSyncResponse,
  errorResponse,
  evaluateGameState,
  isValidCoord,
  jsonResponse,
  tickBotsIfNeeded,
} from "../../server/game.ts";

export default async (req: Request, context: Context) => {
  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  const code = (context.params.code ?? "").trim().toUpperCase();
  const auth = await authenticatePlayer(code, req);
  if (!auth) {
    return errorResponse("セッションが無効です", 401);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const db = getDb();
  const nowMs = Date.now();
  const { room: roomRow, player } = auth;
  const preliminaryRoom = mapRoomRow(roomRow);
  const preliminaryRadar = computeRadarState(preliminaryRoom, nowMs);

  // Update caller's latest GPS coordinates & distance traveled
  if (isValidCoord(body.lat, body.lng)) {
    const newLat = Number(body.lat);
    const newLng = Number(body.lng);
    const accuracy =
      typeof body.accuracy === "number" && Number.isFinite(body.accuracy)
        ? body.accuracy
        : player.accuracy;
    const heading =
      typeof body.heading === "number" && Number.isFinite(body.heading)
        ? body.heading
        : player.heading;

    let addedDist = 0;
    if (
      preliminaryRoom.status === "playing" &&
      player.status === "alive" &&
      player.lat !== null &&
      player.lng !== null
    ) {
      const step = distanceMeters(
        Number(player.lat),
        Number(player.lng),
        newLat,
        newLng
      );
      if (step >= 1.5 && step <= 120) {
        addedDist = step;
      }
    }

    const distFromCenter = distanceMeters(
      newLat,
      newLng,
      preliminaryRoom.centerLat,
      preliminaryRoom.centerLng
    );
    const outOfZone =
      preliminaryRoom.status === "playing" &&
      distFromCenter > preliminaryRadar.currentRadiusM;

    const totalDist = Number(player.distance_m) + addedDist;

    await db.sql`
      UPDATE players
      SET
        lat = ${newLat},
        lng = ${newLng},
        accuracy = ${accuracy},
        heading = ${heading},
        distance_m = ${totalDist},
        out_of_zone = ${outOfZone},
        last_seen_at = NOW()
      WHERE id = ${player.id}
    `;

    // In lobby, automatically keep real player locations inside the play zone
    if (preliminaryRoom.status === "lobby") {
      const isDefaultTokyo =
        Math.abs(preliminaryRoom.centerLat - 35.6717) < 0.0005 &&
        Math.abs(preliminaryRoom.centerLng - 139.6949) < 0.0005;
      if (preliminaryRoom.hostPlayerId === player.id && isDefaultTokyo && distFromCenter > 100) {
        roomRow.center_lat = newLat;
        roomRow.center_lng = newLng;
        await db.sql`
          UPDATE rooms SET center_lat = ${newLat}, center_lng = ${newLng}, updated_at = NOW()
          WHERE code = ${code}
        `;
      } else if (distFromCenter > preliminaryRoom.initialRadiusM - 20 && distFromCenter <= 9500) {
        const expanded = Math.min(10000, Math.ceil((distFromCenter + 40) / 25) * 25);
        roomRow.initial_radius_m = expanded;
        await db.sql`
          UPDATE rooms SET initial_radius_m = ${expanded}, updated_at = NOW()
          WHERE code = ${code}
        `;
      }
    }
  } else {
    await db.sql`
      UPDATE players SET last_seen_at = NOW() WHERE id = ${player.id}
    `;
  }

  // Fetch all players in the room
  let allPlayers = await db.sql<PlayerRow>`
    SELECT * FROM players WHERE room_code = ${code} ORDER BY created_at ASC
  `;

  // Tick bots if playing
  allPlayers = await tickBotsIfNeeded(
    roomRow,
    preliminaryRoom,
    allPlayers,
    preliminaryRadar,
    nowMs
  );

  // Evaluate reveal snapshots and win/time-up conditions
  const { room, radar } = await evaluateGameState(roomRow, allPlayers, nowMs);

  const callerFresh = allPlayers.find((p) => p.id === player.id) ?? player;
  const payload = await buildSyncResponse(
    room,
    callerFresh,
    allPlayers,
    radar,
    nowMs
  );

  return jsonResponse(payload);
};

export const config: Config = {
  path: "/api/rooms/:code/sync",
  method: ["POST"],
};
