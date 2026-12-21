import type { CalloutCode, PlayerRole } from "./types.ts";

export interface PresetCallout {
  code: CalloutCode;
  label: string;
  message: string;
  emoji: string;
}

export const HUNTER_CALLOUTS: PresetCallout[] = [
  { code: "spotted", label: "見つけた", message: "逃走者を発見！", emoji: "👁️" },
  { code: "here", label: "ここに来て", message: "ここに合流して！", emoji: "📍" },
  { code: "chasing", label: "追跡中", message: "今追いかけてる！", emoji: "🏃" },
  { code: "copy", label: "了解", message: "了解、向かう！", emoji: "👍" },
];

export const RUNNER_CALLOUTS: PresetCallout[] = [
  { code: "danger", label: "鬼が近い", message: "近くに鬼がいる！注意！", emoji: "⚠️" },
  { code: "here", label: "ここにいる", message: "今ここに隠れてる", emoji: "📍" },
  { code: "help", label: "助けて", message: "追われてる！カバー求む！", emoji: "🆘" },
  { code: "copy", label: "了解", message: "了解！移動する！", emoji: "👍" },
];

export function getPresetsForRole(role: PlayerRole): PresetCallout[] {
  return role === "hunter" ? HUNTER_CALLOUTS : RUNNER_CALLOUTS;
}
