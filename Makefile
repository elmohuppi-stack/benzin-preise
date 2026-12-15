SHELL := /bin/zsh

.PHONY: help setup env install env-docker start stop start-backend start-frontend job db-dev db-dev-stop demo-data demo-data-clean docker-start docker-stop docker-logs build health clean

help:
	@echo "Verfuegbare Ziele:"
	@echo "  make setup          - Installiert Abhaengigkeiten und legt lokale .env Dateien an"
	@echo "  make env            - Legt fehlende lokale .env Dateien aus .env.example an"
	@echo "  make env-docker     - Legt fehlende Docker-/Production-.env Dateien an"
	@echo "  make install        - Installiert npm Abhaengigkeiten"
	@echo "  make db-dev         - Startet eine lokale Postgres fuer die Preis-Historie"
	@echo "  make db-dev-stop    - Stoppt die lokale Postgres"
	@echo "  make start          - Startet Frontend und Backend lokal ohne Docker"
	@echo "  make job            - Einmaliger Lauf des Preis-Sammel-Jobs (lokal)"
	@echo "  make demo-data      - Fuellt 3 Tage Demo-Historie fuer lokale UI-Tests"
	@echo "  make demo-data-clean- Leert die lokale Historie wieder"
	@echo "  make stop           - Hinweis zum Stoppen des lokalen Dev-Starts"
	@echo "  make start-backend  - Startet nur das Backend lokal"
	@echo "  make start-frontend - Startet nur das Frontend lokal"
	@echo "  make docker-start   - Startet die App per docker compose"
	@echo "  make docker-stop    - Stoppt die Docker-Container"
	@echo "  make docker-logs    - Zeigt die Docker-Logs an"
	@echo "  make build          - Build fuer Frontend und Backend"
	@echo "  make health         - Prueft Backend Health Endpoint"
	@echo "  make clean          - Entfernt Build-Artefakte"

setup: install env
	@echo "Lokales Setup abgeschlossen."

install:
	npm install

env:
	@if [ ! -f backend/.env ]; then cp backend/.env.example backend/.env; echo "backend/.env erstellt"; else echo "backend/.env existiert bereits"; fi
	@if [ ! -f frontend/.env ]; then cp frontend/.env.example frontend/.env; echo "frontend/.env erstellt"; else echo "frontend/.env existiert bereits"; fi

env-docker:
	@if [ ! -f .env ]; then cp .env.example .env; echo ".env erstellt"; else echo ".env existiert bereits"; fi

start:
	@docker info >/dev/null 2>&1 && $(MAKE) --no-print-directory db-dev || echo "Docker nicht aktiv - Preis-Historie bleibt deaktiviert"
	npm run dev

stop:
	@echo "Lokalen Dev-Start mit Ctrl+C im Terminal beenden."

# Lokale Postgres fuer die Preis-Historie (nur Entwicklung, nur localhost).
db-dev:
	@docker start benzin-preise-db 2>/dev/null || docker run -d --name benzin-preise-db \
		-e POSTGRES_USER=app -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=benzin \
		-p 127.0.0.1:5432:5432 postgres:16-alpine
	@echo "Postgres auf 127.0.0.1:5432 (app/dev, Datenbank benzin)"

db-dev-stop:
	@docker stop benzin-preise-db 2>/dev/null && echo "Postgres gestoppt" || echo "keine lokale Postgres aktiv"

start-backend:
	npm run dev:backend

start-frontend:
	npm run dev:frontend

# Einmaliger Lauf des Preis-Sammel-Jobs (lokal, ohne Cron an zu lassen).
job:
	HISTORY_RUN_ONCE=true npm run job -w backend

# Demo-Historie fuer lokale Tests (3 Tage erfundene Messungen, in production gesperrt).
demo-data:
	npm run demo:history -w backend

demo-data-clean:
	npm run demo:reset -w backend

docker-start: env-docker
	docker compose -f docker-compose.dev.yml up --build

docker-stop:
	docker compose -f docker-compose.dev.yml down

docker-logs:
	docker compose -f docker-compose.dev.yml logs -f

build:
	npm run build

health:
	curl -s http://localhost:3000/health

clean:
	rm -rf frontend/dist backend/dist
	@echo "Build-Artefakte entfernt."
