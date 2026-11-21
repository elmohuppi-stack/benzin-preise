import { Cron } from "croner";
import { config } from "../config.js";
import {
  hasDatabase,
  pool,
  runMigrations,
  sleep,
  withAdvisoryLock,
} from "../db.js";
import {
  fetchPricesByStationIdsWithRetry,
  fetchStationsWithRetry,
  mapStations,
} from "../tankerkoenig.js";
import {
  countTrackedStations,
  markFetched,
  persistSamples,
  pruneSnapshots,
  recordRun,
  registerSearch,
  rollupDaily,
  selectTargetStations,
} from "../history-store.js";

// Tankerkoenig erlaubt maximal 10 IDs pro prices.php-Aufruf.
const IDS_PER_REQUEST = 10;

const log = (level, message, extra = {}) => {
  console.log(
    JSON.stringify({ level, time: new Date().toISOString(), message, ...extra }),
  );
};

const chunk = (items, size) => {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
};

// "false" bedeutet laut API "fuehrt diese Sorte nicht" -> NULL, nicht 0.
const toPrice = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const buildSamples = (stations, prices, capturedAt) =>
  stations.map((station) => {
    const price = prices[station.station_id] || {};
    return {
      stationId: station.station_id,
      capturedAt,
      e5: toPrice(price.e5),
      e10: toPrice(price.e10),
      diesel: toPrice(price.diesel),
      isOpen: price.status === "open",
    };
  });

/**
 * Erster Start ohne jede Suchanfrage: die Tankstellen der Heimatregion
 * eintragen, damit die Historie nicht 30 Minuten lang leer bleibt.
 */
const seedFromHomeRegion = async () => {
  log("info", "keine beobachteten Tankstellen - Seed ueber Heimatregion", {
    lat: config.historyHomeLat,
    lng: config.historyHomeLng,
    radius: config.historyHomeRadiusKm,
  });

  const stations = await fetchStationsWithRetry({
    baseUrl: config.tankApiBaseUrl,
    apiKey: config.tankApiKey,
    lat: config.historyHomeLat,
    lng: config.historyHomeLng,
    radius: config.historyHomeRadiusKm,
    fuel: "all",
    sort: "dist",
    timeoutMs: config.requestTimeoutMs,
    retryCount: config.retryCount,
    retryBaseDelayMs: config.retryBaseDelayMs,
  });

  const mapped = mapStations(stations, "e10");
  await registerSearch({
    stations: mapped,
    lat: config.historyHomeLat,
    lng: config.historyHomeLng,
    radius: config.historyHomeRadiusKm,
  });

  log("info", "Seed abgeschlossen", { stations: mapped.length });
  return mapped.length;
};

const collectOnce = async () => {
  const targets = await selectTargetStations(config.historyMaxStations);

  if (targets.length === 0) {
    log("warn", "keine Ziel-Tankstellen - Job hat nichts zu tun");
    return { requested: 0, stations: 0 };
  }

  let requested = 0;
  let stationCount = 0;

  for (const [index, group] of chunk(targets, IDS_PER_REQUEST).entries()) {
    // Budget der API ist 1 Request/Minute - zwischen Bloecken warten.
    if (index > 0) {
      await sleep(config.historyMinRequestGapMs);
    }

    const capturedAt = new Date();
    const stationIds = group.map((station) => station.station_id);

    const prices = await fetchPricesByStationIdsWithRetry({
      baseUrl: config.tankApiBaseUrl,
      apiKey: config.tankApiKey,
      stationIds,
      timeoutMs: config.requestTimeoutMs,
      // kein Retry im Tick: ein Fehlschlag wird beim naechsten Lauf nachgeholt,
      // statt das Minutenbudget zu verbrennen
      retryCount: 0,
      retryBaseDelayMs: 0,
    });

    requested += 1;

    const client = await pool.connect();
    try {
      await client.query("begin");
      const written = await persistSamples(
        client,
        buildSamples(group, prices, capturedAt),
      );
      await rollupDaily(client, stationIds);
      await client.query("commit");

      log("info", "Messung gespeichert", {
        stations: group.length,
        snapshots: written.snapshots,
        changes: written.changes,
      });
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }

    await markFetched(stationIds, capturedAt);
    stationCount += group.length;
  }

  const pruned = await pruneSnapshots();
  if (pruned > 0) {
    log("info", "alte Rohdaten entfernt", { rows: pruned });
  }

  return { requested, stations: stationCount };
};

const tick = async () => {
  if (!hasDatabase) {
    return;
  }

  const startedAt = new Date();

  try {
    const result = await withAdvisoryLock("collect-prices", async () => {
      if (config.historySeedOnStart && (await countTrackedStations()) === 0) {
        await seedFromHomeRegion();
      }
      return collectOnce();
    });

    if (!result) {
      log("warn", "Job uebersprungen - Advisory-Lock belegt");
      return;
    }

    await recordRun({
      startedAt,
      finishedAt: new Date(),
      ok: true,
      requested: result.requested,
      stations: result.stations,
      durationMs: Date.now() - startedAt.getTime(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log("error", "Job fehlgeschlagen", { error: message });

    try {
      await recordRun({
        startedAt,
        finishedAt: new Date(),
        ok: false,
        error: message,
        durationMs: Date.now() - startedAt.getTime(),
      });
    } catch (recordError) {
      log("error", "job_runs konnte nicht geschrieben werden", {
        error: recordError.message,
      });
    }
  }
};

const main = async () => {
  if (!hasDatabase) {
    log("error", "DATABASE_URL fehlt - der History-Job kann nicht laufen");
    process.exit(1);
  }

  const applied = await runMigrations({
    logger: { info: (extra, message) => log("info", message, extra) },
  });
  log("info", "Migrationen geprueft", { applied });

  let running = false;
  const guardedTick = async () => {
    if (running) {
      log("warn", "vorheriger Lauf noch aktiv - Tick uebersprungen");
      return;
    }
    running = true;
    try {
      await tick();
    } finally {
      running = false;
    }
  };

  log("info", "history-job gestartet", {
    cron: config.historyCron,
    timezone: config.historyTimeZone,
    maxStations: config.historyMaxStations,
  });

  // Direkt beim Start einmal messen, nicht erst nach 30 Minuten.
  await guardedTick();

  if (config.historyRunOnce) {
    log("info", "HISTORY_RUN_ONCE aktiv - beende nach einem Lauf");
    await pool.end();
    process.exit(0);
  }

  const cron = new Cron(
    config.historyCron,
    { timezone: config.historyTimeZone },
    () => {
      void guardedTick();
    },
  );

  log("info", "naechster Lauf geplant", {
    next: cron.nextRun()?.toISOString() ?? null,
  });

  const shutdown = async (signal) => {
    log("info", "beende history-job", { signal });
    cron.stop();
    await pool.end();
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
};

main().catch(async (error) => {
  log("error", "Start fehlgeschlagen", { error: error.message });
  await pool?.end().catch(() => {});
  process.exit(1);
});


