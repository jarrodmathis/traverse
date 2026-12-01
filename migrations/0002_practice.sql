-- Best score per practice pack and length, for signed-in players.
CREATE TABLE IF NOT EXISTS practice (
  user_id INTEGER NOT NULL,
  pack TEXT NOT NULL,
  len TEXT NOT NULL,
  best INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, pack, len)
);
