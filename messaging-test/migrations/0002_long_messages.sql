CREATE TABLE messages_next (
  workspace TEXT NOT NULL,
  id TEXT NOT NULL,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(CAST(body AS BLOB)) BETWEEN 1 AND 16384),
  sent_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  reply_to TEXT,
  read_at INTEGER,
  PRIMARY KEY (workspace, id),
  FOREIGN KEY (workspace, sender) REFERENCES members (workspace, login),
  FOREIGN KEY (workspace, recipient) REFERENCES members (workspace, login),
  CHECK (sender <> recipient)
) STRICT;

INSERT INTO messages_next (workspace, id, sender, recipient, body, sent_at, expires_at, reply_to, read_at)
  SELECT workspace, id, sender, recipient, body, sent_at, expires_at, reply_to, read_at FROM messages;
DROP TABLE messages;
ALTER TABLE messages_next RENAME TO messages;

CREATE INDEX thread_order ON messages (workspace, sender, recipient, sent_at DESC, id DESC);
CREATE INDEX unread ON messages (workspace, recipient, expires_at, sender) WHERE read_at IS NULL;
CREATE INDEX expiry ON messages (expires_at);
CREATE INDEX replies ON messages (workspace, reply_to) WHERE reply_to IS NOT NULL;

CREATE TRIGGER expire_reply AFTER DELETE ON messages BEGIN
  UPDATE messages SET reply_to = NULL WHERE workspace = OLD.workspace AND reply_to = OLD.id;
END;
