import { useEffect, useMemo, useRef, useState } from "react";
import { formatPrice } from "../format";
import type { HistoryRange, HistoryResponse } from "../types";

const PADDING = { left: 44, right: 10, top: 12, bottom: 24 };
const DAY_MS = 24 * 60 * 60 * 1000;

const formatTick = (t: number, range: HistoryRange) => {
  const date = new Date(t);
  if (range === "24h") {
    return date.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  }
  if (range === "2d") {
    return `${date.toLocaleDateString("de-DE", { weekday: "short" })} ${date.toLocaleTimeString(
      "de-DE",
      { hour: "2-digit" },
    )}`;
  }
  if (range === "7d" || range === "30d") {
    return date.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" });
  }
  if (range === "3m" || range === "12m") {
    return date.toLocaleDateString("de-DE", { month: "short" });
  }
  return String(date.getFullYear());
};

const formatTooltipDate = (t: number, range: HistoryRange) => {
  const date = new Date(t);
  const short = date.toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  });
  if (range === "24h" || range === "2d") {
    return `${short} · ${date.toLocaleTimeString("de-DE", {
      hour: "2-digit",
      minute: "2-digit",
    })}`;
  }
  return short;
};

type Props = {
  history: HistoryResponse;
};

type Geometry = {
  plotH: number;
  positions: Array<{ t: string; v: number; ms: number; x: number; y: number }>;
  yTicks: Array<{ value: number; y: number; label: string }>;
  xTicks: Array<{ x: number; label: string; anchor: string }>;
  line: string;
  band: string;
  gapWidth: number;
};

/**
 * Rechnet Verlauf + Achsen in Pixel um. Bewusst ohne Chart-Bibliothek: das
 * Markup bleibt klein und wir kontrollieren die Preistreppe exakt.
 */
const buildGeometry = (
  history: HistoryResponse,
  width: number,
  height: number,
): Geometry | null => {
  if (history.points.length === 0 || width < 60) {
    return null;
  }

  const from = new Date(history.from).getTime();
  const to = new Date(history.to).getTime();
  const span = Math.max(1, to - from);
  const plotW = Math.max(10, width - PADDING.left - PADDING.right);
  const plotH = Math.max(10, height - PADDING.top - PADDING.bottom);

  const values: number[] = [];
  for (const point of history.points) {
    values.push(point.v);
  }
  for (const row of history.band) {
    values.push(row.min, row.max);
  }

  let low = Math.min(...values);
  let high = Math.max(...values);
  if (high - low < 0.02) {
    const middle = (high + low) / 2;
    low = middle - 0.01;
    high = middle + 0.01;
  }
  const margin = (high - low) * 0.12;
  low -= margin;
  high += margin;

  const x = (t: number) => PADDING.left + ((t - from) / span) * plotW;
  const y = (v: number) => PADDING.top + (1 - (v - low) / (high - low)) * plotH;

  // Nachkommastellen so, dass sich benachbarte Labels unterscheiden
  const tickStep = (high - low) / 4;
  const decimals = Math.max(2, Math.min(3, Math.ceil(-Math.log10(tickStep))));

  const yTicks = [0, 1, 2, 3, 4].map((index) => {
    const value = low + ((high - low) * index) / 4;
    return { value, y: y(value), label: value.toFixed(decimals).replace(".", ",") };
  });

  const tickCount = width >= 560 ? 6 : 4;
  const xTicks = Array.from({ length: tickCount + 1 }, (_, index) => {
    const t = from + (span * index) / tickCount;
    return {
      x: x(t),
      label: formatTick(t, history.range),
      anchor: index === 0 ? "start" : index === tickCount ? "end" : "middle",
    };
  });

  const positions = history.points.map((point) => {
    const ms = new Date(point.t).getTime();
    return { ...point, ms, x: x(ms), y: y(point.v) };
  });

  let line = `M ${positions[0].x.toFixed(1)},${positions[0].y.toFixed(1)}`;
  if (history.mode === "raw") {
    // Preistreppe: waagerecht bis zur naechsten Aenderung, dann senkrecht
    for (let index = 1; index < positions.length; index += 1) {
      const previous = positions[index - 1];
      const current = positions[index];
      line += ` L ${current.x.toFixed(1)},${previous.y.toFixed(1)}`;
      line += ` L ${current.x.toFixed(1)},${current.y.toFixed(1)}`;
    }
  } else {
    for (let index = 1; index < positions.length; index += 1) {
      line += ` L ${positions[index].x.toFixed(1)},${positions[index].y.toFixed(1)}`;
    }
  }

  let band = "";
  if (history.band.length > 1) {
    const upper = history.band
      .map((row, index) => {
        const at = x(new Date(row.t).getTime());
        return `${index === 0 ? "M" : "L"} ${at.toFixed(1)},${y(row.max).toFixed(1)}`;
      })
      .join(" ");
    const lower = [...history.band]
      .reverse()
      .map((row) => {
        const at = x(new Date(row.t).getTime());
        return `L ${at.toFixed(1)},${y(row.min).toFixed(1)}`;
      })
      .join(" ");
    band = `${upper} ${lower} Z`;
  }

  const firstMs = positions[0].ms;
  const gapWidth = firstMs - from > DAY_MS ? x(firstMs) - PADDING.left : 0;

  return { plotH, positions, yTicks, xTicks, line, band, gapWidth };
};


/** Sehr leichter Hook: misst die Breite des Containers fuer das SVG. */
const useElementWidth = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }

    const measure = () => setWidth(element.clientWidth);
    measure();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { ref, width };
};

export const PriceHistoryChart = ({ history }: Props) => {
  const { ref, width } = useElementWidth();
  const [hover, setHover] = useState<number | null>(null);
  const height = width > 0 && width < 520 ? 186 : 250;
  const geometry = useMemo(
    () => buildGeometry(history, width, height),
    [history, width, height],
  );

  if (history.points.length === 0) {
    return (
      <p className="state">
        Für diesen Zeitraum liegen noch keine Beobachtungen vor.
      </p>
    );
  }

  const active = hover !== null && geometry ? geometry.positions[hover] : undefined;
  const activeBand =
    active && history.band.length > 0
      ? history.band.find((row) => new Date(row.t).getTime() === active.ms)
      : undefined;

  return (
    <div className="chart-wrap" ref={ref}>
      {geometry ? (
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Preisverlauf"
          onPointerMove={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            const scale = rect.width / width || 1;
            const px = (event.clientX - rect.left) / scale;
            let best = 0;
            let bestDistance = Number.POSITIVE_INFINITY;
            geometry.positions.forEach((position, index) => {
              const distance = Math.abs(position.x - px);
              if (distance < bestDistance) {
                bestDistance = distance;
                best = index;
              }
            });
            setHover(best);
          }}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <pattern
              id="history-gap"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line x1="0" y1="0" x2="0" y2="6" stroke="#ddd5c6" strokeWidth="1.5" />
            </pattern>
          </defs>

          {geometry.yTicks.map((tick) => (
            <g key={`y-${tick.value}`}>
              <line
                x1={PADDING.left}
                y1={tick.y}
                x2={width - PADDING.right}
                y2={tick.y}
                stroke="#e7e0d2"
                strokeWidth="1"
              />
              <text
                x={PADDING.left - 6}
                y={tick.y + 3.5}
                textAnchor="end"
                fontSize="10"
                fill="#5c6570"
              >
                {tick.label}
              </text>
            </g>
          ))}

          {geometry.gapWidth > 2 ? (
            <>
              <rect
                x={PADDING.left}
                y={PADDING.top}
                width={geometry.gapWidth}
                height={geometry.plotH}
                fill="url(#history-gap)"
              />
              <text
                x={PADDING.left + geometry.gapWidth / 2}
                y={PADDING.top + geometry.plotH / 2}
                textAnchor="middle"
                fontSize="10"
                fill="#8a8577"
              >
                keine Messwerte
              </text>
            </>
          ) : null}

          {geometry.band ? <path d={geometry.band} fill="#f9d7cd" opacity="0.7" /> : null}

          <path
            d={geometry.line}
            fill="none"
            stroke="#b63a2b"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {active ? (
            <>
              <line
                x1={active.x}
                y1={PADDING.top}
                x2={active.x}
                y2={PADDING.top + geometry.plotH}
                stroke="#1f2a37"
                strokeWidth="1"
                strokeDasharray="3 3"
                opacity="0.45"
              />
              <circle
                cx={active.x}
                cy={active.y}
                r="4"
                fill="#b63a2b"
                stroke="#fff"
                strokeWidth="2"
              />
            </>
          ) : null}

          {geometry.xTicks.map((tick, index) => (
            <text
              key={`x-${index}`}
              x={tick.x}
              y={height - 6}
              textAnchor={tick.anchor as "start" | "middle" | "end"}
              fontSize="10"
              fill="#5c6570"
            >
              {tick.label}
            </text>
          ))}
        </svg>
      ) : null}

      {active ? (
        <div
          className="chart-tip visible"
          style={{
            left: `${Math.max(52, Math.min(width - 52, active.x))}px`,
            top: `${active.y}px`,
          }}
        >
          <b>{formatPrice(active.v)}</b>
          <br />
          {formatTooltipDate(active.ms, history.range)}
          {activeBand ? (
            <>
              <br />
              Spanne {formatPrice(activeBand.min)} – {formatPrice(activeBand.max)}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

