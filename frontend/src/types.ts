export type FuelType = "e5" | "e10" | "diesel";

export type Station = {
  id: string;
  name: string;
  brand: string;
  street: string;
  houseNumber: string;
  postCode: number;
  place: string;
  lat: number;
  lng: number;
  dist: number;
  isOpen: boolean;
  prices: {
    e5: number | null;
    e10: number | null;
    diesel: number | null;
    selected: number | null;
  };
};

export type StationResponse = {
  source: "cache" | "upstream" | "stale";
  stale: boolean;
  count: number;
  stations: Station[];
  lastUpdated: string;
  ageMinutes: number;
};

export type HistoryRange = "24h" | "2d" | "7d" | "30d" | "3m" | "12m" | "2y" | "5y";

export type HistoryPoint = { t: string; v: number };

export type HistoryBandPoint = { t: string; min: number; max: number; avg: number };

export type HistoryStats = {
  min: number;
  max: number;
  avg: number;
  points: number;
};

export type HistoryResponse = {
  stationId: string;
  fuel: FuelType;
  range: HistoryRange;
  mode: "raw" | "day";
  timezone: string;
  from: string;
  to: string;
  points: HistoryPoint[];
  band: HistoryBandPoint[];
  stats: HistoryStats | null;
  price24hAgo: number | null;
  coverage: {
    firstPointAt: string | null;
    points: number;
  };
};

export type SparklineItem = {
  stationId: string;
  points: Array<{ day: string; v: number }>;
  price24hAgo: number | null;
};

export type SparklineResponse = {
  fuel: FuelType;
  days: number;
  items: SparklineItem[];
};

