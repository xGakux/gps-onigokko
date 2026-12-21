export type GameMode = "swap" | "infection" | "normal";
export type RoomStatus = "lobby" | "playing" | "finished";
export type PlayerRole = "hunter" | "runner";
export type PlayerStatus = "alive" | "captured";
export type WinnerSide = "hunters" | "runners" | null;

export type CalloutCode =
  | "spotted"
  | "here"
  | "chasing"
  | "danger"
  | "help"
  | "copy"
  | "captured"
  | "reveal"
  | "shrink"
  | "started";

export interface RoomSettings {
  mode: GameMode;
  centerLat: number;
  centerLng: number;
  initialRadiusM: number;
  minRadiusM: number;
  durationSec: number;
  headStartSec: number;
  revealIntervalSec: number;
  revealDurationSec: number;
  shrinkStartSec: number;
  captureRadiusM: number;
}

export interface RoomState extends RoomSettings {
  code: string;
  hostPlayerId: string;
  status: RoomStatus;
  winner: WinnerSide;
  startedAt: string | null;
  endsAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface RadarState {
  elapsedSec: number;
  remainingSec: number;
  inHeadStart: boolean;
  headStartRemainingSec: number;
  isRevealActive: boolean;
  revealRemainingSec: number;
  nextRevealInSec: number;
  revealProgress: number;
  currentRadiusM: number;
  isShrinking: boolean;
  shrinkStartInSec: number;
  shrinkProgress: number;
}

export interface PublicPlayer {
  id: string;
  name: string;
  role: PlayerRole;
  status: PlayerStatus;
  isBot: boolean;
  isVisible: boolean;
  isGhost: boolean;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  heading: number | null;
  lastRevealedAt: string | null;
  outOfZone: boolean;
  capturesCount: number;
  distanceM: number;
  capturedAt: string | null;
  distanceFromMeM: number | null;
  canCapture: boolean;
  captureCooldownSec?: number;
  online: boolean;
}

export interface CalloutItem {
  id: number;
  playerId: string;
  playerName: string;
  playerRole: PlayerRole | "system";
  teamOnly: boolean;
  kind: "callout" | "system" | "capture";
  code: CalloutCode;
  message: string;
  lat: number | null;
  lng: number | null;
  createdAt: string;
}

export interface SyncResponse {
  serverTime: string;
  room: RoomState;
  me: PublicPlayer;
  players: PublicPlayer[];
  callouts: CalloutItem[];
  radar: RadarState;
  nearestRunnerM: number | null;
  nearestHunterM: number | null;
}

export interface SessionCredentials {
  roomCode: string;
  playerId: string;
  token: string;
  playerName: string;
}
