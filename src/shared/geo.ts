import type { RadarState, RoomState } from "./types.ts";

const EARTH_RADIUS_M = 6371000;

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Haversine distance in meters between two WGS84 points */
export function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

/** Initial bearing in degrees (0-360) from point 1 to point 2 */
export function bearingDegrees(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.cos(toRad(lng2 - lng1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Move a point by distanceM along bearingDeg */
export function movePoint(
  lat: number,
  lng: number,
  distanceM: number,
  bearingDeg: number
): { lat: number; lng: number } {
  const angularDist = distanceM / EARTH_RADIUS_M;
  const bearingRad = toRad(bearingDeg);
  const lat1 = toRad(lat);
  const lng1 = toRad(lng);

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angularDist) +
      Math.cos(lat1) * Math.sin(angularDist) * Math.cos(bearingRad)
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(bearingRad) * Math.sin(angularDist) * Math.cos(lat1),
      Math.cos(angularDist) - Math.sin(lat1) * Math.sin(lat2)
    );

  return { lat: toDeg(lat2), lng: toDeg(lng2) };
}

/** Compute deterministic radar, reveal cycle, and shrinking safe zone state */
export function computeRadarState(room: RoomState, nowMs: number): RadarState {
  if (room.status !== "playing" || !room.startedAt || !room.endsAt) {
    return {
      elapsedSec: 0,
      remainingSec: room.durationSec,
      inHeadStart: false,
      headStartRemainingSec: room.headStartSec,
      isRevealActive: false,
      revealRemainingSec: 0,
      nextRevealInSec: room.revealIntervalSec,
      revealProgress: 0,
      currentRadiusM: room.initialRadiusM,
      isShrinking: false,
      shrinkStartInSec: room.shrinkStartSec,
      shrinkProgress: 0,
    };
  }

  const startedMs = new Date(room.startedAt).getTime();
  const endsMs = new Date(room.endsAt).getTime();
  const elapsedSec = Math.max(0, (nowMs - startedMs) / 1000);
  const remainingSec = Math.max(0, (endsMs - nowMs) / 1000);

  // Head start phase (runners scatter before hunters can capture or first reveal)
  const inHeadStart = elapsedSec < room.headStartSec;
  const headStartRemainingSec = Math.max(0, room.headStartSec - elapsedSec);

  // Periodic "位置バレ" (Reveal) cycle starts after headStartSec
  const interval = Math.max(15, room.revealIntervalSec);
  const duration = Math.min(interval - 3, Math.max(4, room.revealDurationSec));

  let isRevealActive = false;
  let revealRemainingSec = 0;
  let nextRevealInSec = 0;
  let revealProgress = 0;

  if (inHeadStart) {
    isRevealActive = false;
    nextRevealInSec = headStartRemainingSec + interval;
    revealProgress = 0;
  } else {
    const postHead = elapsedSec - room.headStartSec;
    // First reveal triggers after one interval from head start end
    if (postHead < interval) {
      isRevealActive = false;
      nextRevealInSec = interval - postHead;
      revealProgress = postHead / interval;
    } else {
      const cyclePos = (postHead - interval) % interval;
      if (cyclePos < duration) {
        isRevealActive = true;
        revealRemainingSec = duration - cyclePos;
        nextRevealInSec = 0;
        revealProgress = 1;
      } else {
        isRevealActive = false;
        nextRevealInSec = interval - cyclePos;
        revealProgress = (cyclePos - duration) / Math.max(1, interval - duration);
      }
    }
  }

  // Shrinking safe zone calculation
  const shrinkStart = Math.min(room.durationSec - 10, Math.max(0, room.shrinkStartSec));
  const shrinkSpan = Math.max(10, room.durationSec - shrinkStart);
  let isShrinking = false;
  let shrinkStartInSec = Math.max(0, shrinkStart - elapsedSec);
  let shrinkProgress = 0;
  let currentRadiusM = room.initialRadiusM;

  if (elapsedSec >= shrinkStart) {
    isShrinking = true;
    shrinkStartInSec = 0;
    shrinkProgress = Math.min(1, (elapsedSec - shrinkStart) / shrinkSpan);
    currentRadiusM =
      room.initialRadiusM -
      (room.initialRadiusM - room.minRadiusM) * shrinkProgress;
  }

  return {
    elapsedSec,
    remainingSec,
    inHeadStart,
    headStartRemainingSec,
    isRevealActive,
    revealRemainingSec,
    nextRevealInSec,
    revealProgress,
    currentRadiusM: Math.round(currentRadiusM),
    isShrinking,
    shrinkStartInSec,
    shrinkProgress,
  };
}

export function formatTimeMMSS(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)}km`;
  }
  return `${Math.round(meters)}m`;
}
