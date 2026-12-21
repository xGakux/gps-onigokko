import type { Config } from "@netlify/functions";
import { getDb, mapRoomRow, type RoomRow } from "../../server/db.ts";
import {
  clampNumber,
  errorResponse,
  generateId,
  generateRoomCode,
  generateToken,
  isValidCoord,
  jsonResponse,
  sanitizeName,
} from "../../server/game.ts";

export default async (req: Request) => {
  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const playerName = sanitizeName(body.playerName, "ホスト");
  const centerLat = isValidCoord(body.centerLat, body.centerLng)
    ? Number(body.centerLat)
    : 35.6717;
  const centerLng = isValidCoord(body.centerLat, body.centerLng)
    ? Number(body.centerLng)
    : 139.6949;
  const mode =
    body.mode === "normal" || body.mode === "infection" || body.mode === "swap"
      ? body.mode
      : "swap";
  const initialRadiusM = Math.round(
    clampNumber(body.initialRadiusM, 50, 10000, 250)
  );
  const minRadiusM = Math.round(
    clampNumber(body.minRadiusM, 20, Math.max(20, initialRadiusM - 20), Math.min(40, initialRadiusM))
  );
  const durationSec = Math.round(clampNumber(body.durationSec, 60, 7200, 600));
  const headStartSec = Math.round(clampNumber(body.headStartSec, 0, 120, 15));
  const revealIntervalSec = Math.round(
    clampNumber(body.revealIntervalSec, 15, 300, 45)
  );
  const revealDurationSec = Math.round(
    clampNumber(body.revealDurationSec, 4, Math.max(4, revealIntervalSec - 5), 10)
  );
  const shrinkStartSec = Math.round(
    clampNumber(body.shrinkStartSec, 0, Math.max(0, durationSec - 30), 60)
  );
  const captureRadiusM = Math.round(
    clampNumber(body.captureRadiusM, 5, 150, 30)
  );

  const db = getDb();
  const hostId = generateId("pl");
  const token = generateToken();

  let roomRow: RoomRow | null = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateRoomCode();
    try {
      const inserted = await db.sql<RoomRow>`
        INSERT INTO rooms (
          code, host_player_id, status, mode,
          center_lat, center_lng,
          initial_radius_m, min_radius_m,
          duration_sec, head_start_sec,
          reveal_interval_sec, reveal_duration_sec,
          shrink_start_sec, capture_radius_m
        )
        VALUES (
          ${code}, ${hostId}, 'lobby', ${mode},
          ${centerLat}, ${centerLng},
          ${initialRadiusM}, ${minRadiusM},
          ${durationSec}, ${headStartSec},
          ${revealIntervalSec}, ${revealDurationSec},
          ${shrinkStartSec}, ${captureRadiusM}
        )
        RETURNING *
      `;
      roomRow = inserted[0];
      break;
    } catch {
      // Retry on rare room code collision
    }
  }

  if (!roomRow) {
    return errorResponse("ルームの作成に失敗しました", 500);
  }

  await db.sql`
    INSERT INTO players (id, room_code, token, name, role, status, is_bot, lat, lng)
    VALUES (${hostId}, ${roomRow.code}, ${token}, ${playerName}, 'hunter', 'alive', FALSE, ${centerLat}, ${centerLng})
  `;

  return jsonResponse(
    {
      roomCode: roomRow.code,
      playerId: hostId,
      token,
      playerName,
      room: mapRoomRow(roomRow),
    },
    201
  );
};

export const config: Config = {
  path: "/api/rooms",
  method: ["POST"],
};
