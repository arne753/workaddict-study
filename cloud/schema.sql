-- One binding and one immutable source identity per database. Messages use
-- the existing messaging/migrations/0001_messages.sql schema alongside this.
CREATE TABLE IF NOT EXISTS admission (
  slot TEXT PRIMARY KEY CHECK(slot IN ('owner','member')),
  account TEXT UNIQUE NOT NULL, workspace TEXT NOT NULL, checked INTEGER, tested INTEGER
) STRICT;
CREATE TABLE IF NOT EXISTS control (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), service TEXT NOT NULL, app TEXT NOT NULL,
  repo TEXT NOT NULL, repo_id INTEGER NOT NULL, branch TEXT NOT NULL, synthetic INTEGER NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0), phase TEXT NOT NULL CHECK(phase IN ('loading','locked','trial','live')),
  source_hash TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS people (
  account TEXT PRIMARY KEY, login TEXT COLLATE NOCASE UNIQUE NOT NULL, admin INTEGER NOT NULL CHECK(admin IN (0,1)),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), extra TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS leases (
  digest TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES people(account), expires INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS lease_expiry ON leases(expires);
CREATE TABLE IF NOT EXISTS receipts (
  operation TEXT PRIMARY KEY, account TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL, expires INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS receipt_expiry ON receipts(expires);

-- The partition version is the change feed. Empty partitions and tombstones
-- cost one row each, irrespective of how many changes a browser missed.
CREATE TABLE IF NOT EXISTS parts (
  path TEXT PRIMARY KEY, revision INTEGER NOT NULL, extra TEXT, kind TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS feed ON parts(revision);
CREATE TABLE IF NOT EXISTS sessions (
  login TEXT NOT NULL, id TEXT NOT NULL, path TEXT NOT NULL REFERENCES parts(path), ordinal INTEGER NOT NULL,
  start TEXT NOT NULL, finish TEXT NOT NULL, project TEXT, description TEXT NOT NULL,
  created TEXT NOT NULL, updated TEXT NOT NULL, tags TEXT NOT NULL, extra TEXT NOT NULL,
  PRIMARY KEY(login,id)
) STRICT;
CREATE INDEX IF NOT EXISTS partition_order ON sessions(path,ordinal);
CREATE INDEX IF NOT EXISTS timeline ON sessions(start,login);
CREATE TABLE IF NOT EXISTS timers (
  path TEXT PRIMARY KEY REFERENCES parts(path), login TEXT UNIQUE NOT NULL, id TEXT NOT NULL,
  start TEXT NOT NULL, project TEXT, description TEXT NOT NULL, tags TEXT NOT NULL, extra TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS global_session ON sessions(id);
CREATE UNIQUE INDEX IF NOT EXISTS global_timer ON timers(id);
CREATE TRIGGER IF NOT EXISTS check_session BEFORE INSERT ON sessions
WHEN EXISTS(SELECT 1 FROM timers WHERE id=NEW.id) BEGIN SELECT RAISE(ABORT,'timer collision'); END;
CREATE TRIGGER IF NOT EXISTS check_timer BEFORE INSERT ON timers
WHEN EXISTS(SELECT 1 FROM sessions WHERE id=NEW.id) BEGIN SELECT RAISE(ABORT,'session collision'); END;
CREATE TABLE IF NOT EXISTS projects (
  path TEXT NOT NULL, id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, name TEXT NOT NULL, archived INTEGER NOT NULL, extra TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS groups_study (
  path TEXT NOT NULL, id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, name TEXT NOT NULL, extra TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS links (
  path TEXT NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL, ordinal INTEGER NOT NULL, target TEXT NOT NULL,
  PRIMARY KEY(path,kind,subject,ordinal)
) STRICT;
CREATE TABLE IF NOT EXISTS roles (
  path TEXT NOT NULL, login TEXT PRIMARY KEY, role TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS openings (
  path TEXT NOT NULL, rule TEXT NOT NULL, week TEXT NOT NULL, opened TEXT, PRIMARY KEY(path,rule,week)
) STRICT;
CREATE TABLE IF NOT EXISTS awards (
  path TEXT NOT NULL, rule TEXT NOT NULL, week TEXT NOT NULL, login TEXT NOT NULL, ordinal INTEGER NOT NULL,
  category TEXT NOT NULL, PRIMARY KEY(path,rule,week,login,ordinal)
) STRICT;
CREATE TABLE IF NOT EXISTS suggestions (
  path TEXT NOT NULL, id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, author TEXT NOT NULL,
  created TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, extra TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS votes (
  path TEXT NOT NULL, suggestion TEXT NOT NULL, login TEXT NOT NULL, reaction TEXT NOT NULL,
  PRIMARY KEY(suggestion,login)
) STRICT;
CREATE TABLE IF NOT EXISTS weekly (
  path TEXT NOT NULL REFERENCES parts(path), login TEXT NOT NULL, week INTEGER NOT NULL,
  ms INTEGER NOT NULL, PRIMARY KEY(path,week)
) STRICT;
CREATE INDEX IF NOT EXISTS past_weeks ON weekly(week,login,ms);
CREATE TABLE IF NOT EXISTS archives(path TEXT PRIMARY KEY, content TEXT NOT NULL) STRICT;
