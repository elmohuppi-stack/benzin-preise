const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isMissingApiKey = (apiKey) =>
  !apiKey || apiKey.trim() === "" || apiKey === "replace_with_real_key";

const normalizeFuel = (fuel) => {
  const normalized = (fuel || "e10").toLowerCase();
  return ["e5", "e10", "diesel"].includes(normalized) ? normalized : "e10";
};

// "all" ist fuer den Seed-Lauf des History-Jobs: dort sollen alle Tankstellen
// einer Region erfasst werden, nicht nur die einer Sorte.
const resolveFuelType = (fuel) => (fuel === "all" ? "all" : normalizeFuel(fuel));

const normalizePrice = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export const fetchStationsWithRetry = async ({
  baseUrl,
  apiKey,
  lat,
  lng,
  radius,
  fuel,
  sort,
  timeoutMs,
  retryCount,
  retryBaseDelayMs,
}) => {
  if (isMissingApiKey(apiKey)) {
    throw new Error(
      "TANK_API_KEY fehlt oder ist noch auf dem Platzhalterwert gesetzt",
    );
  }

  const params = new URLSearchParams({
    lat: String(lat),
    lng: String(lng),
    rad: String(radius),
    sort,
    type: resolveFuelType(fuel),
    apikey: apiKey,
  });

  const url = `${baseUrl.replace(/\/$/, "")}/list.php?${params.toString()}`;

  let attempt = 0;
  while (attempt <= retryCount) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);

      if (!response.ok) {
        throw new Error(`Upstream HTTP ${response.status}`);
      }

      const data = await response.json();
      if (!data?.ok) {
        throw new Error(
          data?.message || data?.error || "Upstream Antwort ohne ok=true",
        );
      }

      return data.stations || [];
    } catch (error) {
      clearTimeout(timeout);

      if (attempt === retryCount) {
        throw error;
      }

      const backoffMs = retryBaseDelayMs * (attempt + 1);
      await wait(backoffMs);
      attempt += 1;
    }
  }

  return [];
};

export const fetchPricesByStationIdsWithRetry = async ({
  baseUrl,
  apiKey,
  stationIds,
  timeoutMs,
  retryCount,
  retryBaseDelayMs,
}) => {
  if (!apiKey || stationIds.length === 0) {
    return {};
  }

  const params = new URLSearchParams({
    ids: stationIds.join(","),
    apikey: apiKey,
  });

  const url = `${baseUrl.replace(/\/$/, "")}/prices.php?${params.toString()}`;

  let attempt = 0;
  while (attempt <= retryCount) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);

      if (!response.ok) {
        throw new Error(`Upstream HTTP ${response.status}`);
      }

      const data = await response.json();
      if (!data?.ok || !data?.prices) {
        throw new Error(
          data?.message || data?.error || "Upstream Antwort ohne Preisdaten",
        );
      }

      return data.prices;
    } catch (error) {
      clearTimeout(timeout);

      if (attempt === retryCount) {
        return {};
      }

      const backoffMs = retryBaseDelayMs * (attempt + 1);
      await wait(backoffMs);
      attempt += 1;
    }
  }

  return {};
};

export const mapStations = (stations, fuelType, pricesByStationId = {}) =>
  stations.map((station) => ({
    id: station.id,
    name: station.name,
    brand: station.brand,
    street: station.street,
    houseNumber: station.houseNumber,
    postCode: station.postCode,
    place: station.place,
    lat: station.lat,
    lng: station.lng,
    dist: station.dist,
    isOpen: station.isOpen,
    prices: {
      e5: normalizePrice(pricesByStationId?.[station.id]?.e5 ?? station.e5),
      e10: normalizePrice(pricesByStationId?.[station.id]?.e10 ?? station.e10),
      diesel: normalizePrice(
        pricesByStationId?.[station.id]?.diesel ?? station.diesel,
      ),
      selected:
        normalizePrice(pricesByStationId?.[station.id]?.[fuelType]) ??
        normalizePrice(station[fuelType]) ??
        normalizePrice(station.price),
    },
  }));
