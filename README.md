# Benzinpreise App

Monorepo mit Frontend (React + Vite) und Backend (Fastify API-Proxy zur Tankstellen-API).

## Features

- Suche per Stadtname oder aktuellem Standort
- Ergebnisliste und Kartenansicht mit Marker-Clustering
- Auswahl und Hervorhebung der aktiven Tankstelle auf der Karte
- Automatisches Nachladen bei Kartenbewegung und Zoom (inklusive Debounce)
- Mobile-optimierte Bedienung mit kompaktem Header und Toggle fuer Suche/Filter
- Handy: Tipp auf eine Listenkachel klappt sie auf und zeigt den Verlauf direkt
  darunter - kein Sprung in die Kartensicht, die Liste bleibt vergleichbar
- Kraftstofffilter fuer `Super E5`, `Super E10`, `Diesel`
- Kleines Node/Fastify-Backend als API-Key-Proxy mit Validierung, Rate-Limit und In-Memory-Cache
- **Preis-Historie**: eigener Sammel-Job alle 30 Minuten, Verlaufs-Chart pro Tankstelle
  fuer `24 h`, `2 T`, `7 T`, `30 T`, `3 M`, `12 M`, `2 J`, `5 J`, Sparkline und
  Tagesveraenderung direkt in der Ergebnisliste

## Preis-Historie

Die Tankerkoenig-API liefert nur Momentaufnahmen. Damit Preisentwicklungen sichtbar
werden, sammelt diese App die Preise selbst:

| Baustein | Aufgabe |
|---|---|
| `history-job` | eigenes Compose-Service, holt alle 30 Minuten die Preise der beobachteten Tankstellen |
| `price_snapshots` | Rohdaten jeder Messung (90 Tage, danach geloescht) |
| `price_changes` | nur echte Preis-Aenderungen - Quelle fuer 24 h bis 3 M |
| `price_daily` | Tagesaggregat min/max/avg/first/last - Quelle fuer 12 M bis 5 J |

**Welche Tankstellen werden beobachtet?** Nachfragegetrieben, ohne Login: jede Suche
traegt ihre Treffer in `tracked_stations` ein und notiert die Suchregion. Der Job
nimmt die `HISTORY_MAX_STATIONS` (Default 20) mit dem hoechsten Score aus
Suchhaeufigkeit und Aktualitaet. Tanken, deren Region laenger als
`HISTORY_REGION_TTL_DAYS` nicht gesucht wurde, fallen aus der Beobachtung - die
bereits gesammelten Daten bleiben erhalten. Feste Tanken lassen sich per
`HISTORY_PINNED` dauerhaft eintragen.

**Beim ersten Start** ohne jede Suche fuellt der Job die Tankstellen der
Heimatregion (`HISTORY_HOME_LAT`/`LNG`/`RADIUS_KM`), damit die Historie nicht leer
bleibt.

**Wichtig:** Die API erlaubt 1 Request/Minute und maximal 10 IDs pro Preisabruf.
Der Job haelt das ein (`HISTORY_MIN_REQUEST_GAP_MS`), laeuft nie doppelt
(Advisory-Lock in Postgres) und wiederholt Fehler nicht im selben Zeitfenster.

Eigene Messwerte sind **beobachtete** Min/Max/Ø, nicht das amtliche Tagesextrem -
die App schreibt das auch im Chart hin.


## Lokaler Start ohne Docker

Empfohlen fuer die normale Entwicklung mit Vite und Node direkt auf dem Host.

1. Abhaengigkeiten installieren:

```bash
npm install
```

2. Env-Dateien vorbereiten:

```bash
make env
```

oder alternativ manuell:

- `cp backend/.env.example backend/.env`
- `cp frontend/.env.example frontend/.env`

3. Lokale Datenbank fuer die Preis-Historie starten (braucht Docker):

```bash
make db-dev
```

Ohne Datenbank laeuft die App weiter, nur die Verlaufs-Funktion ist deaktiviert.
Die passende `DATABASE_URL` steht bereits in `backend/.env.example`.

4. Entwicklung starten:

```bash
make start
```

oder alternativ:

```bash
npm run dev
```

`make start` startet die lokale Postgres mit, sofern Docker laeuft.

5. Lokal testen:

- Frontend: `http://localhost:5173`
- Backend: `http://localhost:3000`
- Healthcheck: `http://localhost:3000/health` (`database` zeigt `postgres` oder `disabled`)
- Historie-Status: `http://localhost:3000/api/history/coverage`

Stoppen:

```bash
make stop
```

> Der lokale Dev-Start ohne Docker wird im aktiven Terminal mit `Ctrl+C` beendet.

## Lokaler Start mit Docker

Optional, wenn du die Container lokal pruefen willst. Fuer normale Entwicklung ist `make start` meist angenehmer.

1. Docker-Env-Dateien vorbereiten:

```bash
make env-docker
```

2. Fuer einen sinnvollen lokalen Docker-Test diese Werte setzen:

`backend/.env.production`

```env
NODE_ENV=production
PORT=3000
LOG_LEVEL=info
TANK_API_KEY=<dein-echter-key>
TANK_API_BASE_URL=https://creativecommons.tankerkoenig.de/json
REQUEST_TIMEOUT_MS=6000
UPSTREAM_RETRY_COUNT=2
UPSTREAM_RETRY_BASE_DELAY_MS=250
CACHE_TTL_SECONDS=600
RATE_LIMIT_WINDOW_SECONDS=60
RATE_LIMIT_MAX_REQUESTS=90
FRONTEND_ORIGIN=http://localhost:3001
```

`frontend/.env.production`

```env
VITE_API_BASE_URL=http://localhost:3002
VITE_DEFAULT_RADIUS_KM=5
VITE_DEFAULT_FUEL_TYPE=e10
VITE_ENABLE_GEOLOCATION=true
```

3. Container starten:

```bash
make docker-start
```

Direkt ohne `make`:

```bash
docker compose up --build
```

Es starten vier Container: `db` (Postgres 16), `api`, `history-job` und `web`.

- Die Datenbank liegt im Volume `dbdata`. Schema-Migrationen laufen automatisch
  beim Start von `api` und `history-job`.
- `history-job` sammelt ab dem ersten Start alle 30 Minuten Preise. Logs:
  `docker compose logs -f history-job`.
- **Backup ist Pflicht**: die Preishistorie ist der einzige Teil der App, der sich
  nicht wiederherstellen laesst. Taeglich sichern:

```bash
docker compose exec -T db pg_dump -U "${POSTGRES_USER:-app}" "${POSTGRES_DB:-benzin}" \
  | gzip > "backup-benzin-$(date +%F).sql.gz"
```

Datenbank-Ports werden bewusst **nicht** nach aussen veroeffentlicht - nur `api`
und `web` sind ueber `127.0.0.1` erreichbar.

4. Lokal testen:

- Frontend: `http://localhost:3001`
- Healthcheck: `http://localhost:3002/health`
- API-Test:

```bash
curl "http://localhost:3002/api/stations?lat=49.0489&lng=8.2596&radius=5&fuel=e10&sort=price"
```

Stoppen:

```bash
make docker-stop
```

Logs ansehen:

```bash
make docker-logs
```

## Hilfreiche Make-Kommandos

- `make start` - lokaler Start ohne Docker
- `make db-dev` - lokale Postgres fuer die Preis-Historie starten
- `make db-dev-stop` - lokale Postgres stoppen
- `make job` - Preis-Sammel-Job einmalig ausfuehren (ohne auf den 30-Minuten-Takt zu warten)
- `make demo-data` - 3 Tage Demo-Historie einfuegen, damit Chart und Sparkline lokal sofort sichtbar sind
- `make demo-data-clean` - lokale Historie wieder leeren
- `make stop` - Hinweis zum Stoppen des lokalen Dev-Starts
- `make docker-start` - Start per `docker compose`
- `make docker-stop` - Container stoppen
- `make docker-logs` - Logs live anzeigen
- `make build` - Projekt bauen
- `make health` - lokalen Backend-Healthcheck pruefen

## Konfiguration

Wichtige Defaults im Frontend:

- `VITE_DEFAULT_RADIUS_KM=5`
- `VITE_DEFAULT_FUEL_TYPE=e10`
- `VITE_ENABLE_GEOLOCATION=true`

Preis-Historie im Backend (`backend/.env`):

- `DATABASE_URL` - ohne diese Variable ist die Historie deaktiviert, die Live-Suche laeuft weiter
- `HISTORY_CRON=*/30 * * * *` - Takt des Sammel-Jobs
- `HISTORY_MAX_STATIONS=20` - wie viele Tankstellen gleichzeitig beobachtet werden
- `HISTORY_PINNED=` - feste Tankstellen-IDs, die immer beobachtet werden
- `HISTORY_REGION_TTL_DAYS=30` - Region ohne Suche faellt aus der Beobachtung
- `HISTORY_SNAPSHOT_RETENTION_DAYS=90` - Aufbewahrung der Rohdaten
- `HISTORY_HOME_LAT` / `HISTORY_HOME_LNG` / `HISTORY_HOME_RADIUS_KM` - Seed beim ersten Start


## Wichtige Endpunkte

- `GET /health`
- `GET /api/stations?lat=...&lng=...&radius=5&fuel=e5&sort=price`
- `GET /api/stations/:stationId/history?range=24h|2d|7d|30d|3m|12m|2y|5y&fuel=e10`
- `GET /api/history/sparklines?ids=<uuid,uuid>&fuel=e10&days=7`
- `GET /api/history/coverage[?stationId=<uuid>]`

Beispiel:

```bash
curl "http://localhost:3000/api/stations/51df69e3-03e1-0f50-e100-80009459e038/history?range=7d&fuel=e10"
```


## Deployment mit Hetzner Cloud (aktueller Stand)

Das produktive Setup wurde auf **Host-`nginx` + Docker Compose** vereinfacht:

- Projektpfad auf dem Server: `/var/www/benzin-preise`
- `web` Container liefert das statische Frontend auf `127.0.0.1:3001`
- `api` Container liefert das Backend auf `127.0.0.1:3002`
- der Host-`nginx` routet diese beiden internen Ports auf die Domains
  - `benzin.elmarhepp.de`
  - `benzin-api.elmarhepp.de`

### Backend-Variablen (`backend/.env.production`)

Fuer den ersten HTTP-Go-Live:

- `NODE_ENV=production`
- `PORT=3000`
- `TANK_API_KEY=<api_key>`
- `TANK_API_BASE_URL=https://creativecommons.tankerkoenig.de/json`
- `FRONTEND_ORIGIN=http://benzin.elmarhepp.de`
- `REQUEST_TIMEOUT_MS=6000`
- `UPSTREAM_RETRY_COUNT=2`
- `UPSTREAM_RETRY_BASE_DELAY_MS=250`
- `CACHE_TTL_SECONDS=600`
- `RATE_LIMIT_WINDOW_SECONDS=60`
- `RATE_LIMIT_MAX_REQUESTS=90`

Nach spaeterer TLS-Aktivierung auf `https://...` umstellen.

### Frontend-Variablen (`frontend/.env.production`)

Fuer den ersten HTTP-Go-Live:

- `VITE_API_BASE_URL=http://benzin-api.elmarhepp.de`
- `VITE_DEFAULT_RADIUS_KM=5`
- `VITE_DEFAULT_FUEL_TYPE=e10`
- `VITE_ENABLE_GEOLOCATION=true`

### Deploy-Befehle auf dem Server

```bash
ssh elmarhepp
cd /var/www/benzin-preise
git pull --ff-only
docker compose up -d --build
```

### Interne Smoke-Tests auf dem Server

```bash
curl http://127.0.0.1:3002/health
curl -I http://127.0.0.1:3001
```

### Oeffentliche Tests nach DNS-Propagation

- `http://benzin-api.elmarhepp.de/health`
- `http://benzin.elmarhepp.de`
- danach optional HTTPS aktivieren
