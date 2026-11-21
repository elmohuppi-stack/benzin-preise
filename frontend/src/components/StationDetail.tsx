import { useEffect, useRef, useState } from "react";
import { fetchHistory } from "../api";
import { formatDelta, formatPrice, formatShortDate } from "../format";
import type { FuelType, HistoryRange, HistoryResponse, Station } from "../types";
import { PriceHistoryChart } from "./PriceHistoryChart";
import { RangeSelector } from "./RangeSelector";

const FUELS: Array<{ key: FuelType; label: string }> = [
  { key: "e5", label: "Super E5" },
  { key: "e10", label: "Super E10" },
  { key: "diesel", label: "Diesel" },
];

type Props = {
  station: Station;
  fuel: FuelType;
  range: HistoryRange;
  onFuelChange: (fuel: FuelType) => void;
  onRangeChange: (range: HistoryRange) => void;
  onClose: () => void;
  closeLabel?: string;
  /* Nur auf dem Handy: im aufgeklappten Block der Weg zur Karte, weil der Tipp
     auf die Kachel ihn nicht mehr automatisch ausloest. */
  onShowOnMap?: () => void;
  /* Inline = aufgeklappte Listenkachel auf dem Handy: Name und Adresse stehen
     schon im Kachelkopf, deshalb entfaellt die doppelte Kopfzeile. */
  inline?: boolean;
};

type Status = "idle" | "loading" | "error" | "disabled";

export const StationDetail = ({
  station,
  fuel,
  range,
  onFuelChange,
  onRangeChange,
  onClose,
  closeLabel = "← Zurück zur Liste",
  onShowOnMap,
  inline = false,
}: Props) => {
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  // Ein Zeitraum-Wechsel soll nicht jedes Mal neu laden, wenn er schon da war.
  const cache = useRef(new Map<string, HistoryResponse>());
  const cardRef = useRef<HTMLDivElement | null>(null);

  // Aufgeklappte Kachel: der Verlauf haengt unter Umstaenden unterhalb des
  // Bildschirmrands. Dann so weit nachziehen, dass die Kachel sichtbar wird -
  // ohne Sprung, aber ohne Animation, wenn das System sie abbestellt hat.
  useEffect(() => {
    if (!inline) {
      return;
    }

    const node = cardRef.current;
    if (!node) {
      return;
    }

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frame = requestAnimationFrame(() => {
      node.scrollIntoView({
        block: "nearest",
        behavior: reduceMotion ? "auto" : "smooth",
      });
    });

    return () => cancelAnimationFrame(frame);
    // Nur beim Aufklappen einmal ausrichten, nicht bei jedem Zeitraum-Wechsel.
  }, [inline, station.id]);

  const cacheKey = `${station.id}:${fuel}:${range}`;

  useEffect(() => {
    const cached = cache.current.get(cacheKey);
    if (cached) {
      setHistory(cached);
      setStatus("idle");
      setError(null);
      return;
    }

    let cancelled = false;
    setStatus("loading");
    setError(null);

    fetchHistory({ stationId: station.id, range, fuel })
      .then((result) => {
        if (cancelled) {
          return;
        }
        if (result === null) {
          setHistory(null);
          setStatus("disabled");
          return;
        }
        cache.current.set(cacheKey, result);
        setHistory(result);
        setStatus("idle");
      })
      .catch((loadError: unknown) => {
        if (cancelled) {
          return;
        }
        setError(
          loadError instanceof Error ? loadError.message : "Verlauf konnte nicht geladen werden",
        );
        setStatus("error");
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, station.id, range, fuel]);

  const currentPrice = station.prices[fuel] ?? station.prices.selected;
  const price24hAgo = history?.price24hAgo ?? null;
  const delta =
    typeof currentPrice === "number" && typeof price24hAgo === "number"
      ? currentPrice - price24hAgo
      : null;
  const deltaLabel = formatDelta(delta);
  const stats = history?.stats ?? null;
  const firstSample = history?.coverage.firstPointAt ?? null;

  return (
    <div className={`detail-card ${inline ? "detail-inline" : ""}`} ref={cardRef}>
      <div className="detail-top">
        <div className="detail-actions">
          <button type="button" className="detail-back" onClick={onClose}>
            {closeLabel}
          </button>
          {onShowOnMap ? (
            <button type="button" className="detail-back" onClick={onShowOnMap}>
              Auf Karte zeigen
            </button>
          ) : null}
        </div>
        {inline ? null : (
          <div className="detail-title">
            <strong>{station.name || station.brand || "Tankstelle"}</strong>
            <span>
              {station.street} {station.houseNumber}, {station.postCode} {station.place} ·{" "}
              {station.dist.toFixed(2)} km · {station.isOpen ? "Offen" : "Geschlossen"}
            </span>
          </div>
        )}
      </div>

      <div className="detail-current">
        <div className="cur-price">
          <span className="cur-val">{formatPrice(currentPrice)}</span>
          <span className="cur-label">
            {FUELS.find((entry) => entry.key === fuel)?.label} · aktuell
          </span>
        </div>
        {deltaLabel ? (
          <div className={`delta-big ${delta !== null && delta < 0 ? "down" : "up"}`}>
            {deltaLabel}
            <small>gegenüber gestern</small>
          </div>
        ) : null}
      </div>

      <div className="fuel-chips" role="group" aria-label="Kraftstoff">
        {FUELS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            className="chip"
            aria-pressed={entry.key === fuel}
            onClick={() => onFuelChange(entry.key)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div>
        <div className="range-head">
          <strong>Verlauf</strong>
          <span className="range-hint">
            {status === "loading" ? "lade …" : "Beobachtung alle 30 min"}
          </span>
        </div>
        <RangeSelector value={range} onChange={onRangeChange} />
      </div>

      {status === "disabled" ? (
        <p className="coverage-note">
          Der Preis-Verlauf ist auf diesem Server nicht aktiviert.
        </p>
      ) : null}

      {status === "error" ? <p className="state error">{error}</p> : null}

      {status === "loading" && !history ? <p className="state">Lade Verlauf …</p> : null}

      {history ? <PriceHistoryChart history={history} /> : null}

      {stats ? (
        <div className="stats-row">
          <div className="stat">
            <span>Tief</span>
            <strong>{formatPrice(stats.min)}</strong>
          </div>
          <div className="stat">
            <span>Hoch</span>
            <strong>{formatPrice(stats.max)}</strong>
          </div>
          <div className="stat">
            <span>Ø</span>
            <strong>{formatPrice(stats.avg, 2)}</strong>
          </div>
          <div className="stat">
            <span>{history?.mode === "raw" ? "Proben" : "Tage"}</span>
            <strong>{stats.points}</strong>
          </div>
        </div>
      ) : null}

      {firstSample ? (
        <p className="coverage-note">
          Eigene Messung ab {formatShortDate(firstSample)} · angezeigt werden beobachtete
          Min/Max/Ø, nicht das amtliche Tagesextrem.
        </p>
      ) : null}
    </div>
  );
};
