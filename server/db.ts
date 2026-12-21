import { getDatabase } from "@netlify/database";
import type {
  CalloutCode,
  CalloutItem,
  GameMode,
  PlayerRole,
  PlayerStatus,
  RoomState,
  RoomStatus,
  WinnerSide,
} from "../src/shared/types.ts";

let dbInstance: ReturnType<typeof getDatabase> | null = null;

export function getDb() {
  if (!dbInstance) {
    dbInstance = getDatabase();
  }
  return dbInstance;
}

export interface RoomRow {
  code: string;
  host_player_id: string;
  status: string;
  mode: string;
  center_lat: number;
  center_lng: number;
  initial_radius_m: number;
  min_radius_m: number;
  duration_sec: number;
  head_start_sec: number;
  reveal_interval_sec: number;
  reveal_duration_sec: number;
  shrink_start_sec: number;
  capture_radius_m: number;
  started_at: string | Date | null;
  ends_at: string | Date | null;
  finished_at: string | Date | null;
  winner: string | null;
  last_bot_tick_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface PlayerRow {
  id: string;
  room_code: string;
  token: string;
  name: string;
  role: string;
  status: string;
  is_bot: boolean;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  heading: number | null;
  last_revealed_lat: number | null;
  last_revealed_lng: number | null;
  last_revealed_at: string | Date | null;
  captured_at: string | Date | null;
  captured_by: string | null;
  captures_count: number;
  distance_m: number;
  out_of_zone: boolean;
  last_seen_at: string | Date;
  created_at: string | Date;
}

export interface CalloutRow {
  id: number | string;
  room_code: string;
  player_id: string;
  player_name: string;
  player_role: string;
  team_only: boolean;
  kind: string;
  code: string;
  message: string;
  lat: number | null;
  lng: number | null;
  created_at: string | Date;
}

export function toIso(val: string | Date | null | undefined): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  return new Date(val).toISOString();
}

export function mapRoomRow(row: RoomRow): RoomState {
  return {
    code: row.code,
    hostPlayerId: row.host_player_id,
    status: row.status as RoomStatus,
    mode: row.mode as GameMode,
    centerLat: Number(row.center_lat),
    centerLng: Number(row.center_lng),
    initialRadiusM: Number(row.initial_radius_m),
    minRadiusM: Number(row.min_radius_m),
    durationSec: Number(row.duration_sec),
    headStartSec: Number(row.head_start_sec),
    revealIntervalSec: Number(row.reveal_interval_sec),
    revealDurationSec: Number(row.reveal_duration_sec),
    shrinkStartSec: Number(row.shrink_start_sec),
    captureRadiusM: Number(row.capture_radius_m),
    startedAt: toIso(row.started_at),
    endsAt: toIso(row.ends_at),
    finishedAt: toIso(row.finished_at),
    winner: (row.winner as WinnerSide) ?? null,
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
  };
}

export function mapCalloutRow(row: CalloutRow): CalloutItem {
  return {
    id: Number(row.id),
    playerId: row.player_id,
    playerName: row.player_name,
    playerRole: row.player_role as PlayerRole | "system",
    teamOnly: Boolean(row.team_only),
    kind: row.kind as "callout" | "system" | "capture",
    code: row.code as CalloutCode,
    message: row.message,
    lat: row.lat !== null && row.lat !== undefined ? Number(row.lat) : null,
    lng: row.lng !== null && row.lng !== undefined ? Number(row.lng) : null,
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
  };
}

export function asPlayerRole(role: string): PlayerRole {
  return role === "hunter" ? "hunter" : "runner";
}

export function asPlayerStatus(status: string): PlayerStatus {
  return status === "captured" ? "captured" : "alive";
}
