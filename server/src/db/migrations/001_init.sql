CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username VARCHAR(30) NOT NULL UNIQUE,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id VARCHAR(32) NOT NULL UNIQUE,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(80) NOT NULL,
  visibility VARCHAR(16) NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'link-view', 'link-edit')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rooms_owner_activity ON rooms(owner_id, last_activity_at DESC);

CREATE TABLE IF NOT EXISTS room_members (
  room_pk UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(16) NOT NULL CHECK (role IN ('editor', 'viewer')),
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_pk, user_id)
);

CREATE INDEX IF NOT EXISTS idx_room_members_user ON room_members(user_id);

CREATE TABLE IF NOT EXISTS workspace_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_pk UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  name VARCHAR(64) NOT NULL,
  language VARCHAR(24) NOT NULL CHECK (language IN ('javascript', 'python', 'cpp', 'java')),
  content TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (room_pk, name)
);

CREATE TABLE IF NOT EXISTS yjs_snapshots (
  room_pk UUID PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
  snapshot_blob BYTEA NOT NULL,
  compacted_seq BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS yjs_updates (
  seq BIGSERIAL PRIMARY KEY,
  room_pk UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  update_blob BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_yjs_updates_room_seq ON yjs_updates(room_pk, seq ASC);

CREATE TABLE IF NOT EXISTS executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_pk UUID REFERENCES rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language VARCHAR(24) NOT NULL,
  driver VARCHAR(32) NOT NULL,
  exit_code INTEGER NOT NULL,
  timed_out BOOLEAN NOT NULL DEFAULT FALSE,
  duration_ms INTEGER NOT NULL,
  stdout_bytes INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_executions_room_created ON executions(room_pk, created_at DESC);
