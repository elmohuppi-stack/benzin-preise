# 🚀 Deployment – benzin-preise

> **Standard-konform nach [deployment-standard.md](./deployment-standard.md)**

## Übersicht

| Aspekt | Wert |
|--------|------|
| App-Slug | `benzin-preise` |
| Frontend-Domain | `benzin.elmarhepp.de` |
| API-Domain | `benzin-api.elmarhepp.de` |
| Web-Port | `3001` |
| API-Port | `3002` |
| Container | `web`, `api`, `history-job`, `db` |
| Netzwerk | eigenes Compose-Netz (bewusst **kein** `apps-net`) |
| Server-Pfad | `/var/www/benzin-preise` |

## Voraussetzungen

- Hetzner-Server mit installiertem [Deployment-Standard](deployment-standard.md)
- `deploy-app.sh` installiert (`/usr/local/bin/deploy-app.sh`)
- Docker + Compose-Plugin


## Deployment (Erstinstallation)

### 1. Repository auf den Server klonen

```bash
cd /var/www
git clone <repo-url> benzin-preise
cd /var/www/benzin-preise
```

### 2. `.env` anlegen

```bash
cp .env.example .env
nano .env
```

Inhalt:

```env
# === Deployment (Pflicht) ===
APP_SLUG=benzin-preise
WEB_PORT=3001
API_PORT=3002

# === Datenbank (Preis-Historie) ===
# Passwort erzeugen: openssl rand -base64 32
POSTGRES_USER=app
POSTGRES_DB=benzin
POSTGRES_PASSWORD=<generiertes-passwort>
DATABASE_URL=postgresql://app:<generiertes-passwort>@db:5432/benzin

# === Tankerkoenig API ===
TANK_API_KEY=<dein-echter-api-key>
```

`DATABASE_URL` muss zu `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB` passen -
der Host ist der Servicename `db` im Compose-Netz.

### 3. Deployen

```bash
deploy-app.sh benzin-preise
```

Beim ersten Start passiert automatisch:

- `db` legt das Volume `dbdata` an
- `api` und `history-job` spielen die Migrationen ein (`backend/db/migrations/`)
- `history-job` fuellt die Tankstellen der Heimatregion und misst sofort einmal

### 4. Pruefen

```bash
docker compose ps
docker compose logs -f history-job        # ein Lauf alle 30 Minuten
curl -s localhost:3002/health             # database: postgres
curl -s localhost:3002/api/history/coverage
```

### 5. Nginx-Konfiguration


```bash
sudo nano /etc/nginx/sites-available/benzin-preise.conf
```

Inhalt (nach Standard aus deployment-standard.md Abschnitt 5.1):

```nginx
# === FRONTEND ===
server {
    server_name benzin.elmarhepp.de;

    listen 443 ssl;
    ssl_certificate /etc/letsencrypt/live/benzin.elmarhepp.de/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/benzin.elmarhepp.de/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

# === API ===
server {
    server_name benzin-api.elmarhepp.de;

    listen 443 ssl;
    ssl_certificate /etc/letsencrypt/live/benzin.elmarhepp.de/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/benzin.elmarhepp.de/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    location / {
        proxy_pass http://127.0.0.1:3002;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

# === HTTP → HTTPS ===
server {
    listen 80;
    server_name benzin.elmarhepp.de benzin-api.elmarhepp.de;
    return 301 https://$host$request_uri;
}
```

Aktivieren:

```bash
sudo ln -s /etc/nginx/sites-available/benzin-preise.conf /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

### 6. SSL-Zertifikat

```bash
sudo certbot --nginx -d benzin.elmarhepp.de -d benzin-api.elmarhepp.de
```

### 7. Verifikation

```bash
deploy-app.sh benzin-preise status
curl -I https://benzin.elmarhepp.de/
curl https://benzin-api.elmarhepp.de/health
```

## Updates deployen

```bash
deploy-app.sh benzin-preise
```

## Logs ansehen

```bash
deploy-app.sh benzin-preise logs
docker compose logs -f history-job
```

## Backup (Pflicht)

Die Preishistorie ist der einzige Teil der App, der sich nicht wiederherstellen
laesst - Tankerkoenig liefert die Vergangenheit nicht nach. Taeglich sichern:

```bash
# /usr/local/bin/backup-benzin.sh
cd /var/www/benzin-preise
docker compose exec -T db pg_dump -U "${POSTGRES_USER:-app}" "${POSTGRES_DB:-benzin}" \
  | gzip > /var/backups/benzin/benzin-$(date +%F).sql.gz
find /var/backups/benzin -name 'benzin-*.sql.gz' -mtime +30 -delete
```

Per Host-Cron taeglich um 03:30 aufrufen.

## Rollback

```bash
deploy-app.sh benzin-preise rollback
```

Achtung: ein Rollback auf einen Stand **vor** der Historie laesst das
`history-job`-Service verschwinden - die Daten im Volume `dbdata` bleiben aber
erhalten und werden von einem spaeteren Deploy weiter genutzt.

## Bekannte Stolpersteine

- Bei Domainwechsel `FRONTEND_ORIGIN` im Backend aktualisieren und neu deployen
- Historische Preisdaten sind upstream nicht retroaktiv verfuegbar - die Historie
  beginnt mit dem ersten Job-Lauf
- Ohne `DATABASE_URL` laeuft die App, aber Verlaufs-Chart und Sparkline fehlen
  (`/health` zeigt dann `database: "disabled"`)
- `price_snapshots` wird nach `HISTORY_SNAPSHOT_RETENTION_DAYS` (Default 90)
  geleert; `price_changes` und `price_daily` bleiben dauerhaft
- Ob die App korrekt sammelt, zeigt `curl localhost:3002/api/history/coverage`

