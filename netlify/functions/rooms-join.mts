import type { Config, Context } from "@netlify/functions";
import { getDb, mapRoomRow, type RoomRow } from "../../server/db.ts";
import {
  errorResponse,
  generateId,
  generateToken,
  isValidCoord,
  jsonResponse,
  sanitizeName,
} from "../../server/game.ts";

export default async (req: Request, context: Context) => {
  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  const rawCode = context.params.code ?? "";
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(code)) {
    return errorResponse("ルームコードの形式が正しくありません", 400);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const db = getDb();
  const rooms = await db.sql<RoomRow>`
    SELECT * FROM rooms WHERE code = ${code} LIMIT 1
  `;
  if (rooms.length === 0) {
    return errorResponse("指定されたルームが見つかりません", 404);
  }

  const room = rooms[0];
  if (room.status === "playing") {
    return errorResponse("このルームはすでに試合中です", 409);
  }

  const countRows = await db.sql<{ cnt: string }>`
    SELECT COUNT(*)::text AS cnt FROM players WHERE room_code = ${code}
  `;
  if (Number(countRows[0]?.cnt ?? 0) >= 30) {
    return errorResponse("ルームが満員です（最大30人）", 409);
  }

  const playerName = sanitizeName(body.playerName, "ランナー");
  const playerId = generateId("pl");
  const token = generateToken();
  const lat = isValidCoord(body.lat, body.lng)
    ? Number(body.lat)
    : Number(room.center_lat);
  const lng = isValidCoord(body.lat, body.lng)
    ? Number(body.lng)
    : Number(room.center_lng);

  await db.sql`
    INSERT INTO players (id, room_code, token, name, role, status, is_bot, lat, lng)
    VALUES (${playerId}, ${code}, ${token}, ${playerName}, 'runner', 'alive', FALSE, ${lat}, ${lng})
  `;

  return jsonResponse(
    {
      roomCode: code,
      playerId,
      token,
      playerName,
      room: mapRoomRow(room),
    },
    201
  );
};

export const config: Config = {
  path: "/api/rooms/:code/join",
  method: ["POST"],
};
