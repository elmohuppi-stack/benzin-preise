/**
 * Leert die lokale Preis-Historie (Snapshots, Aenderungen, Tagesaggregate).
 *
 * Aufruf:  make demo-data-clean
 *
 * Gedacht fuer die Entwicklungsumgebung: nach einem Demo-Lauf wieder saubere
 * Verhaeltnisse schaffen. In production gesperrt.
 */
import { config } from "../config.js";
import { hasDatabase, pool } from "../db.js";

const main = async () => {
  if (config.nodeEnv === "production") {
    console.error("Abbruch: die Historie laesst sich in production nicht leeren.");
    process.exit(1);
  }

  if (!hasDatabase) {
    console.error("Abbruch: DATABASE_URL fehlt.");
    process.exit(1);
  }

  const snapshots = await pool.query("delete from price_snapshots");
  const changes = await pool.query("delete from price_changes");
  const daily = await pool.query("delete from price_daily");
  await pool.query("delete from job_runs");

  console.log(
    `Historie geleert: ${snapshots.rowCount} Messungen, ${changes.rowCount} Aenderungen, ${daily.rowCount} Tagesaggregate.`,
  );
  console.log("Beobachtete Tankstellen bleiben erhalten.");

  await pool.end();
};

main().catch(async (error) => {
  console.error("Fehler:", error.message);
  await pool?.end().catch(() => {});
  process.exit(1);
});
