CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  organizer_name TEXT NOT NULL,
  organizer_contact TEXT NOT NULL,
  budget_info TEXT NOT NULL,
  event_date TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'drawn', 'notified')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  delivery_channel TEXT NOT NULL CHECK (delivery_channel IN ('whatsapp', 'email')),
  contact_value TEXT NOT NULL,
  wishlist TEXT NOT NULL DEFAULT '',
  wishlist_image_key TEXT,
  UNIQUE (event_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS participants_event_name_unique
ON participants(event_id, lower(trim(name)));

CREATE TABLE IF NOT EXISTS constraints (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  giver_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('cannot_draw', 'must_draw')),
  FOREIGN KEY (event_id, giver_id) REFERENCES participants(event_id, id) ON DELETE CASCADE,
  FOREIGN KEY (event_id, target_id) REFERENCES participants(event_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS assignments (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  giver_id TEXT NOT NULL,
  receiver_id TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (delivery_status IN ('pending', 'sent', 'failed')),
  delivery_error TEXT,
  sent_at TIMESTAMPTZ,
  UNIQUE (event_id, giver_id),
  UNIQUE (event_id, receiver_id),
  FOREIGN KEY (event_id, giver_id) REFERENCES participants(event_id, id) ON DELETE CASCADE,
  FOREIGN KEY (event_id, receiver_id) REFERENCES participants(event_id, id) ON DELETE CASCADE
);
