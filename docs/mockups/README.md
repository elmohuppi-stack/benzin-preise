# Mockups

Klickbares HTML-Mockup zur Abstimmung der Oberfläche – kein Build, keine
Abhängigkeiten, direkt im Browser zu öffnen.

- `preis-historie.html` – der abgestimmte Entwurf (funktionsfähig, Mock-Daten)
- `vorschau-desktop.jpg` / `vorschau-handy.jpg` – Stand der echten Umsetzung

## `preis-historie.html`

Vorschlag für die Preis-Historie (Konzept: `price_changes` / `price_daily`).

**Öffnen:**

```bash
open docs/mockups/preis-historie.html
```

**Inhalt:**

- Kopfleiste mit Umschalter **Desktop** / **Handy (390 px)** – die Handy-Ansicht
  ist ein echter 390-px-Container mit Phone-Rahmen, damit die Breakpoints greifen.
- Ergebnisliste: Preis ist jetzt ein eigener Button (`Verlauf`) neben
  „Tankstelle auf der Karte wählen“. Rechts zusätzlich die Veränderung
  gegenüber gestern und eine 7-Tage-Sparkline.
- Detailkarte mit aktuellem Preis, Kraftstoff-Umschalter (E5/E10/Diesel),
  Zeitraum-Auswahl **24 h · 2 T · 7 T · 30 T · 3 M · 12 M · 2 J · 5 J**,
  Chart mit Min/Max-Band, Crosshair-Tooltip und Kennzahlen (Tief/Hoch/Ø/Punkte).
- Desktop: Detailkarte unter der Karte. Handy: der Tipp auf eine Kachel klappt
  genau diese Kachel auf und zeigt den Verlauf direkt darunter – die übrigen
  Kacheln und die Liste bleiben sichtbar, „← Einklappen“ schließt wieder.

**Was das Mockup bewusst zeigt:**

- 24 h bis 7 T als **Preistreppe** (echte Änderungen, keine Glättung),
  30 T in 6-h-Buckets, ab 3 M Tagesaggregat mit Min/Max-Band.
- Der Zeitraum **5 J** hat nur 2 Jahre Daten: der leere Bereich ist schraffiert
  und als „keine Messwerte“ markiert – genau das passiert, wenn der Job erst
  später startet. Der Hinweis unter dem Chart sagt es zusätzlich in Worten.
- Kennzahl heißt „Punkte“/„Proben“, nicht „Tage“: die Werte sind *beobachtete*
  Min/Max/Ø, nicht das amtliche Tagesextrem.

**Wichtig für die Umsetzung:** Die Mock-Daten sind synthetisch (deterministisch
per Seed pro Tankstelle/Kraftstoff), die Zahlen sind also nicht echt. Die
Chart-Darstellung ist handgeschriebenes SVG – bewusst ohne Chart-Bibliothek,
passend zum schlanken Setup. Wenn Tooltips/Zoom mehr können sollen, ist
`recharts` der nächste Schritt; das Markup bleibt dabei gleich.

**Abweichung in der App:** Der Entwurf ließ die Detailkarte auf dem Handy die
Liste ersetzen. Weil der Tipp auf eine Kachel dort in die Kartensicht sprang und
den Verlauf verdeckte, klappt in der App stattdessen die Kachel selbst auf
(`.card-detail` / `.detail-inline` in `frontend/src/styles.css`). Ab 1024 px
bleibt es beim Entwurf: Liste und Karte nebeneinander, Detailkarte unter der Karte.

**CSS-Hinweis:** Im Mockup sind die Breakpoints als `@container` umgesetzt
(nötig, damit der 390-px-Rahmen im Desktop-Browser umschaltet). In der echten
App bleiben es `@media`-Queries mit identischen Werten aus
`frontend/src/styles.css`.
