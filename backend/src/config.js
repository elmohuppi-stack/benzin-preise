import dotenv from "dotenv";

dotenv.config({ path: process.env.DOTENV_CONFIG_PATH });

const toNumber = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const toBoolean = (value, fallback) => {
  if (value === undefined || value === "") {
    return fallback;
  }
  return !["0", "false", "no"].includes(String(value).toLowerCase());
};

const toList = (value) =>
  (value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

export const config = {
  nodeEnv: process.env.NODE_ENV || "development",
  port: toNumber(process.env.PORT, 3000),
  logLevel: process.env.LOG_LEVEL || "info",
  frontendOrigin: process.env.FRONTEND_ORIGIN || "http://localhost:5173",
  tankApiKey: process.env.TANK_API_KEY || "",
  tankApiBaseUrl:
    process.env.TANK_API_BASE_URL ||
    "https://creativecommons.tankerkoenig.de/json",
  requestTimeoutMs: toNumber(process.env.REQUEST_TIMEOUT_MS, 6000),
  retryCount: toNumber(process.env.UPSTREAM_RETRY_COUNT, 2),
  retryBaseDelayMs: toNumber(process.env.UPSTREAM_RETRY_BASE_DELAY_MS, 250),
  cacheTtlSeconds: toNumber(process.env.CACHE_TTL_SECONDS, 600),
  rateLimitWindowSeconds: toNumber(process.env.RATE_LIMIT_WINDOW_SECONDS, 60),
  rateLimitMaxRequests: toNumber(process.env.RATE_LIMIT_MAX_REQUESTS, 90),

  // Preis-Historie
  databaseUrl: process.env.DATABASE_URL || "",
  historyCron: process.env.HISTORY_CRON || "*/30 * * * *",
  historyTimeZone: process.env.HISTORY_TIMEZONE || "Europe/Berlin",
  historyMaxStations: toNumber(process.env.HISTORY_MAX_STATIONS, 20),
  historyPinnedStations: toList(process.env.HISTORY_PINNED),
  historyRegionTtlDays: toNumber(process.env.HISTORY_REGION_TTL_DAYS, 30),
  historySnapshotRetentionDays: toNumber(
    process.env.HISTORY_SNAPSHOT_RETENTION_DAYS,
    90,
  ),
  historyMinRequestGapMs: toNumber(
    process.env.HISTORY_MIN_REQUEST_GAP_MS,
    65_000,
  ),
  historySeedOnStart: toBoolean(process.env.HISTORY_SEED_ON_START, true),
  // HISTORY_RUN_ONCE=true: einmal messen und beenden (lokale Tests, manuelles Nachholen)
  historyRunOnce: toBoolean(process.env.HISTORY_RUN_ONCE, false),
  historyHomeLat: toNumber(process.env.HISTORY_HOME_LAT, 49.0489),
  historyHomeLng: toNumber(process.env.HISTORY_HOME_LNG, 8.2596),
  historyHomeRadiusKm: toNumber(process.env.HISTORY_HOME_RADIUS_KM, 5),
};

