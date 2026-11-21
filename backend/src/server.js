import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { config } from "./config.js";
import { createCache } from "./cache.js";
import { hasDatabase, runMigrations } from "./db.js";
import {
  fetchPricesByStationIdsWithRetry,
  fetchStationsWithRetry,
  mapStations,
} from "./tankerkoenig.js";
import {
  RANGE_CONFIG,
  getCoverage,
  isFuel,
  isRange,
  listTrackedStations,
  priceAt,
  queryHistory,
  querySparklines,
  registerSearch,
  summarizeHistory,
} from "./history-store.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NO_DATABASE = {
  error:
    "Preis-Historie ist nicht konfiguriert. DATABASE_URL setzen und den history-job starten.",
};


const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const roundCoord = (value) => Number(value).toFixed(3);
const isSearchRecord = (value) =>
  Boolean(
    value &&
    typeof value === "object" &&
    typeof value.fetchedAtMs === "number" &&
    Array.isArray(value.stations),
  );

const buildSearchResponse = (record, source, stale = false) => ({
  source,
  stale,
  count: record.stationCount ?? record.stations.length,
  stations: record.stations,
  lastUpdated: record.fetchedAt,
  ageMinutes: Math.max(
    0,
    Math.floor((Date.now() - record.fetchedAtMs) / 60000),
  ),
});

const app = Fastify({ logger: { level: config.logLevel } });
const cache = createCache({ logger: app.log });

// Jede Suche erweitert den Beobachtungs-Pool der Historie. Fehler hier duerfen
// die Live-Suche nie kaputt machen.
const trackSearch = async (stations, lat, lng, radius) => {
  if (!hasDatabase || !Array.isArray(stations) || stations.length === 0) {
    return;
  }

  try {
    await registerSearch({ stations, lat, lng, radius });
  } catch (error) {
    app.log.warn({ err: error }, "Suche konnte nicht fuer die Historie erfasst werden");
  }
};


await app.register(cors, {
  origin: config.frontendOrigin,
  credentials: false,
});

await app.register(rateLimit, {
  max: config.rateLimitMaxRequests,
  timeWindow: `${config.rateLimitWindowSeconds} seconds`,
});

app.get("/health", async () => ({
  status: "ok",
  service: "api",
  cache: cache.kind,
  database: hasDatabase ? "postgres" : "disabled",
  uptimeSeconds: Math.round(process.uptime()),
  timestamp: new Date().toISOString(),
}));

app.get("/api/stations", async (request, reply) => {
  const lat = Number(request.query.lat);
  const lng = Number(request.query.lng);
  const radius = clamp(Number(request.query.radius || 5), 1, 25);
  const fuel = (request.query.fuel || "e10").toLowerCase();
  const sort = request.query.sort === "dist" ? "dist" : "price";

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return reply.code(400).send({ error: "lat und lng sind erforderlich" });
  }

  if (!["e5", "e10", "diesel"].includes(fuel)) {
    return reply
      .code(400)
      .send({ error: "fuel muss e5, e10 oder diesel sein" });
  }

  const cacheKey = [
    "stations",
    roundCoord(lat),
    roundCoord(lng),
    radius,
    fuel,
    sort,
  ].join(":");

  const cached = await cache.get(cacheKey);
  if (isSearchRecord(cached)) {
    await trackSearch(cached.stations, lat, lng, radius);
    return buildSearchResponse(cached, "cache");
  }

  const cachedStale = await cache.getStale(cacheKey);

  try {
    const stations = await fetchStationsWithRetry({
      baseUrl: config.tankApiBaseUrl,
      apiKey: config.tankApiKey,
      lat,
      lng,
      radius,
      fuel,
      sort,
      timeoutMs: config.requestTimeoutMs,
      retryCount: config.retryCount,
      retryBaseDelayMs: config.retryBaseDelayMs,
    });

    const stationIds = stations
      .map((station) => station.id)
      .filter((stationId) => typeof stationId === "string" && stationId.length);

    const pricesByStationId = await fetchPricesByStationIdsWithRetry({
      baseUrl: config.tankApiBaseUrl,
      apiKey: config.tankApiKey,
      stationIds,
      timeoutMs: config.requestTimeoutMs,
      retryCount: config.retryCount,
      retryBaseDelayMs: config.retryBaseDelayMs,
    });

    const mapped = mapStations(stations, fuel, pricesByStationId);
    await trackSearch(mapped, lat, lng, radius);
    const record = {
      fetchedAtMs: Date.now(),
      fetchedAt: new Date().toISOString(),
      stationCount: mapped.length,
      stations: mapped,
    };

    await cache.set(cacheKey, record, config.cacheTtlSeconds);
    return buildSearchResponse(record, "upstream");
  } catch (error) {
    const errorMessage =
      error instanceof Error && error.message
        ? error.message
        : "Benzinpreisdienst aktuell nicht erreichbar";

    app.log.error(
      { err: error, errorMessage },
      "Fehler bei Tankstellenabfrage",
    );

    if (isSearchRecord(cachedStale)) {
      return buildSearchResponse(cachedStale, "stale", true);
    }

    const statusCode = errorMessage.includes("TANK_API_KEY") ? 503 : 502;

    return reply.code(statusCode).send({
      error: errorMessage,
    });
  }
});

/**
 * Preis-Verlauf einer Tankstelle.
 * range: 24h | 2d | 7d | 30d | 3m -> echte Preis-Aenderungen (Treppe)
 *        12m | 2y | 5y             -> Tagesaggregat (Min/Max-Band)
 */
app.get("/api/stations/:stationId/history", async (request, reply) => {
  if (!hasDatabase) {
    return reply.code(503).send(NO_DATABASE);
  }

  const { stationId } = request.params;
  if (!UUID_PATTERN.test(stationId)) {
    return reply.code(400).send({ error: "stationId muss eine UUID sein" });
  }

  const range = String(request.query.range || "24h");
  if (!isRange(range)) {
    return reply.code(400).send({
      error: `range muss einer von ${Object.keys(RANGE_CONFIG).join(", ")} sein`,
    });
  }

  const fuel = String(request.query.fuel || "e10").toLowerCase();
  if (!isFuel(fuel)) {
    return reply.code(400).send({ error: "fuel muss e5, e10 oder diesel sein" });
  }

  try {
    const history = await queryHistory({ stationId, fuel, range });
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const price24hAgo = await priceAt(stationId, fuel, dayAgo);

    return {
      stationId,
      fuel,
      range,
      mode: history.mode,
      timezone: config.historyTimeZone,
      from: history.from.toISOString(),
      to: history.to.toISOString(),
      points: history.points,
      band: history.band,
      stats: summarizeHistory(history),
      price24hAgo,
      coverage: {
        firstPointAt: history.points[0]?.t ?? null,
        points: history.points.length,
      },
    };
  } catch (error) {
    app.log.error({ err: error, stationId, range, fuel }, "Verlauf fehlgeschlagen");
    return reply.code(500).send({ error: "Verlauf konnte nicht geladen werden" });
  }
});

/** Sparkline-Daten (7 Tage) fuer alle sichtbaren Tankstellen in einem Aufruf. */
app.get("/api/history/sparklines", async (request, reply) => {
  if (!hasDatabase) {
    return reply.code(503).send(NO_DATABASE);
  }

  const ids = String(request.query.ids || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  if (ids.length === 0 || ids.length > 50) {
    return reply.code(400).send({ error: "ids erforderlich (1 bis 50 Stueck)" });
  }

  if (!ids.every((id) => UUID_PATTERN.test(id))) {
    return reply.code(400).send({ error: "ids muessen UUIDs sein" });
  }

  const fuel = String(request.query.fuel || "e10").toLowerCase();
  if (!isFuel(fuel)) {
    return reply.code(400).send({ error: "fuel muss e5, e10 oder diesel sein" });
  }

  const days = clamp(Number(request.query.days || 7), 1, 30);

  try {
    const data = await querySparklines(ids, fuel, days);
    return {
      fuel,
      days,
      items: Object.entries(data).map(([stationId, value]) => ({
        stationId,
        ...value,
      })),
    };
  } catch (error) {
    app.log.error({ err: error }, "Sparklines fehlgeschlagen");
    return reply.code(500).send({ error: "Sparklines konnten nicht geladen werden" });
  }
});

/** Ab wann liegen Daten vor? Fuer Betrieb und Debugging. */
app.get("/api/history/coverage", async (request, reply) => {
  if (!hasDatabase) {
    return reply.code(503).send(NO_DATABASE);
  }

  const stationId = request.query.stationId ? String(request.query.stationId) : null;
  if (stationId && !UUID_PATTERN.test(stationId)) {
    return reply.code(400).send({ error: "stationId muss eine UUID sein" });
  }

  try {
    const coverage = await getCoverage(stationId);
    return {
      ...coverage,
      stations: stationId ? undefined : await listTrackedStations(),
    };
  } catch (error) {
    app.log.error({ err: error }, "Coverage fehlgeschlagen");
    return reply.code(500).send({ error: "Coverage konnte nicht geladen werden" });
  }
});

const start = async () => {
  if (hasDatabase) {
    try {
      const applied = await runMigrations({ logger: app.log });
      app.log.info({ applied }, "Datenbank-Schema geprueft");
    } catch (error) {
      // Die Live-Suche funktioniert auch ohne Historie.
      app.log.error({ err: error }, "Migrationen fehlgeschlagen");
    }
  } else {
    app.log.warn(
      "DATABASE_URL fehlt - Preis-Historie ist deaktiviert, Live-Suche laeuft normal",
    );
  }

  try {
    await app.listen({ port: config.port, host: "0.0.0.0" });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
};

start();
