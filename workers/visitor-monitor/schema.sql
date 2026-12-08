CREATE TABLE IF NOT EXISTS hits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,          -- Manila date, YYYY-MM-DD
  vid TEXT NOT NULL,          -- anonymous daily-rotating hash, no IP stored
  path TEXT NOT NULL,
  ref TEXT NOT NULL,
  country TEXT NOT NULL,
  device TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS hits_day ON hits(day);
CREATE TABLE IF NOT EXISTS checks (
  ts INTEGER NOT NULL,        -- unix seconds
  day TEXT NOT NULL,
  ok INTEGER NOT NULL,
  status INTEGER NOT NULL,
  ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS checks_day ON checks(day);
CREATE TABLE IF NOT EXISTS state (k TEXT PRIMARY KEY, v TEXT NOT NULL);
