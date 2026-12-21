-- TagRadar GPS Tag Game schema for Netlify Database (Postgres)

CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY,
  host_player_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'lobby',
  mode TEXT NOT NULL DEFAULT 'infection',
  center_lat DOUBLE PRECISION NOT NULL,
  center_lng DOUBLE PRECISION NOT NULL,
  initial_radius_m INTEGER NOT NULL DEFAULT 300,
  min_radius_m INTEGER NOT NULL DEFAULT 40,
  duration_sec INTEGER NOT NULL DEFAULT 600,
  head_start_sec INTEGER NOT NULL DEFAULT 15,
  reveal_interval_sec INTEGER NOT NULL DEFAULT 45,
  reveal_duration_sec INTEGER NOT NULL DEFAULT 10,
  shrink_start_sec INTEGER NOT NULL DEFAULT 60,
  capture_radius_m INTEGER NOT NULL DEFAULT 18,
  started_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  winner TEXT,
  last_bot_tick_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  token TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'runner',
  status TEXT NOT NULL DEFAULT 'alive',
  is_bot BOOLEAN NOT NULL DEFAULT FALSE,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  accuracy DOUBLE PRECISION,
  heading DOUBLE PRECISION,
  last_revealed_lat DOUBLE PRECISION,
  last_revealed_lng DOUBLE PRECISION,
  last_revealed_at TIMESTAMPTZ,
  captured_at TIMESTAMPTZ,
  captured_by TEXT,
  captures_count INTEGER NOT NULL DEFAULT 0,
  distance_m DOUBLE PRECISION NOT NULL DEFAULT 0,
  out_of_zone BOOLEAN NOT NULL DEFAULT FALSE,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_players_room_code ON players(room_code);

CREATE TABLE IF NOT EXISTS callouts (
  id BIGSERIAL PRIMARY KEY,
  room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  player_id TEXT NOT NULL,
  player_name TEXT NOT NULL,
  player_role TEXT NOT NULL,
  team_only BOOLEAN NOT NULL DEFAULT TRUE,
  kind TEXT NOT NULL DEFAULT 'callout',
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_callouts_room_created ON callouts(room_code, created_at DESC);
