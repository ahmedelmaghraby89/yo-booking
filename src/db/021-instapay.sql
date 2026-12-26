-- v21: InstaPay has no merchant callback, so a client reports the transfer and
-- staff confirm it. ref_id is the booking, registration, appointment, gift
-- card, pack product or plan, depending on kind.
CREATE TABLE IF NOT EXISTS transfers (
  id           INTEGER PRIMARY KEY,
  token        TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL CHECK (kind IN ('drop_in','workshop','appointment','gift_card','pack','membership')),
  ref_id       INTEGER NOT NULL,
  email        TEXT NOT NULL,
  label        TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  metadata     TEXT NOT NULL DEFAULT '{}',
  reference    TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','submitted','confirmed','rejected')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  submitted_at TEXT,
  resolved_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_transfers_status ON transfers(status);
CREATE INDEX IF NOT EXISTS idx_transfers_ref ON transfers(kind, ref_id);
