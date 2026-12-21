// Zero-dependency Web Audio tactical sound & haptics engine

let audioCtx: AudioContext | null = null;
let isMuted = false;

export function setMuted(muted: boolean): void {
  isMuted = muted;
}

export function getMuted(): boolean {
  return isMuted;
}

function getContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume();
  }
  return audioCtx;
}

export function vibrate(pattern: number | number[]): void {
  if (isMuted) return;
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore on unsupported devices (iOS Safari)
  }
}

function beep(
  freq: number,
  durationSec: number,
  type: OscillatorType = "sine",
  gainPeak = 0.14,
  delaySec = 0
): void {
  if (isMuted) return;
  const ctx = getContext();
  if (!ctx) return;

  const now = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

/** Sonar pulse when periodic "位置バレ" activates */
export function playRevealPing(): void {
  beep(880, 0.25, "sine", 0.16, 0);
  beep(1320, 0.35, "sine", 0.12, 0.14);
  vibrate([120, 60, 120]);
}

/** Tactical radio squelch chime when receiving a team callout */
export function playRadioChime(): void {
  beep(1046, 0.08, "triangle", 0.12, 0);
  beep(1396, 0.12, "triangle", 0.12, 0.08);
  vibrate(70);
}

/** Dramatic capture siren */
export function playCaptureAlert(): void {
  beep(520, 0.18, "sawtooth", 0.14, 0);
  beep(780, 0.22, "sawtooth", 0.14, 0.16);
  beep(1040, 0.35, "sawtooth", 0.12, 0.34);
  vibrate([160, 80, 160, 80, 260]);
}

/** Out of safe zone warning beep */
export function playZoneWarning(): void {
  beep(360, 0.16, "square", 0.1, 0);
  beep(280, 0.22, "square", 0.1, 0.18);
  vibrate([200, 100, 200]);
}

/** Game start countdown fanfare */
export function playGameStart(): void {
  beep(587, 0.12, "triangle", 0.14, 0);
  beep(880, 0.28, "triangle", 0.16, 0.14);
  vibrate([100, 50, 200]);
}
