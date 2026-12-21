import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const PORT = Number(process.env.PORT || 3000);
const DIST_DIR = path.resolve(process.cwd(), "dist");
const EARTH_RADIUS_M = 6371000;
const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const BOT_NAMES = [
  "ボット・カイト",
  "ボット・ソラ",
  "ボット・レン",
  "ボット・ミオ",
  "ボット・ハル",
  "ボット・アオイ",
  "ボット・ユイ",
  "ボット・タクミ",
  "ボット・リク",
  "ボット・サクラ",
];

const HUNTER_CALLOUTS = [
  { code: "spotted", message: "👁️ 逃走者を発見！" },
  { code: "here", message: "📍 ここに合流して！" },
  { code: "chasing", message: "🏃 今追いかけてる！" },
  { code: "copy", message: "👍 了解、向かう！" },
];

const RUNNER_CALLOUTS = [
  { code: "danger", message: "⚠️ 近くに鬼がいる！注意！" },
  { code: "here", message: "📍 今ここに隠れてる" },
  { code: "help", message: "🆘 追われてる！カバー求む！" },
  { code: "copy", message: "👍 了解！移動する！" },
];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

/** @type {Map<string, any>} */
const rooms = new Map();
let nextCalloutId = 1;

// Clean up rooms idle for > 6 hours
setInterval(() => {
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  for (const [code, room] of rooms.entries()) {
    if (room.updatedAtMs < cutoff) rooms.delete(code);
  }
}, 10 * 60 * 1000).unref();

function toRad(deg) {
  return (deg * Math.PI) / 180;
}
function toDeg(rad) {
  return (rad * 180) / Math.PI;
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDegrees(lat1, lng1, lat2, lng2) {
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function movePoint(lat, lng, distanceM, bearingDeg) {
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

function generateRoomCode() {
  for (let tries = 0; tries < 20; tries++) {
    const bytes = crypto.randomBytes(6);
    let code = "";
    for (let i = 0; i < 6; i++) {
      code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}

function generateId(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

function generateToken() {
  return crypto.randomBytes(24).toString("hex");
}

function sanitizeName(raw, fallback = "プレイヤー") {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim().slice(0, 16);
  return trimmed.length > 0 ? trimmed : fallback;
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function isValidCoord(lat, lng) {
  const a = Number(lat);
  const b = Number(lng);
  return Number.isFinite(a) && Number.isFinite(b) && a >= -90 && a <= 90 && b >= -180 && b <= 180;
}

function computeRadarState(room, nowMs) {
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

  const inHeadStart = elapsedSec < room.headStartSec;
  const headStartRemainingSec = Math.max(0, room.headStartSec - elapsedSec);

  const interval = Math.max(15, room.revealIntervalSec);
  const duration = Math.min(interval - 3, Math.max(4, room.revealDurationSec));

  let isRevealActive = false;
  let revealRemainingSec = 0;
  let nextRevealInSec = 0;
  let revealProgress = 0;

  if (inHeadStart) {
    nextRevealInSec = headStartRemainingSec + interval;
  } else {
    const postHead = elapsedSec - room.headStartSec;
    if (postHead < interval) {
      nextRevealInSec = interval - postHead;
      revealProgress = postHead / interval;
    } else {
      const cyclePos = (postHead - interval) % interval;
      if (cyclePos < duration) {
        isRevealActive = true;
        revealRemainingSec = duration - cyclePos;
        revealProgress = 1;
      } else {
        nextRevealInSec = interval - cyclePos;
        revealProgress = (cyclePos - duration) / Math.max(1, interval - duration);
      }
    }
  }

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
      room.initialRadiusM - (room.initialRadiusM - room.minRadiusM) * shrinkProgress;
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

function serializeRoom(room) {
  return {
    code: room.code,
    hostPlayerId: room.hostPlayerId,
    status: room.status,
    mode: room.mode,
    centerLat: room.centerLat,
    centerLng: room.centerLng,
    initialRadiusM: room.initialRadiusM,
    minRadiusM: room.minRadiusM,
    durationSec: room.durationSec,
    headStartSec: room.headStartSec,
    revealIntervalSec: room.revealIntervalSec,
    revealDurationSec: room.revealDurationSec,
    shrinkStartSec: room.shrinkStartSec,
    captureRadiusM: room.captureRadiusM,
    startedAt: room.startedAt,
    endsAt: room.endsAt,
    finishedAt: room.finishedAt,
    winner: room.winner,
    createdAt: room.createdAt,
  };
}

function tickBots(room, radar, nowMs) {
  if (room.status !== "playing") return;
  const bots = room.players.filter((p) => p.isBot && p.status === "alive");
  if (bots.length === 0) return;

  const dtSec = room.lastBotTickMs ? Math.min(3, (nowMs - room.lastBotTickMs) / 1000) : 1.5;
  if (room.lastBotTickMs && dtSec < 1.1) return;
  room.lastBotTickMs = nowMs;

  const stepSec = Math.max(1, dtSec);
  const aliveHunters = room.players.filter(
    (p) => p.role === "hunter" && p.status === "alive" && p.lat !== null && p.lng !== null
  );
  const aliveRunners = room.players.filter(
    (p) => p.role === "runner" && p.status === "alive" && p.lat !== null && p.lng !== null
  );

  for (const bot of bots) {
    const curLat = bot.lat ?? room.centerLat;
    const curLng = bot.lng ?? room.centerLng;
    const distFromCenter = distanceMeters(curLat, curLng, room.centerLat, room.centerLng);
    let targetBearing = (bot.heading ?? Math.random() * 360) + (Math.random() - 0.5) * 40;
    let speedMps = bot.role === "hunter" ? 3.8 : 3.2;

    if (bot.role === "hunter" && radar.inHeadStart) {
      speedMps = 0.6;
    } else if (distFromCenter > radar.currentRadiusM * 0.85) {
      targetBearing = bearingDegrees(curLat, curLng, room.centerLat, room.centerLng);
      speedMps = 4.2;
    } else if (bot.role === "hunter") {
      let best = null;
      for (const r of aliveRunners) {
        const canSee = radar.isRevealActive || r.outOfZone;
        const rLat = canSee ? r.lat : r.lastRevealedLat;
        const rLng = canSee ? r.lng : r.lastRevealedLng;
        if (rLat !== null && rLng !== null) {
          const d = distanceMeters(curLat, curLng, rLat, rLng);
          if (!best || d < best.d) best = { lat: rLat, lng: rLng, d };
        }
      }
      if (best) targetBearing = bearingDegrees(curLat, curLng, best.lat, best.lng);
    } else {
      let closestHunter = null;
      for (const h of aliveHunters) {
        const d = distanceMeters(curLat, curLng, h.lat, h.lng);
        if (d < 120 && (!closestHunter || d < closestHunter.d)) {
          closestHunter = { lat: h.lat, lng: h.lng, d };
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
    bot.lat = next.lat;
    bot.lng = next.lng;
    bot.heading = targetBearing;
    bot.distanceM += stepM;
    bot.outOfZone =
      distanceMeters(next.lat, next.lng, room.centerLat, room.centerLng) >
      radar.currentRadiusM;
    bot.lastSeenMs = nowMs;
  }
}

function evaluateGame(room, nowMs) {
  const radar = computeRadarState(room, nowMs);
  if (room.status === "playing") {
    const aliveRunners = room.players.filter(
      (p) => p.role === "runner" && p.status === "alive"
    );
    if (aliveRunners.length === 0) {
      room.status = "finished";
      room.winner = "hunters";
      room.finishedAt = new Date(nowMs).toISOString();
    } else if (radar.remainingSec <= 0) {
      room.status = "finished";
      room.winner = "runners";
      room.finishedAt = new Date(nowMs).toISOString();
    } else if (radar.isRevealActive) {
      for (const r of aliveRunners) {
        if (r.lat !== null && r.lng !== null) {
          const lastMs = r.lastRevealedAt ? new Date(r.lastRevealedAt).getTime() : 0;
          if (nowMs - lastMs > 2500) {
            r.lastRevealedLat = r.lat;
            r.lastRevealedLng = r.lng;
            r.lastRevealedAt = new Date(nowMs).toISOString();
          }
        }
      }
    }
  }
  return radar;
}

function buildSync(room, caller, radar, nowMs) {
  const isSpectator = caller.status === "captured" || room.status !== "playing";
  const threeMinAgo = nowMs - 3 * 60 * 1000;
  const visibleCallouts = room.callouts
    .filter((c) => new Date(c.createdAt).getTime() >= threeMinAgo)
    .filter((c) => !c.teamOnly || isSpectator || c.playerRole === caller.role)
    .slice(-30);

  let nearestRunnerM = null;
  let nearestHunterM = null;

  const publicPlayers = room.players.map((p) => {
    const isSelf = p.id === caller.id;
    const isTeammate = p.role === caller.role;
    const online = p.isBot || nowMs - p.lastSeenMs < 20000;

    let actualDist = null;
    if (!isSelf && caller.lat !== null && caller.lng !== null && p.lat !== null && p.lng !== null) {
      actualDist = distanceMeters(caller.lat, caller.lng, p.lat, p.lng);
    }

    if (
      room.status === "playing" &&
      caller.status === "alive" &&
      p.status === "alive" &&
      actualDist !== null
    ) {
      if (
        caller.role === "hunter" &&
        p.role === "runner" &&
        actualDist <= Math.max(100, room.captureRadiusM + 40)
      ) {
        nearestRunnerM = nearestRunnerM === null ? actualDist : Math.min(nearestRunnerM, actualDist);
      }
      if (caller.role === "runner" && p.role === "hunter" && actualDist <= 60) {
        nearestHunterM = nearestHunterM === null ? actualDist : Math.min(nearestHunterM, actualDist);
      }
    }

    let isVisible = false;
    let isGhost = false;
    if (isSelf || isSpectator || isTeammate) {
      isVisible = true;
    } else if (caller.role === "hunter" && p.role === "runner") {
      if (
        radar.isRevealActive ||
        p.outOfZone ||
        (actualDist !== null && actualDist <= room.captureRadiusM + 10)
      ) {
        isVisible = true;
      } else if (p.lastRevealedLat !== null && p.lastRevealedLng !== null) {
        isGhost = true;
      }
    } else if (caller.role === "runner" && p.role === "hunter") {
      if (radar.isRevealActive || (actualDist !== null && actualDist <= 35)) {
        isVisible = true;
      }
    }

    const callerCooldownSec =
      caller.tagCooldownUntilMs && caller.tagCooldownUntilMs > nowMs
        ? Math.ceil((caller.tagCooldownUntilMs - nowMs) / 1000)
        : 0;

    const canCapture =
      room.status === "playing" &&
      !radar.inHeadStart &&
      callerCooldownSec === 0 &&
      caller.role === "hunter" &&
      caller.status === "alive" &&
      p.role === "runner" &&
      p.status === "alive" &&
      actualDist !== null &&
      actualDist <= room.captureRadiusM;

    return {
      id: p.id,
      name: p.name,
      role: p.role,
      status: p.status,
      isBot: p.isBot,
      isVisible,
      isGhost,
      lat: isVisible ? p.lat : isGhost ? p.lastRevealedLat : null,
      lng: isVisible ? p.lng : isGhost ? p.lastRevealedLng : null,
      accuracy: isVisible ? p.accuracy : null,
      heading: isVisible ? p.heading : null,
      lastRevealedAt: p.lastRevealedAt,
      outOfZone: p.outOfZone,
      capturesCount: p.capturesCount,
      distanceM: Math.round(p.distanceM),
      capturedAt: p.capturedAt,
      distanceFromMeM: isVisible && actualDist !== null ? Math.round(actualDist) : null,
      canCapture,
      captureCooldownSec: isSelf ? callerCooldownSec : 0,
      online,
    };
  });

  const me = publicPlayers.find((p) => p.id === caller.id);
  return {
    serverTime: new Date(nowMs).toISOString(),
    room: serializeRoom(room),
    me,
    players: publicPlayers,
    callouts: visibleCallouts,
    radar,
    nearestRunnerM: nearestRunnerM !== null ? Math.round(nearestRunnerM) : null,
    nearestHunterM: nearestHunterM !== null ? Math.round(nearestHunterM) : null,
  };
}

function sendJson(res, data, status = 200) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 256) reject(new Error("Payload too large"));
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function isDefaultTokyoCenter(lat, lng) {
  return Math.abs(lat - 35.6717) < 0.0005 && Math.abs(lng - 139.6949) < 0.0005;
}

function ensureHostInsideZone(room, host) {
  if (!host || host.lat === null || host.lng === null) return;
  const dist = distanceMeters(host.lat, host.lng, room.centerLat, room.centerLng);
  if (isDefaultTokyoCenter(room.centerLat, room.centerLng) && dist > 100) {
    room.centerLat = host.lat;
    room.centerLng = host.lng;
    return;
  }
  if (dist > room.initialRadiusM - 20) {
    if (dist <= 9500) {
      room.initialRadiusM = Math.min(
        10000,
        Math.max(room.initialRadiusM, Math.ceil((dist + 40) / 25) * 25)
      );
    } else {
      room.centerLat = host.lat;
      room.centerLng = host.lng;
    }
  }
}

function authRoom(code, req) {
  const room = rooms.get(code.toUpperCase());
  if (!room) return null;
  const token = String(req.headers["x-player-token"] ?? "").trim();
  if (!token) return null;
  const player = room.players.find((p) => p.token === token);
  if (!player) return null;
  return { room, player };
}

async function handleApi(req, res, pathname) {
  if (req.method !== "POST") {
    return sendJson(res, { error: "Method not allowed" }, 405);
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, { error: "Invalid JSON body" }, 400);
  }

  // POST /api/rooms
  if (pathname === "/api/rooms") {
    const playerName = sanitizeName(body.playerName, "ホスト");
    const hasCoords = isValidCoord(body.centerLat, body.centerLng);
    const centerLat = hasCoords ? Number(body.centerLat) : 35.6717;
    const centerLng = hasCoords ? Number(body.centerLng) : 139.6949;
    const initialRadiusM = Math.round(clampNumber(body.initialRadiusM, 50, 10000, 250));
    const minRadiusM = Math.round(
      clampNumber(body.minRadiusM, 20, Math.max(20, initialRadiusM - 20), Math.min(40, initialRadiusM))
    );
    const durationSec = Math.round(clampNumber(body.durationSec, 60, 7200, 600));
    const revealIntervalSec = Math.round(clampNumber(body.revealIntervalSec, 15, 300, 45));
    const code = generateRoomCode();
    const hostId = generateId("pl");
    const token = generateToken();
    const nowIso = new Date().toISOString();

    const room = {
      code,
      hostPlayerId: hostId,
      status: "lobby",
      mode:
        body.mode === "normal" || body.mode === "swap" || body.mode === "infection"
          ? body.mode
          : "swap",
      centerLat,
      centerLng,
      initialRadiusM,
      minRadiusM,
      durationSec,
      headStartSec: Math.round(clampNumber(body.headStartSec, 0, 120, 15)),
      revealIntervalSec,
      revealDurationSec: Math.round(
        clampNumber(body.revealDurationSec, 4, Math.max(4, revealIntervalSec - 5), 10)
      ),
      shrinkStartSec: Math.round(
        clampNumber(body.shrinkStartSec, 0, Math.max(0, durationSec - 30), 60)
      ),
      captureRadiusM: Math.round(clampNumber(body.captureRadiusM, 5, 150, 30)),
      startedAt: null,
      endsAt: null,
      finishedAt: null,
      winner: null,
      createdAt: nowIso,
      updatedAtMs: Date.now(),
      lastBotTickMs: 0,
      players: [
        {
          id: hostId,
          token,
          name: playerName,
          role: "hunter",
          status: "alive",
          isBot: false,
          lat: centerLat,
          lng: centerLng,
          accuracy: null,
          heading: null,
          lastRevealedLat: null,
          lastRevealedLng: null,
          lastRevealedAt: null,
          capturedAt: null,
          capturedBy: null,
          capturesCount: 0,
          distanceM: 0,
          outOfZone: false,
          lastSeenMs: Date.now(),
        },
      ],
      callouts: [],
    };
    rooms.set(code, room);

    return sendJson(
      res,
      { roomCode: code, playerId: hostId, token, playerName, room: serializeRoom(room) },
      201
    );
  }

  const match = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)\/(join|action|sync|capture|callout)$/);
  if (!match) {
    return sendJson(res, { error: "Not found" }, 404);
  }
  const code = match[1].toUpperCase();
  const endpoint = match[2];

  // POST /api/rooms/:code/join
  if (endpoint === "join") {
    const room = rooms.get(code);
    if (!room) return sendJson(res, { error: "指定されたルームが見つかりません" }, 404);
    if (room.status === "playing") {
      return sendJson(res, { error: "このルームはすでに試合中です" }, 409);
    }
    if (room.players.length >= 30) {
      return sendJson(res, { error: "ルームが満員です（最大30人）" }, 409);
    }
    const playerName = sanitizeName(body.playerName, "ランナー");
    const playerId = generateId("pl");
    const token = generateToken();
    const hasCoords = isValidCoord(body.lat, body.lng);
    room.players.push({
      id: playerId,
      token,
      name: playerName,
      role: "runner",
      status: "alive",
      isBot: false,
      lat: hasCoords ? Number(body.lat) : room.centerLat,
      lng: hasCoords ? Number(body.lng) : room.centerLng,
      accuracy: null,
      heading: null,
      lastRevealedLat: null,
      lastRevealedLng: null,
      lastRevealedAt: null,
      capturedAt: null,
      capturedBy: null,
      capturesCount: 0,
      distanceM: 0,
      outOfZone: false,
      lastSeenMs: Date.now(),
    });
    room.updatedAtMs = Date.now();

    return sendJson(
      res,
      { roomCode: code, playerId, token, playerName, room: serializeRoom(room) },
      201
    );
  }

  const auth = authRoom(code, req);
  if (!auth) return sendJson(res, { error: "認証に失敗しました" }, 401);
  const { room, player } = auth;
  const isHost = room.hostPlayerId === player.id;
  room.updatedAtMs = Date.now();

  // POST /api/rooms/:code/action
  if (endpoint === "action") {
    const action = String(body.action ?? "");
    if (action === "update_settings") {
      if (!isHost) return sendJson(res, { error: "ホストのみ設定を変更できます" }, 403);
      if (room.status !== "lobby") return sendJson(res, { error: "試合中は設定を変更できません" }, 409);
      if (body.mode === "normal" || body.mode === "infection" || body.mode === "swap") {
        room.mode = body.mode;
      }
      if (isValidCoord(body.centerLat, body.centerLng)) {
        room.centerLat = Number(body.centerLat);
        room.centerLng = Number(body.centerLng);
      }
      room.initialRadiusM = Math.round(clampNumber(body.initialRadiusM, 50, 10000, room.initialRadiusM));
      room.minRadiusM = Math.round(
        clampNumber(
          body.minRadiusM,
          20,
          Math.max(20, room.initialRadiusM - 10),
          Math.min(room.minRadiusM, room.initialRadiusM - 10)
        )
      );
      room.durationSec = Math.round(clampNumber(body.durationSec, 60, 7200, room.durationSec));
      room.headStartSec = Math.round(clampNumber(body.headStartSec, 0, 120, room.headStartSec));
      room.revealIntervalSec = Math.round(
        clampNumber(body.revealIntervalSec, 15, 300, room.revealIntervalSec)
      );
      room.revealDurationSec = Math.round(
        clampNumber(body.revealDurationSec, 4, Math.max(4, room.revealIntervalSec - 5), room.revealDurationSec)
      );
      room.shrinkStartSec = Math.round(
        clampNumber(body.shrinkStartSec, 0, Math.max(0, room.durationSec - 20), room.shrinkStartSec)
      );
      room.captureRadiusM = Math.round(clampNumber(body.captureRadiusM, 5, 150, room.captureRadiusM));

      // Always keep the host's real location inside the play zone
      ensureHostInsideZone(room, player);
      room.minRadiusM = Math.min(room.minRadiusM, Math.max(20, room.initialRadiusM - 10));
      return sendJson(res, { ok: true });
    }

    if (action === "set_role") {
      if (room.status !== "lobby") return sendJson(res, { error: "ロビーでのみ役割を変更できます" }, 409);
      const targetId = String(body.targetPlayerId ?? player.id);
      if (!isHost && targetId !== player.id) {
        return sendJson(res, { error: "他プレイヤーの役割はホストのみ変更できます" }, 403);
      }
      const target = room.players.find((p) => p.id === targetId);
      if (target) target.role = body.role === "hunter" ? "hunter" : "runner";
      return sendJson(res, { ok: true });
    }

    if (action === "randomize_hunters") {
      if (!isHost) return sendJson(res, { error: "ホストのみランダム選出できます" }, 403);
      if (room.status !== "lobby") return sendJson(res, { error: "ロビーでのみ実行できます" }, 409);
      if (room.players.length < 2) {
        return sendJson(res, { error: "ランダム選出には2人以上の参加者が必要です" }, 400);
      }
      const maxHunters = room.players.length - 1;
      const hunterCount = Math.round(clampNumber(body.hunterCount, 1, maxHunters, 1));
      const shuffled = [...room.players];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = crypto.randomInt(0, i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      const hunterIds = new Set(shuffled.slice(0, hunterCount).map((p) => p.id));
      for (const p of room.players) {
        p.role = hunterIds.has(p.id) ? "hunter" : "runner";
      }
      const hunterNames = room.players
        .filter((p) => p.role === "hunter")
        .map((p) => p.name);
      return sendJson(res, { ok: true, hunterNames });
    }

    if (action === "add_bot") {
      if (!isHost) return sendJson(res, { error: "ホストのみボットを追加できます" }, 403);
      const existingBots = room.players.filter((p) => p.isBot);
      if (existingBots.length >= 10) {
        return sendJson(res, { error: "ボットは最大10体までです" }, 409);
      }
      const role = body.role === "hunter" ? "hunter" : "runner";
      const botId = generateId("bot");
      const botName =
        BOT_NAMES[existingBots.length % BOT_NAMES.length] +
        (existingBots.length >= BOT_NAMES.length ? ` ${existingBots.length + 1}` : "");
      const spawnDist = (0.15 + Math.random() * 0.5) * room.initialRadiusM;
      const spawnBearing = Math.random() * 360;
      const pos = movePoint(room.centerLat, room.centerLng, spawnDist, spawnBearing);
      room.players.push({
        id: botId,
        token: generateToken(),
        name: botName,
        role,
        status: "alive",
        isBot: true,
        lat: pos.lat,
        lng: pos.lng,
        accuracy: 5,
        heading: spawnBearing,
        lastRevealedLat: null,
        lastRevealedLng: null,
        lastRevealedAt: null,
        capturedAt: null,
        capturedBy: null,
        capturesCount: 0,
        distanceM: 0,
        outOfZone: false,
        lastSeenMs: Date.now(),
      });
      return sendJson(res, { ok: true, botId });
    }

    if (action === "remove_bot") {
      if (!isHost) return sendJson(res, { error: "ホストのみボットを削除できます" }, 403);
      const targetId = String(body.targetPlayerId ?? "");
      room.players = room.players.filter((p) => !(p.id === targetId && p.isBot));
      return sendJson(res, { ok: true });
    }

    if (action === "start_game") {
      if (!isHost) return sendJson(res, { error: "ホストのみ試合を開始できます" }, 403);
      const hunters = room.players.filter((p) => p.role === "hunter");
      const runners = room.players.filter((p) => p.role === "runner");
      if (hunters.length === 0 || runners.length === 0) {
        return sendJson(
          res,
          { error: "鬼と逃走者がそれぞれ1人以上必要です（練習用ボット追加も使えます）" },
          400
        );
      }

      // Guarantee host (and nearby human players) are inside the play zone at match start
      ensureHostInsideZone(room, player);
      for (const hp of room.players) {
        if (!hp.isBot && hp.lat !== null && hp.lng !== null) {
          const d = distanceMeters(hp.lat, hp.lng, room.centerLat, room.centerLng);
          if (d > room.initialRadiusM - 20 && d <= 9500) {
            room.initialRadiusM = Math.min(
              10000,
              Math.ceil((d + 40) / 25) * 25
            );
          }
        }
      }

      for (const p of room.players) {
        p.status = "alive";
        p.lastRevealedLat = null;
        p.lastRevealedLng = null;
        p.lastRevealedAt = null;
        p.capturedAt = null;
        p.capturedBy = null;
        p.capturesCount = 0;
        p.distanceM = 0;
        p.outOfZone = false;
        p.tagCooldownUntilMs = 0;
        if (p.isBot) {
          const dist =
            p.role === "hunter"
              ? Math.random() * 25
              : (0.25 + Math.random() * 0.45) * room.initialRadiusM;
          const angle = Math.random() * 360;
          const pos = movePoint(room.centerLat, room.centerLng, dist, angle);
          p.lat = pos.lat;
          p.lng = pos.lng;
          p.heading = angle;
        }
      }
      const now = Date.now();
      room.status = "playing";
      room.winner = null;
      room.startedAt = new Date(now).toISOString();
      room.endsAt = new Date(now + room.durationSec * 1000).toISOString();
      room.finishedAt = null;
      room.lastBotTickMs = now;
      room.callouts = [
        {
          id: nextCalloutId++,
          playerId: "system",
          playerName: "システム",
          playerRole: "system",
          teamOnly: false,
          kind: "system",
          code: "started",
          message:
            room.headStartSec > 0
              ? `試合開始！${room.headStartSec}秒間の逃走猶予スタート！`
              : "試合開始！ハンティングスタート！",
          lat: null,
          lng: null,
          createdAt: new Date(now).toISOString(),
        },
      ];
      return sendJson(res, { ok: true });
    }

    if (action === "end_game") {
      if (!isHost) return sendJson(res, { error: "ホストのみ試合を終了できます" }, 403);
      const aliveRunners = room.players.filter((p) => p.role === "runner" && p.status === "alive");
      room.status = "finished";
      room.winner = aliveRunners.length === 0 ? "hunters" : "runners";
      room.finishedAt = new Date().toISOString();
      return sendJson(res, { ok: true });
    }

    if (action === "reset_lobby") {
      if (!isHost) return sendJson(res, { error: "ホストのみロビーに戻せます" }, 403);
      for (const p of room.players) {
        p.status = "alive";
        p.lastRevealedLat = null;
        p.lastRevealedLng = null;
        p.lastRevealedAt = null;
        p.capturedAt = null;
        p.capturedBy = null;
        p.capturesCount = 0;
        p.distanceM = 0;
        p.outOfZone = false;
        p.tagCooldownUntilMs = 0;
      }
      room.status = "lobby";
      room.winner = null;
      room.startedAt = null;
      room.endsAt = null;
      room.finishedAt = null;
      room.callouts = [];
      return sendJson(res, { ok: true });
    }

    if (action === "self_capture") {
      if (room.status !== "playing") {
        return sendJson(res, { error: "試合中のみ実行できます" }, 409);
      }
      if (player.role !== "runner" || player.status !== "alive") {
        return sendJson(res, { error: "逃走者のみ実行できます" }, 403);
      }
      const nowMs = Date.now();
      let swappedWith = null;
      if (room.mode === "swap") {
        // Swap role with the closest alive hunter
        const aliveHunters = room.players.filter(
          (p) => p.role === "hunter" && p.status === "alive" && p.id !== player.id
        );
        if (aliveHunters.length > 0) {
          let bestH = aliveHunters[0];
          if (player.lat !== null && player.lng !== null) {
            let bestD = Infinity;
            for (const h of aliveHunters) {
              if (h.lat !== null && h.lng !== null) {
                const d = distanceMeters(player.lat, player.lng, h.lat, h.lng);
                if (d < bestD) {
                  bestD = d;
                  bestH = h;
                }
              }
            }
          }
          bestH.role = "runner";
          bestH.status = "alive";
          bestH.capturesCount += 1;
          swappedWith = bestH.name;
        }
        player.role = "hunter";
        player.status = "alive";
        player.tagCooldownUntilMs = nowMs + 5000;
      } else if (room.mode === "infection") {
        player.role = "hunter";
        player.status = "alive";
      } else {
        player.status = "captured";
      }
      player.capturedAt = new Date(nowMs).toISOString();
      player.capturedBy = "self";
      room.callouts.push({
        id: nextCalloutId++,
        playerId: player.id,
        playerName: player.name,
        playerRole: "runner",
        teamOnly: false,
        kind: "capture",
        code: "captured",
        message:
          room.mode === "swap"
            ? swappedWith
              ? `🔄 鬼交代！${player.name} が新しい鬼になった（${swappedWith} は逃走者へ）`
              : `🔄 ${player.name} が新しい鬼になった！`
            : room.mode === "infection"
            ? `${player.name} が捕まった！${player.name} が鬼になった！`
            : `${player.name} が捕まった！`,
        lat: player.lat,
        lng: player.lng,
        createdAt: new Date(nowMs).toISOString(),
      });
      const remainingRunners = room.players.filter(
        (p) => p.role === "runner" && p.status === "alive"
      ).length;
      if (remainingRunners === 0) {
        room.status = "finished";
        room.winner = "hunters";
        room.finishedAt = new Date(nowMs).toISOString();
      }
      return sendJson(res, { ok: true, remainingRunners });
    }

    if (action === "leave") {
      room.players = room.players.filter((p) => p.id !== player.id);
      const humans = room.players.filter((p) => !p.isBot);
      if (humans.length === 0) {
        rooms.delete(code);
      } else if (isHost) {
        room.hostPlayerId = humans[0].id;
      }
      return sendJson(res, { ok: true });
    }

    return sendJson(res, { error: "不明なアクションです" }, 400);
  }

  // POST /api/rooms/:code/sync
  if (endpoint === "sync") {
    const nowMs = Date.now();
    const prelimRadar = computeRadarState(room, nowMs);

    if (isValidCoord(body.lat, body.lng)) {
      const newLat = Number(body.lat);
      const newLng = Number(body.lng);
      if (
        room.status === "playing" &&
        player.status === "alive" &&
        player.lat !== null &&
        player.lng !== null
      ) {
        const step = distanceMeters(player.lat, player.lng, newLat, newLng);
        if (step >= 1.5 && step <= 120) player.distanceM += step;
      }
      player.lat = newLat;
      player.lng = newLng;
      if (typeof body.accuracy === "number" && Number.isFinite(body.accuracy)) {
        player.accuracy = body.accuracy;
      }
      if (typeof body.heading === "number" && Number.isFinite(body.heading)) {
        player.heading = body.heading;
      }
      player.outOfZone =
        room.status === "playing" &&
        distanceMeters(newLat, newLng, room.centerLat, room.centerLng) >
          prelimRadar.currentRadiusM;

      // In lobby, automatically include the player's actual GPS location inside the play zone
      if (room.status === "lobby") {
        if (room.hostPlayerId === player.id) {
          ensureHostInsideZone(room, player);
        } else {
          const d = distanceMeters(newLat, newLng, room.centerLat, room.centerLng);
          if (d > room.initialRadiusM - 20 && d <= 9500) {
            room.initialRadiusM = Math.min(
              10000,
              Math.ceil((d + 40) / 25) * 25
            );
          }
        }
      }
    }
    player.lastSeenMs = nowMs;

    tickBots(room, prelimRadar, nowMs);
    const radar = evaluateGame(room, nowMs);
    return sendJson(res, buildSync(room, player, radar, nowMs));
  }

  // POST /api/rooms/:code/capture
  if (endpoint === "capture") {
    const nowMs = Date.now();
    const radar = computeRadarState(room, nowMs);
    if (room.status !== "playing") return sendJson(res, { error: "試合中のみ確保できます" }, 409);
    if (radar.inHeadStart) return sendJson(res, { error: "逃走猶予中はまだ確保できません" }, 409);
    if (player.role !== "hunter" || player.status !== "alive") {
      return sendJson(res, { error: "鬼のみ確保できます" }, 403);
    }
    if (player.tagCooldownUntilMs && player.tagCooldownUntilMs > nowMs) {
      const rem = Math.ceil((player.tagCooldownUntilMs - nowMs) / 1000);
      return sendJson(
        res,
        { error: `鬼交代直後のクールタイム中です（あと${rem}秒）` },
        409
      );
    }
    const target = room.players.find((p) => p.id === String(body.targetPlayerId ?? ""));
    if (!target) return sendJson(res, { error: "対象プレイヤーが見つかりません" }, 404);
    if (target.role !== "runner" || target.status !== "alive") {
      return sendJson(res, { error: "すでに確保されています" }, 409);
    }
    if (
      player.lat === null ||
      player.lng === null ||
      target.lat === null ||
      target.lng === null
    ) {
      return sendJson(res, { error: "GPS位置情報が取得できていません" }, 409);
    }
    const dist = distanceMeters(player.lat, player.lng, target.lat, target.lng);
    if (dist > room.captureRadiusM) {
      return sendJson(
        res,
        { error: `対象まで約${Math.round(dist)}m離れています（${room.captureRadiusM}m以内で確保可能）` },
        409
      );
    }

    if (room.mode === "swap") {
      target.role = "hunter";
      target.status = "alive";
      target.tagCooldownUntilMs = nowMs + 5000;
      player.role = "runner";
      player.status = "alive";
    } else if (room.mode === "infection") {
      target.role = "hunter";
      target.status = "alive";
    } else {
      target.status = "captured";
    }
    target.capturedAt = new Date(nowMs).toISOString();
    target.capturedBy = player.id;
    player.capturesCount += 1;

    room.callouts.push({
      id: nextCalloutId++,
      playerId: player.id,
      playerName: player.name,
      playerRole: "hunter",
      teamOnly: false,
      kind: "capture",
      code: "captured",
      message:
        room.mode === "swap"
          ? `🔄 鬼交代！${player.name} → ${target.name} が新しい鬼！（5秒タッチ返し禁止）`
          : room.mode === "infection"
          ? `${player.name} が ${target.name} を確保！${target.name} が鬼になった！`
          : `${player.name} が ${target.name} を確保した！`,
      lat: target.lat,
      lng: target.lng,
      createdAt: new Date(nowMs).toISOString(),
    });

    const remainingRunners = room.players.filter(
      (p) => p.role === "runner" && p.status === "alive"
    ).length;
    if (remainingRunners === 0) {
      room.status = "finished";
      room.winner = "hunters";
      room.finishedAt = new Date(nowMs).toISOString();
    }

    return sendJson(res, {
      ok: true,
      capturedName: target.name,
      mode: room.mode,
      remainingRunners,
    });
  }

  // POST /api/rooms/:code/callout
  if (endpoint === "callout") {
    const list = player.role === "hunter" ? HUNTER_CALLOUTS : RUNNER_CALLOUTS;
    const preset = list.find((c) => c.code === String(body.code ?? ""));
    if (!preset) return sendJson(res, { error: "無効な定型コールです" }, 400);
    const hasCoords = isValidCoord(body.lat, body.lng);
    const item = {
      id: nextCalloutId++,
      playerId: player.id,
      playerName: player.name,
      playerRole: player.role,
      teamOnly: true,
      kind: "callout",
      code: preset.code,
      message: preset.message,
      lat: hasCoords ? Number(body.lat) : player.lat,
      lng: hasCoords ? Number(body.lng) : player.lng,
      createdAt: new Date().toISOString(),
    };
    room.callouts.push(item);
    if (room.callouts.length > 60) room.callouts = room.callouts.slice(-60);
    return sendJson(res, { ok: true, callout: item }, 201);
  }

  return sendJson(res, { error: "Not found" }, 404);
}

function serveStatic(res, pathname) {
  let relPath = pathname === "/" ? "/index.html" : pathname;
  try {
    relPath = decodeURIComponent(relPath);
  } catch {
    res.writeHead(400);
    res.end("Bad Request");
    return;
  }

  const candidate = path.resolve(DIST_DIR, "." + relPath);
  if (!candidate.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  let filePath = candidate;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, "index.html");
  }

  if (!fs.existsSync(filePath)) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Frontend not built yet. Run: npm run build");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] ?? "application/octet-stream";
  const cacheControl =
    ext === ".html" || filePath.endsWith("sw.js")
      ? "no-cache"
      : "public, max-age=31536000, immutable";

  res.writeHead(200, {
    "Content-Type": mime,
    "Cache-Control": cacheControl,
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  if (url.pathname === "/api/health") {
    return sendJson(res, { ok: true, rooms: rooms.size, uptimeSec: Math.round(process.uptime()) });
  }
  if (url.pathname.startsWith("/api/")) {
    try {
      await handleApi(req, res, url.pathname);
    } catch (err) {
      console.error("API error:", err);
      sendJson(res, { error: "サーバーエラーが発生しました" }, 500);
    }
    return;
  }
  serveStatic(res, url.pathname);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`TAGRADAR standalone server running on http://localhost:${PORT}`);
});
