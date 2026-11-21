import type { ReactNode } from "react";
import { formatDelta, formatPrice } from "../format";
import type { SparklineItem, Station } from "../types";

type Props = {
  stations: Station[];
  selectedId: string | null;
  sparklines: Record<string, SparklineItem>;
  onSelect: (id: string) => void;
  onOpenHistory: (id: string) => void;
  /* Handy: die Kachel klappt auf und zeigt den Verlauf direkt darunter.
     Dann ist der Kachelkopf ein Umschalter und braucht aria-expanded. */
  expandable?: boolean;
  expandedId?: string | null;
  renderExpanded?: (station: Station) => ReactNode;
};

const SPARK_WIDTH = 62;
const SPARK_HEIGHT = 22;

const Sparkline = ({ item }: { item: SparklineItem }) => {
  const values = item.points.map((point) => point.v);
  if (values.length < 2) {
    return null;
  }

  const padding = 2;
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || 0.01;
  const points = values
    .map((value, index) => {
      const x = padding + (index / (values.length - 1)) * (SPARK_WIDTH - padding * 2);
      const y =
        SPARK_HEIGHT - padding - ((value - low) / span) * (SPARK_HEIGHT - padding * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const color = values[values.length - 1] <= values[0] ? "#2f7d4f" : "#b63a2b";

  return (
    <svg
      className="spark"
      width={SPARK_WIDTH}
      height={SPARK_HEIGHT}
      viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
      aria-hidden="true"
    >
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth="1.7"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
};

export const StationList = ({
  stations,
  selectedId,
  sparklines,
  onSelect,
  onOpenHistory,
  expandable = false,
  expandedId = null,
  renderExpanded,
}: Props) => {
  if (stations.length === 0) {
    return <p className="state">Keine Treffer für diese Suche.</p>;
  }

  return (
    <ul className="station-list">
      {stations.map((station) => {
        const sparkline = sparklines[station.id];
        const price = station.prices.selected;
        const delta =
          sparkline && sparkline.price24hAgo !== null && typeof price === "number"
            ? price - sparkline.price24hAgo
            : null;
        const deltaLabel = formatDelta(delta);
        const isSelected = station.id === selectedId;
        const title = station.name || station.brand || "Tankstelle";
        const isExpanded = expandedId === station.id;
        const detailId = `station-detail-${station.id}`;

        return (
          <li
            key={station.id}
            className={`station-card ${isSelected ? "selected" : ""} ${
              isExpanded ? "expanded" : ""
            }`}
          >
            <button
              type="button"
              className="card-select"
              onClick={() => onSelect(station.id)}
              aria-expanded={expandable ? isExpanded : undefined}
              aria-controls={expandable ? detailId : undefined}
            >
              <span className="card-title">{title}</span>
              <span className="card-sub">
                {station.street} {station.houseNumber}, {station.postCode} {station.place}
              </span>
              <span className="card-meta">
                <span>{station.dist.toFixed(2)} km</span>
                <span>{station.isOpen ? "Offen" : "Geschlossen"}</span>
              </span>
            </button>

            <div className="card-price">
              <button
                type="button"
                className="price-btn"
                onClick={() => onOpenHistory(station.id)}
                aria-label={`Preisverlauf für ${title} anzeigen`}
              >
                <span className="price">{formatPrice(price)}</span>
                <span className="price-cta">Verlauf</span>
              </button>
              {deltaLabel ? (
                <span className={`delta ${delta !== null && delta < 0 ? "down" : "up"}`}>
                  {deltaLabel}
                </span>
              ) : null}
              {sparkline ? <Sparkline item={sparkline} /> : null}
            </div>

            {isExpanded && renderExpanded ? (
              <div className="card-detail" id={detailId}>
                {renderExpanded(station)}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
};

