import { pool } from "./db.js";
import { config } from "./config.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const FUELS = ["e5", "e10", "diesel"];

// Zeitraeume und ihre Datenquelle. Kurze Zeitraeume lesen die echten
// Preis-Aenderungen (Treppe), lange das Tagesaggregat (Min/Max-Band).
export const RANGE_CONFIG = {
  "24h": { ms: DAY_MS, mode: "raw" },
  "2d": { ms: 2 * DAY_MS, mode: "raw" },
  "7d": { ms: 7 * DAY_MS, mode: "raw" },
  "30d": { ms: 30 * DAY_MS, mode: "raw" },
  "3m": { ms: 90 * DAY_MS, mode: "raw" },
  "12m": { ms: 365 * DAY_MS, mode: "day" },
  "2y": { ms: 730 * DAY_MS, mode: "day" },
  "5y": { ms: 1825 * DAY_MS, mode: "day" },
};

export const isFuel = (value) => FUELS.includes(value);
export const isRange = (value) => Object.hasOwn(RANGE_CONFIG, value);

const fuelColumn = (fuel) => {
  if (!isFuel(fuel)) {
    throw new Error(`Unbekannter Kraftstoff: ${fuel}`);
  }
  return fuel;
};

const toPrice = (value) =>
  value === null || value === undefined ? null : Number(value);

const round3 = (value) => Math.round(value * 1000) / 1000;

const regionKey = (lat, lng, radius) =>
  `${Number(lat).toFixed(3)}:${Number(lng).toFixed(3)}:${radius}`;

/**
 * Jede Live-Suche erweitert den Beobachtungs-Pool und notiert die Region als
 * aktiv. Das ist die Datengrundlage fuer die nachfragegetriebene Auswahl im
 * Job - ohne Login und ohne manuelle Pflege.
 */
export const registerSearch = async ({ stations, lat, lng, radius }) => {
  if (!pool || stations.length === 0) {
    return;
  }

  const ids = [];
  const names = [];
  const brands = [];
  const streets = [];
  const houseNumbers = [];
  const postCodes = [];
  const places = [];
  const lats = [];
  const lngs = [];

  for (const station of stations) {
    if (!station?.id) {
      continue;
    }
    ids.push(station.id);
    names.push(station.name || "");
    brands.push(station.brand || null);
    streets.push(station.street || null);
    houseNumbers.push(station.houseNumber || null);
    postCodes.push(station.postCode === undefined ? null : String(station.postCode));
    places.push(station.place || null);
    lats.push(Number(station.lat));
    lngs.push(Number(station.lng));
  }

  if (ids.length === 0) {
    return;
  }

  await pool.query(
    `insert into tracked_stations
       (station_id, name, brand, street, house_number, post_code, place, lat, lng,
        last_requested_at, request_count)
     select u.station_id, u.name, u.brand, u.street, u.house_number,
            u.post_code, u.place, u.lat, u.lng, now(), 1
       from unnest(
         $1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[],
         $6::text[], $7::text[], $8::float8[], $9::float8[]
       ) as u(station_id, name, brand, street, house_number, post_code, place, lat, lng)
     on conflict (station_id) do update set
       name              = excluded.name,
       brand             = excluded.brand,
       street            = excluded.street,
       house_number      = excluded.house_number,
       post_code         = excluded.post_code,
       place             = excluded.place,
       lat               = excluded.lat,
       lng               = excluded.lng,
       last_seen_at      = now(),
       last_requested_at = now(),
       request_count     = tracked_stations.request_count + 1`,
    [ids, names, brands, streets, houseNumbers, postCodes, places, lats, lngs],
  );

  const key = regionKey(lat, lng, radius);
  await pool.query(
    `insert into search_regions (region_key, lat, lng, radius_km, request_count, last_seen_at)
     values ($1, $2, $3, $4, 1, now())
     on conflict (region_key) do update set
       request_count = search_regions.request_count + 1,
       last_seen_at  = now()`,
    [key, Number(lat), Number(lng), Number(radius)],
  );
};

/**
 * Auswahl der zu beobachtenden Tankstellen.
 *
 * Score = ln(1 + Suchen der letzten Tage) * exp(-Tage seit letzter Suche / 14)
 * Pinns stehen immer oben. Tanken, deren Region laenger nicht gesucht wurde,
 * fallen aus der Beobachtung (die Altdaten bleiben erhalten).
 */
export const selectTargetStations = async (limit) => {
  if (!pool) {
    return [];
  }

  const { rows } = await pool.query(
    `select station_id, name, street, house_number, post_code, place, lat, lng
       from tracked_stations
      where active
        and (
          is_pinned
          or station_id = any($2::uuid[])
          or last_requested_at is null
          or last_requested_at > now() - ($1::text || ' days')::interval
        )
      order by
        is_pinned desc,
        (ln(1 + request_count) * exp(
           -extract(epoch from (now() - coalesce(last_requested_at, now() - interval '90 days')))
           / 86400.0 / 14.0
        )) desc,
        coalesce(last_fetch_at, 'epoch'::timestamptz) asc
      limit $3`,
    [config.historyRegionTtlDays, config.historyPinnedStations, limit],
  );

  return rows;
};

export const countTrackedStations = async () => {
  if (!pool) {
    return 0;
  }
  const { rows } = await pool.query("select count(*)::int as count from tracked_stations");
  return rows[0]?.count ?? 0;
};

export const markFetched = async (stationIds, fetchedAt = new Date()) => {
  if (!pool || stationIds.length === 0) {
    return;
  }
  await pool.query(
    "update tracked_stations set last_fetch_at = $2 where station_id = any($1::uuid[])",
    [stationIds, fetchedAt],
  );
};

/**
 * Schreibt eine Messung in die Rohdaten und - nur bei echter Abweichung - in
 * die Aenderungstabelle. "false" von der API bedeutet "fuehrt diese Sorte
 * nicht" und wird als NULL gespeichert, nicht als 0.
 */
export const persistSamples = async (client, samples) => {
  if (samples.length === 0) {
    return { snapshots: 0, changes: 0 };
  }

  const ids = samples.map((sample) => sample.stationId);
  const { rows } = await client.query(
    `select distinct on (station_id) station_id, e5, e10, diesel
       from price_changes
      where station_id = any($1::uuid[])
      order by station_id, changed_at desc`,
    [ids],
  );
  const lastByStation = new Map(rows.map((row) => [row.station_id, row]));

  let snapshots = 0;
  let changes = 0;

  for (const sample of samples) {
    const inserted = await client.query(
      `insert into price_snapshots (station_id, captured_at, e5, e10, diesel, is_open)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (station_id, captured_at) do nothing`,
      [
        sample.stationId,
        sample.capturedAt,
        sample.e5,
        sample.e10,
        sample.diesel,
        sample.isOpen,
      ],
    );
    snapshots += inserted.rowCount;

    const previous = lastByStation.get(sample.stationId);
    const changed =
      !previous ||
      toPrice(previous.e5) !== toPrice(sample.e5) ||
      toPrice(previous.e10) !== toPrice(sample.e10) ||
      toPrice(previous.diesel) !== toPrice(sample.diesel);

    if (!changed) {
      continue;
    }

    const changeInsert = await client.query(
      `insert into price_changes (station_id, changed_at, e5, e10, diesel)
       values ($1, $2, $3, $4, $5)
       on conflict (station_id, changed_at) do nothing`,
      [sample.stationId, sample.capturedAt, sample.e5, sample.e10, sample.diesel],
    );
    changes += changeInsert.rowCount;
    lastByStation.set(sample.stationId, sample);
  }

  return { snapshots, changes };
};

/**
 * Tagesaggregat neu berechnen - immer fuer die letzten drei lokalen Tage.
 * Idempotent, damit ein Ausfall oder eine Neuberechnung nichts kaputt macht.
 */
export const rollupDaily = async (client, stationIds) => {
  if (stationIds.length === 0) {
    return 0;
  }

  let touched = 0;

  for (const fuel of FUELS) {
    const column = fuelColumn(fuel);
    const { rowCount } = await client.query(
      `insert into price_daily
         (station_id, day, fuel, min, max, avg, first, last, min_at, max_at, samples)
       select
         s.station_id,
         (s.captured_at at time zone $2)::date as day,
         $3::text as fuel,
         min(s.${column}) as min,
         max(s.${column}) as max,
         round(avg(s.${column}), 3) as avg,
         (array_agg(s.${column} order by s.captured_at))[1] as first,
         (array_agg(s.${column} order by s.captured_at desc))[1] as last,
         (array_agg((s.captured_at at time zone $2)::time order by s.captured_at))[1] as min_at,
         (array_agg((s.captured_at at time zone $2)::time
            order by s.${column} desc, s.captured_at))[1] as max_at,
         count(s.${column})::smallint as samples
       from price_snapshots s
      where s.station_id = any($1::uuid[])
        and s.captured_at >= now() - interval '3 days'
        and s.${column} is not null
      group by s.station_id, (s.captured_at at time zone $2)::date
      on conflict (station_id, day, fuel) do update set
        min     = excluded.min,
        max     = excluded.max,
        avg     = excluded.avg,
        first   = excluded.first,
        last    = excluded.last,
        min_at  = excluded.min_at,
        max_at  = excluded.max_at,
        samples = excluded.samples`,
      [stationIds, config.historyTimeZone, fuel],
    );
    touched += rowCount;
  }

  return touched;
};

export const pruneSnapshots = async () => {
  if (!pool) {
    return 0;
  }
  const { rowCount } = await pool.query(
    "delete from price_snapshots where captured_at < now() - ($1::text || ' days')::interval",
    [config.historySnapshotRetentionDays],
  );
  return rowCount;
};

export const recordRun = async (run) => {
  if (!pool) {
    return null;
  }

  const { rows } = await pool.query(
    `insert into job_runs (started_at, finished_at, ok, requested, stations, error, duration_ms)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning id`,
    [
      run.startedAt,
      run.finishedAt ?? new Date(),
      Boolean(run.ok),
      run.requested ?? 0,
      run.stations ?? 0,
      run.error ?? null,
      run.durationMs ?? null,
    ],
  );

  return rows[0]?.id ?? null;
};

export const getJobStatus = async () => {
  if (!pool) {
    return null;
  }

  const { rows } = await pool.query(
    `select started_at, finished_at, ok, requested, stations, error, duration_ms
       from job_runs
      order by started_at desc
      limit 5`,
  );

  return {
    lastRun: rows[0] ?? null,
    recent: rows,
  };
};

/** Letzter bekannter Preis zu einem Zeitpunkt (Grundlage fuer "seit gestern"). */
export const priceAt = async (stationId, fuel, at) => {
  if (!pool) {
    return null;
  }
  const column = fuelColumn(fuel);
  const { rows } = await pool.query(
    `select ${column} as price
       from price_changes
      where station_id = $1 and ${column} is not null and changed_at <= $2
      order by changed_at desc
      limit 1`,
    [stationId, at],
  );
  return toPrice(rows[0]?.price);
};

/**
 * Verlauf fuer einen Zeitraum.
 *
 * raw: echte Preis-Aenderungen inklusive Ankerpunkt vor dem Zeitraum, damit die
 *      Linie am linken Rand nicht bei null beginnt.
 * day: Tagesaggregat mit min/max/avg fuer lange Zeitraeume.
 */
export const queryHistory = async ({ stationId, fuel, range }) => {
  if (!pool) {
    return null;
  }

  const rangeConf = RANGE_CONFIG[range];
  if (!rangeConf) {
    return null;
  }

  const column = fuelColumn(fuel);
  const to = new Date();
  const from = new Date(to.getTime() - rangeConf.ms);

  if (rangeConf.mode === "raw") {
    const { rows } = await pool.query(
      `select t, v
         from (
           (select changed_at as t, ${column} as v
              from price_changes
             where station_id = $1 and ${column} is not null and changed_at < $2
             order by changed_at desc
             limit 1)
           union all
           (select changed_at as t, ${column} as v
              from price_changes
             where station_id = $1 and ${column} is not null
               and changed_at >= $2 and changed_at <= $3)
         ) points
        order by t`,
      [stationId, from, to],
    );

    return {
      mode: "raw",
      from,
      to,
      points: rows.map((row) => ({ t: row.t.toISOString(), v: toPrice(row.v) })),
      band: [],
    };
  }

  const { rows } = await pool.query(
    `select to_char(day, 'YYYY-MM-DD') as day, min, max, avg
       from price_daily
      where station_id = $1
        and fuel = $2
        and day >= ($3::timestamptz at time zone $4)::date
      order by day`,
    [stationId, fuel, from, config.historyTimeZone],
  );

  return {
    mode: "day",
    from,
    to,
    points: rows.map((row) => ({ t: `${row.day}T00:00:00`, v: toPrice(row.avg) })),
    band: rows.map((row) => ({
      t: `${row.day}T00:00:00`,
      min: toPrice(row.min),
      max: toPrice(row.max),
      avg: toPrice(row.avg),
    })),
  };
};

/** Kennzahlen aus einem Verlauf. min/max sind beobachtet, nicht amtlich. */
export const summarizeHistory = (history) => {
  const rows = history.band.length ? history.band : history.points;
  if (rows.length === 0) {
    return null;
  }

  const mins = rows.map((row) => row.min ?? row.v);
  const maxs = rows.map((row) => row.max ?? row.v);
  const avgs = rows.map((row) => row.avg ?? row.v);

  return {
    min: Math.min(...mins),
    max: Math.max(...maxs),
    avg: round3(avgs.reduce((sum, value) => sum + value, 0) / avgs.length),
    points: rows.length,
  };
};

export const getCoverage = async (stationId = null) => {
  if (!pool) {
    return null;
  }

  const filter = "$1::uuid[] is null or station_id = any($1::uuid[])";
  const params = [stationId ? [stationId] : null];

  const [snapshots, changes, days] = await Promise.all([
    pool.query(
      `select count(*)::int as samples,
              min(captured_at) as first_at,
              max(captured_at) as last_at
         from price_snapshots
        where ${filter}`,
      params,
    ),
    pool.query(
      `select count(*)::int as changes,
              min(changed_at) as first_at,
              max(changed_at) as last_at
         from price_changes
        where ${filter}`,
      params,
    ),
    pool.query(
      `select count(distinct day)::int as days,
              min(day)::text as first_day,
              max(day)::text as last_day
         from price_daily
        where ${filter}`,
      params,
    ),
  ]);

  const job = await getJobStatus();

  return {
    stationId,
    snapshots: snapshots.rows[0],
    changes: changes.rows[0],
    daily: days.rows[0],
    job: job?.lastRun ?? null,
  };
};

export const listTrackedStations = async () => {
  if (!pool) {
    return [];
  }
  const { rows } = await pool.query(
    `select s.station_id, s.name, s.place, s.is_pinned, s.last_fetch_at,
            (select count(*)::int from price_snapshots p where p.station_id = s.station_id) as samples,
            (select min(day)::text from price_daily d where d.station_id = s.station_id) as first_day,
            (select max(day)::text from price_daily d where d.station_id = s.station_id) as last_day
       from tracked_stations s
      order by s.name`,
  );
  return rows;
};

/**
 * Kompakte 7-Tage-Reihe plus Preis von vor 24 Stunden fuer die Sparkline in der
 * Ergebnisliste - eine Abfrage fuer alle sichtbaren Tankstellen.
 */
export const querySparklines = async (stationIds, fuel, days = 7) => {
  if (!pool || stationIds.length === 0) {
    return {};
  }

  const column = fuelColumn(fuel);

  const [dailyRows, agoRows] = await Promise.all([
    pool.query(
      `select station_id, to_char(day, 'YYYY-MM-DD') as day, avg
         from price_daily
        where station_id = any($1::uuid[])
          and fuel = $2
          and day >= (now() at time zone $3)::date - $4::int
        order by station_id, day`,
      [stationIds, fuel, config.historyTimeZone, days],
    ),
    pool.query(
      `select distinct on (station_id) station_id, ${column} as price
         from price_changes
        where station_id = any($1::uuid[])
          and ${column} is not null
          and changed_at <= now() - interval '24 hours'
        order by station_id, changed_at desc`,
      [stationIds],
    ),
  ]);

  const result = {};
  for (const id of stationIds) {
    result[id] = { points: [], price24hAgo: null };
  }

  for (const row of dailyRows.rows) {
    if (result[row.station_id]) {
      result[row.station_id].points.push({ day: row.day, v: toPrice(row.avg) });
    }
  }

  for (const row of agoRows.rows) {
    if (result[row.station_id]) {
      result[row.station_id].price24hAgo = toPrice(row.price);
    }
  }

  return result;
};



