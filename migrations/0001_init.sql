CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT,
  google_name TEXT,
  display_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  legacy_played INTEGER NOT NULL DEFAULT 0,
  legacy_sum INTEGER NOT NULL DEFAULT 0,
  legacy_best INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS results (
  user_id INTEGER NOT NULL,
  day INTEGER NOT NULL,
  r1 INTEGER NOT NULL,
  r2 INTEGER NOT NULL,
  r3 INTEGER NOT NULL,
  total INTEGER NOT NULL,
  answers TEXT NOT NULL,
  guesses TEXT NOT NULL,
  played_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
CREATE INDEX IF NOT EXISTS results_day ON results(day);
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  owner_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS members_user ON group_members(user_id);
