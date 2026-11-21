export const formatPrice = (value: number | null | undefined, digits = 3) =>
  typeof value === "number" && Number.isFinite(value)
    ? `${value.toLocaleString("de-DE", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      })} €`
    : "–";

/** Cent-Angabe mit Vorzeichen, z. B. "▼ 2,0 ct" / "± 0". */
export const formatDelta = (delta: number | null | undefined) => {
  if (typeof delta !== "number" || !Number.isFinite(delta)) {
    return null;
  }
  if (Math.abs(delta) < 0.0005) {
    return "± 0";
  }
  const cents = Math.abs(delta * 100).toLocaleString("de-DE", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return `${delta < 0 ? "▼" : "▲"} ${cents} ct`;
};

export const formatShortDate = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
};
