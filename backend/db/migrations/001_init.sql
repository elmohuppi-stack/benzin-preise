-- Preis-Historie: Schema fuer die eigene Beobachtung der Tankstellenpreise.
--
-- Drei Stufen, jede mit einer klaren Aufgabe:
--   price_snapshots  Rohdaten jeder Job-Ausfuehrung (kurzlebig, Debug + Neuberechnung)
--   price_changes    nur echte Preis-Aenderungen (langlebig, Charts fuer 24 h - 3 M)
--   price_daily      Tagesaggregat min/max/avg (derivativ, Charts fuer 12 M - 5 J)
--
-- Alle Zeitstempel sind timestamptz. Tagesgrenzen werden beim Auswerten mit
-- AT TIME ZONE 'Europe/Berlin' gebildet, damit Sommer-/Winterzeit stimmt.

CREATE TABLE IF NOT EXISTS tracked_stations (
  station_id        uuid PRIMARY KEY,
  name              text NOT NULL DEFAULT '',
  brand             text,
  street            text,
  house_number      text,
  post_code         text,
  place             text,
  lat               double precision NOT NULL,
  lng               double precision NOT NULL,
  first_seen_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at      timestamptz NOT NULL DEFAULT now(),
  last_fetch_at     timestamptz,
  request_count     integer NOT NULL DEFAULT 0,
  last_requested_at timestamptz,
  is_pinned         boolean NOT NULL DEFAULT false,
  active            boolean NOT NULL DEFAULT true
);

CREATE INDEX IF NOT EXISTS tracked_stations_pick_idx
  ON tracked_stations (is_pinned DESC, last_requested_at DESC NULLS LAST);

CREATE TABLE IF NOT EXISTS price_snapshots (
  station_id  uuid NOT NULL,
  captured_at timestamptz NOT NULL,
  e5          numeric(5, 3),
  e10         numeric(5, 3),
  diesel      numeric(5, 3),
  is_open     boolean,
  PRIMARY KEY (station_id, captured_at)
);

CREATE INDEX IF NOT EXISTS price_snapshots_captured_idx
  ON price_snapshots (captured_at);

CREATE TABLE IF NOT EXISTS price_changes (
  station_id uuid NOT NULL,
  changed_at timestamptz NOT NULL,
  e5         numeric(5, 3),
  e10        numeric(5, 3),
  diesel     numeric(5, 3),
  PRIMARY KEY (station_id, changed_at)
);

CREATE INDEX IF NOT EXISTS price_changes_lookup_idx
  ON price_changes (station_id, changed_at DESC);

CREATE TABLE IF NOT EXISTS price_daily (
  station_id uuid NOT NULL,
  day        date NOT NULL,
  fuel       text NOT NULL CHECK (fuel IN ('e5', 'e10', 'diesel')),
  min        numeric(5, 3) NOT NULL,
  max        numeric(5, 3) NOT NULL,
  avg        numeric(5, 3) NOT NULL,
  first      numeric(5, 3),
  last       numeric(5, 3),
  min_at     time,
  max_at     time,
  samples    smallint NOT NULL,
  PRIMARY KEY (station_id, day, fuel)
);

CREATE INDEX IF NOT EXISTS price_daily_lookup_idx
  ON price_daily (station_id, fuel, day DESC);

-- Welche Suchregion war wann aktiv? Grundlage fuer die nachfragegetriebene
-- Auswahl der beobachteten Tankstellen (ohne Login).
CREATE TABLE IF NOT EXISTS search_regions (
  region_key     text PRIMARY KEY,
  lat            double precision NOT NULL,
  lng            double precision NOT NULL,
  radius_km      double precision NOT NULL,
  request_count  integer NOT NULL DEFAULT 0,
  last_seen_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS job_runs (
  id          bigserial PRIMARY KEY,
  started_at  timestamptz NOT NULL,
  finished_at timestamptz,
  ok          boolean NOT NULL DEFAULT false,
  requested   integer NOT NULL DEFAULT 0,
  stations    integer NOT NULL DEFAULT 0,
  error       text,
  duration_ms integer
);

CREATE INDEX IF NOT EXISTS job_runs_started_idx ON job_runs (started_at DESC);
