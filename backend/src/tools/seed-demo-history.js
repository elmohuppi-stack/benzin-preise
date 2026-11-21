/**
 * Demo-Historie fuer lokale Tests.
 *
 * Erzeugt drei Tage Halbstunden-Messungen fuer alle beobachteten Tankstellen,
 * damit Chart, Sparkline und Zeitraumwechsel ohne Warten auf echte
 * Preisaenderungen geprueft werden koennen.
 *
 * Aufruf:  make demo-data     (setzt HISTORY_RUN_ONCE nicht, laeuft einmal)
 *
 * Absichtlich gesperrt, wenn NODE_ENV=production ist: die erfundenen Preise
 * wuerden die echte Historie verfaelschen und liessen sich nicht mehr sauber
 * entfernen.
 */
import { config } from "../config.js";
import { hasDatabase, pool } from "../db.js";
import { persistSamples, rollupDaily } from "../history-store.js";

const DAYS = 3;
const HALF_HOURS = DAYS * 48;

// Typischer Tagesgang in Cent: teuer morgens 7-9 und abends 17-19,
// billig nachts 4-6.
const INTRADAY_CT = [
  4, 3, 2, 0, -4, -8, -6, 6, 9, 8, 4, 2,
  3, 2, 1, 2, 5, 9, 10, 7, 3, 0, -2, 2,
];

const round3 = (value) => Math.round(value * 1000) / 1000;

const main = async () => {
  if (config.nodeEnv === "production") {
    console.error("Abbruch: Demo-Daten sind in production gesperrt.");
    process.exit(1);
  }

  if (!hasDatabase) {
    console.error("Abbruch: DATABASE_URL fehlt.");
    process.exit(1);
  }

  const { rows: stations } = await pool.query(
    `select s.station_id,
            (select p.e5     from price_snapshots p where p.station_id = s.station_id and p.e5     is not null order by p.captured_at desc limit 1) as e5,
            (select p.e10    from price_snapshots p where p.station_id = s.station_id and p.e10    is not null order by p.captured_at desc limit 1) as e10,
            (select p.diesel from price_snapshots p where p.station_id = s.station_id and p.diesel is not null order by p.captured_at desc limit 1) as diesel
       from tracked_stations s
      order by s.name`,
  );

  if (stations.length === 0) {
    console.error(
      "Keine beobachteten Tankstellen. Einmal die App starten und suchen (oder den Job laufen lassen), dann erneut.",
    );
    await pool.end();
    process.exit(1);
  }

  console.log(`Erzeuge Demo-Historie fuer ${stations.length} Tankstellen (${DAYS} Tage)...`);

  const now = Date.now();
  const ids = stations.map((station) => station.station_id);
  let snapshots = 0;
  let changes = 0;

  for (let step = HALF_HOURS; step >= 0; step -= 1) {
    const capturedAt = new Date(now - step * 30 * 60 * 1000);
    const hour = capturedAt.getHours();
    const dayOffset = Math.floor(step / 48) * 0.004;

    const samples = stations.map((station) => {
      const shift = (INTRADAY_CT[hour] + dayOffset * 100) / 100;
      const base = (value, fallback) =>
        value === null ? fallback + shift : Number(value) + shift;
      return {
        stationId: station.station_id,
        capturedAt,
        e5: round3(base(station.e5, 1.91)),
        e10: round3(base(station.e10, 1.85)),
        diesel: round3(base(station.diesel, 2.13)),
        isOpen: hour >= 6 && hour <= 22,
      };
    });

    const client = await pool.connect();
    try {
      await client.query("begin");
      const written = await persistSamples(client, samples);
      await rollupDaily(client, ids);
      await client.query("commit");
      snapshots += written.snapshots;
      changes += written.changes;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  const { rows } = await pool.query(
    "select count(*)::int as tage, min(day)::text as von, max(day)::text as bis from price_daily",
  );

  console.log(
    `Fertig: ${snapshots} Messungen, ${changes} Preisaenderungen, ${rows[0].tage} Tagesaggregate (${rows[0].von} bis ${rows[0].bis}).`,
  );
  console.log("Entfernen mit:  make demo-data-clean");

  await pool.end();
};

main().catch(async (error) => {
  console.error("Fehler:", error.message);
  await pool?.end().catch(() => {});
  process.exit(1);
});
