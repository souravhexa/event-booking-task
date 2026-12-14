-- Database schema for the task.
--
-- You may change this file if you want to. If you do, say what you changed
-- and why in your README. Run `npm run db:reset` after any change.

DROP TABLE IF EXISTS bookings;
DROP TABLE IF EXISTS events;

CREATE TABLE events (
  id         SERIAL PRIMARY KEY,
  title      TEXT        NOT NULL,
  starts_at  TIMESTAMPTZ NOT NULL,
  capacity   INTEGER     NOT NULL CHECK (capacity > 0)
);

CREATE TABLE bookings (
  id          SERIAL PRIMARY KEY,
  event_id    INTEGER     NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name        TEXT        NOT NULL,
  email       TEXT        NOT NULL,
  -- 'pending'   = booked, ticket not generated yet
  -- 'confirmed' = booked, ticket is ready
  status      TEXT        NOT NULL DEFAULT 'pending',
  ticket_code TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX bookings_event_id_idx ON bookings (event_id);

-- Added: one booking per email per event (rule 2).
-- The database enforces this, so two requests with the same email arriving
-- at the same moment cannot both get in. Emails are stored lowercased by the
-- API, so "Rafi@Example.com" and "rafi@example.com" count as the same person.
CREATE UNIQUE INDEX bookings_event_email_uniq ON bookings (event_id, email);

-- One event with 5 seats, starting a week from now.
INSERT INTO events (id, title, starts_at, capacity)
VALUES (1, 'Cookspace Launch Night', NOW() + INTERVAL '7 days', 5);

SELECT setval('events_id_seq', (SELECT MAX(id) FROM events));
