import type {
  CalloutCode,
  GameMode,
  PlayerRole,
  RoomSettings,
  SessionCredentials,
  SyncResponse,
} from "../shared/types.ts";

const SESSION_KEY = "tagradar_session_v1";
const NICKNAME_KEY = "tagradar_nickname_v1";

export function loadSavedSession(): SessionCredentials | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SessionCredentials;
    if (parsed.roomCode && parsed.playerId && parsed.token) return parsed;
    return null;
  } catch {
    return null;
  }
}

export function saveSession(creds: SessionCredentials | null): void {
  if (!creds) {
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(creds));
}

export function loadSavedNickname(): string {
  return localStorage.getItem(NICKNAME_KEY) ?? "";
}

export function saveNickname(name: string): void {
  localStorage.setItem(NICKNAME_KEY, name);
}

async function requestJson<T>(
  url: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (options.token) {
    headers["x-player-token"] = options.token;
  }
  const res = await fetch(url, {
    method: options.method ?? "POST",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = { error: text || `HTTP ${res.status}` };
  }

  if (!res.ok) {
    const err = new Error(
      typeof data.error === "string" ? data.error : `通信エラー (${res.status})`
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return data as T;
}

export async function createRoom(params: {
  playerName: string;
  centerLat?: number;
  centerLng?: number;
  mode?: GameMode;
  durationSec?: number;
  initialRadiusM?: number;
}): Promise<SessionCredentials> {
  const data = await requestJson<{
    roomCode: string;
    playerId: string;
    token: string;
    playerName: string;
  }>("/api/rooms", { body: params });

  return {
    roomCode: data.roomCode,
    playerId: data.playerId,
    token: data.token,
    playerName: data.playerName,
  };
}

export async function joinRoom(params: {
  roomCode: string;
  playerName: string;
  lat?: number;
  lng?: number;
}): Promise<SessionCredentials> {
  const code = params.roomCode.trim().toUpperCase();
  const data = await requestJson<{
    roomCode: string;
    playerId: string;
    token: string;
    playerName: string;
  }>(`/api/rooms/${encodeURIComponent(code)}/join`, {
    body: {
      playerName: params.playerName,
      lat: params.lat,
      lng: params.lng,
    },
  });

  return {
    roomCode: data.roomCode,
    playerId: data.playerId,
    token: data.token,
    playerName: data.playerName,
  };
}

export async function syncRoom(
  creds: SessionCredentials,
  geo: {
    lat: number | null;
    lng: number | null;
    accuracy: number | null;
    heading: number | null;
  }
): Promise<SyncResponse> {
  return requestJson<SyncResponse>(
    `/api/rooms/${encodeURIComponent(creds.roomCode)}/sync`,
    {
      token: creds.token,
      body: geo,
    }
  );
}

export async function sendRoomAction(
  creds: SessionCredentials,
  payload:
    | ({ action: "update_settings" } & Partial<RoomSettings>)
    | { action: "set_role"; targetPlayerId?: string; role: PlayerRole }
    | { action: "randomize_hunters"; hunterCount: number }
    | { action: "add_bot"; role: PlayerRole }
    | { action: "remove_bot"; targetPlayerId: string }
    | { action: "start_game" }
    | { action: "end_game" }
    | { action: "reset_lobby" }
    | { action: "self_capture" }
    | { action: "leave" }
): Promise<{ ok: boolean; hunterNames?: string[] }> {
  return requestJson<{ ok: boolean; hunterNames?: string[] }>(
    `/api/rooms/${encodeURIComponent(creds.roomCode)}/action`,
    {
      token: creds.token,
      body: payload,
    }
  );
}

export async function captureRunner(
  creds: SessionCredentials,
  targetPlayerId: string
): Promise<{ ok: boolean; capturedName: string; remainingRunners: number }> {
  return requestJson(
    `/api/rooms/${encodeURIComponent(creds.roomCode)}/capture`,
    {
      token: creds.token,
      body: { targetPlayerId },
    }
  );
}

export async function sendCallout(
  creds: SessionCredentials,
  code: CalloutCode,
  coords?: { lat: number | null; lng: number | null }
): Promise<{ ok: boolean }> {
  return requestJson(
    `/api/rooms/${encodeURIComponent(creds.roomCode)}/callout`,
    {
      token: creds.token,
      body: {
        code,
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
      },
    }
  );
}
