import type { HistoryRange } from "../types";

export const HISTORY_RANGES: Array<{ key: HistoryRange; label: string }> = [
  { key: "24h", label: "24 h" },
  { key: "2d", label: "2 T" },
  { key: "7d", label: "7 T" },
  { key: "30d", label: "30 T" },
  { key: "3m", label: "3 M" },
  { key: "12m", label: "12 M" },
  { key: "2y", label: "2 J" },
  { key: "5y", label: "5 J" },
];

type Props = {
  value: HistoryRange;
  onChange: (range: HistoryRange) => void;
};

export const RangeSelector = ({ value, onChange }: Props) => (
  <div className="range-selector" role="group" aria-label="Zeitraum">
    {HISTORY_RANGES.map((range) => (
      <button
        key={range.key}
        type="button"
        className="range-btn"
        aria-pressed={range.key === value}
        onClick={() => onChange(range.key)}
      >
        {range.label}
      </button>
    ))}
  </div>
);
