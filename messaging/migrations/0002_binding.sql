CREATE TABLE messaging_binding (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  service_origin TEXT NOT NULL
) STRICT;
