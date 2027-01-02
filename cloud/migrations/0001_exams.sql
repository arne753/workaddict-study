-- Additive. The account follows the stable identity, even after a login rename.
-- Project references survive archival or removal. The unique index also serves
-- the first date lookup for each member.
CREATE TABLE IF NOT EXISTS exams (
  account TEXT NOT NULL REFERENCES people(account),
  id TEXT NOT NULL,
  project TEXT NOT NULL,
  day TEXT NOT NULL CHECK(length(day)=10 AND day IS date(day,'+0 days') AND day>='0001-01-01'),
  PRIMARY KEY(account,id),
  UNIQUE(account,day,project)
) STRICT;
