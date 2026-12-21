import type { Config, Context } from "@netlify/functions";
import { getPresetsForRole } from "../../src/shared/callouts.ts";
import { asPlayerRole, getDb, mapCalloutRow, type CalloutRow } from "../../server/db.ts";
import {
  authenticatePlayer,
  errorResponse,
  isValidCoord,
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

  const { player } = auth;
  const role = asPlayerRole(player.role);
  const presets = getPresetsForRole(role);
  const calloutCode = String(body.code ?? "");
  const preset = presets.find((p) => p.code === calloutCode);
  if (!preset) {
    return errorResponse("無効な定型コールです", 400);
  }

  const lat = isValidCoord(body.lat, body.lng)
    ? Number(body.lat)
    : player.lat !== null
    ? Number(player.lat)
    : null;
  const lng = isValidCoord(body.lat, body.lng)
    ? Number(body.lng)
    : player.lng !== null
    ? Number(player.lng)
    : null;

  const db = getDb();
  const inserted = await db.sql<CalloutRow>`
    INSERT INTO callouts (room_code, player_id, player_name, player_role, team_only, kind, code, message, lat, lng)
    VALUES (
      ${code},
      ${player.id},
      ${player.name},
      ${role},
      TRUE,
      'callout',
      ${preset.code},
      ${`${preset.emoji} ${preset.message}`},
      ${lat},
      ${lng}
    )
    RETURNING *
  `;

  return jsonResponse({ ok: true, callout: mapCalloutRow(inserted[0]) }, 201);
};

export const config: Config = {
  path: "/api/rooms/:code/callout",
  method: ["POST"],
};
