CREATE TABLE members (
  workspace TEXT NOT NULL,
  login TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  PRIMARY KEY (workspace, login)
) STRICT;

CREATE TABLE messages (
  workspace TEXT NOT NULL,
  id TEXT NOT NULL,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 500),
  sent_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  reply_to TEXT,
  read_at INTEGER,
  PRIMARY KEY (workspace, id),
  FOREIGN KEY (workspace, sender) REFERENCES members (workspace, login),
  FOREIGN KEY (workspace, recipient) REFERENCES members (workspace, login),
  CHECK (sender <> recipient)
) STRICT;

CREATE INDEX thread_order ON messages (workspace, sender, recipient, sent_at DESC, id DESC);
CREATE INDEX unread ON messages (workspace, recipient, expires_at, sender) WHERE read_at IS NULL;
CREATE INDEX expiry ON messages (expires_at);
CREATE INDEX replies ON messages (workspace, reply_to) WHERE reply_to IS NOT NULL;

CREATE TRIGGER expire_reply AFTER DELETE ON messages BEGIN
  UPDATE messages SET reply_to = NULL WHERE workspace = OLD.workspace AND reply_to = OLD.id;
END;

CREATE TABLE rate_limits (
  workspace TEXT NOT NULL,
  login TEXT NOT NULL,
  bucket TEXT NOT NULL,
  minute INTEGER NOT NULL,
  used INTEGER NOT NULL,
  PRIMARY KEY (workspace, login, bucket)
) STRICT;
