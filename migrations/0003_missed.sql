-- Missed days played for practice by logged-in players, so they follow the player to every device.
-- guesses is a JSON array of up to three [book, chapter, verse] guesses (null for a skip).
CREATE TABLE IF NOT EXISTS missed (
  user_id INTEGER NOT NULL,
  day INTEGER NOT NULL,
  guesses TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
