-- Calculated summaries only: no raw activity, tokens or visitor data.
CREATE TABLE rewinds (
  login TEXT NOT NULL,
  year INTEGER NOT NULL,
  fetched_at INTEGER NOT NULL,
  summary TEXT NOT NULL,
  PRIMARY KEY (login, year)
) WITHOUT ROWID;

-- One row per GitHub query in flight. Merges duplicate requests and caps concurrency.
CREATE TABLE locks (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Usernames that don't exist, so repeated typos cost nothing.
CREATE TABLE misses (
  login TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;

-- People who asked not to have a rewind.
CREATE TABLE optouts (login TEXT PRIMARY KEY) WITHOUT ROWID;

-- Single row: no GitHub calls before this time.
CREATE TABLE pause (id INTEGER PRIMARY KEY CHECK (id = 1), until INTEGER NOT NULL);
INSERT INTO pause (id, until) VALUES (1, 0);
