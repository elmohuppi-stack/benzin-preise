# 🚀 Deployment – benzin-preise

> **Push-Deploy (Stufe 1)** nach der Plattform-Doku (Repo `platform`, `STUFE-1-DEPLOY.md`).
> Wer die App nicht kennt, liest zuerst dort nach.

## Übersicht

| Aspekt | Wert |
|--------|------|
| App-Slug | `benzin-preise` |
| Frontend-Domain | `benzin.elmarhepp.de` (Port `3001`) |
| API-Domain | `benzin-api.elmarhepp.de` (Port `3002`) |
| Container | `benzin-preise-web`, `benzin-preise-api`, `benzin-preise-history` |
| Datenbank | `pg-shared`, Datenbank `benzin`, Rolle `benzin` |
| Netzwerk | `apps-net` (nur `api` und `history`, das Frontend nicht) |
| Server-Pfad | `/var/www/benzin-preise` |
| Deploy-Konfig | `/etc/elmarhepp/apps.d/benzin-preise.conf` |

## Deploy: automatisch bei jedem Push auf `main`

1. Ein Push auf `main` startet `.github/workflows/deploy.yml`.
2. Der Workflow ruft den gemeinsamen Workflow `elmohuppi-stack/deploy-workflow` auf, auf einen festen Commit gepinnt.
3. Der Workflow verbindet sich per SSH mit einem Schlüssel, der nur diesen einen Deploy erlaubt (forced command).
4. Auf dem Server baut `app-deploy` den Commit (Checkout, `docker compose build`, `up -d --remove-orphans`) und prüft danach, ob die Container laufen.

Ein erfolgreicher Lauf dauert rund 20 Sekunden. Der Schlüssel liegt im GitHub-Environment `production`, das nur von `main` aus deployen darf.

**Ergebnis prüfen**

```bash
ssh elmarhepp 'tail -1 /var/log/app-deploy/benzin-preise.jsonl'     # letzter Deploy, Ergebnis, SHA
ssh elmarhepp 'ls /var/log/app-deploy/runs/benzin-preise/ | tail -3' # Lauflogs
```

Schlägt ein Lauf fehl, steht die Ursache im Lauflog. Scheitert schon die Vorprüfung (zum Beispiel Drift), wird nichts angefasst. Scheitert der Build, geht der Checkout auf den vorherigen Stand zurück und nichts wird neu gestartet.

## Rollback

GitHub → Actions → **deploy** → **Run workflow** → im Feld `sha` den älteren Commit auf `main` eintragen. Der SHA muss auf `main` liegen.

Die Datenbank liegt in `pg-shared` und bleibt beim Rollback unberührt.

## Konfiguration auf dem Server

Die Datei `.env` liegt in `/var/www/benzin-preise` (Mode 600, nicht im Repo). Sie enthält diese Variablen:

| Variable | Zweck |
|----------|-------|
| `APP_SLUG`, `WEB_PORT`, `API_PORT` | Deployment, Ports `3001` und `3002` |
| `TANK_API_KEY`, `TANK_API_BASE_URL` | Tankerkoenig-API |
| `DATABASE_URL` | `postgresql://benzin:<passwort>@pg-shared:5432/benzin` |
| `FRONTEND_ORIGIN` | erlaubte Herkunft fuer CORS, bei Domainwechsel anpassen |
| `CACHE_TTL_SECONDS`, `RATE_LIMIT_*`, `UPSTREAM_*`, `REQUEST_TIMEOUT_MS` | Feinabstimmung der API |
| `LOG_LEVEL`, `NODE_ENV`, `PORT` | Laufzeit |

Die Migrationen (`backend/db/migrations/`) laufen beim Start von `api` und `history`.

Die Datei `/etc/elmarhepp/apps.d/benzin-preise.conf` steuert den Deploy:

- `EXCLUDE` nennt Dateien im Checkout, die der Drift-Schutz ignorieren soll. Heute sind es alte `.env.bak`-Dateien und `backend/.env.production` sowie `frontend/.env.production`. Die Dateien bleiben liegen, weil sie Geheimnisse enthalten.
- `UMAMI_ID` gehört zum Besucherzähler der Plattform. Beim Übernehmen der App darf er nicht verloren gehen.

## Prüfen

```bash
ssh elmarhepp 'cd /var/www/benzin-preise && docker compose ps'
curl -I https://benzin.elmarhepp.de/
curl -s https://benzin-api.elmarhepp.de/health              # database: postgres
curl -s https://benzin-api.elmarhepp.de/api/history/coverage
```

Logs des Sammel-Jobs (ein Lauf alle 30 Minuten):

```bash
ssh elmarhepp 'cd /var/www/benzin-preise && docker compose logs -f benzin-preise-history'
```

## Backup

Die Preishistorie lässt sich nicht aus der Quelle nachholen, deshalb ist die Datensicherung wichtig.

- Die Datenbank `benzin` ist Teil des nächtlichen `pg_dumpall` von `pg-shared` (`/usr/local/sbin/pg-shared-backup`, Cron um 03:30). Eine eigene Sicherung der App gibt es nicht.
- Eine Prüfung des Backups läuft um 08:15 über `pg-shared-check-backup`. Meldet sie einen Fehler, siehe Plattform-Doku.

Die Datenbank wird **nicht** über ein Compose-Volume dieser App gesichert, weil es kein `db`-Volume mehr gibt.

## Neuaufsetzung

Nur nötig, wenn der Server neu aufgesetzt wird. Die Schritte stehen in der Plattform-Doku (`app-uebernehmen` für bestehende Apps, `neue-app` für neue). Für den Webserver:

- nginx-Vhosts für `benzin.elmarhepp.de` (Port 3001) und `benzin-api.elmarhepp.de` (Port 3002), Zertifikat per certbot für beide Domains.
- Die Datenbank `benzin` und die Rolle `benzin` legt `pg-shared` an, nicht diese App.

## Bekannte Stolpersteine

- Der Drift-Schutz blockiert den Deploy, sobald im Checkout Dateien liegen, die nicht in Git sind (außer `.env`). Neue Backup-Dateien dort erst löschen oder in `EXCLUDE` eintragen.
- Ohne `DATABASE_URL` laeuft die App, aber Verlaufs-Chart und Sparkline fehlen (`/health` zeigt dann `database: "disabled"`).
- Historische Preisdaten sind upstream nicht rückwirkend verfügbar. Die Historie beginnt mit dem ersten Lauf des Sammel-Jobs.
- `price_snapshots` wird nach `HISTORY_SNAPSHOT_RETENTION_DAYS` (Default 90) geleert. `price_changes` und `price_daily` bleiben dauerhaft.
- Ob die App korrekt sammelt, zeigt `curl https://benzin-api.elmarhepp.de/api/history/coverage`.
