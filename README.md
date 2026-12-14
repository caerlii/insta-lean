# insta-lean

Insta block for ads reels etc

Ein Userscript, das Instagram im Browser aufräumt. Läuft auf instagram.com, nicht in der Instagram-App.

## Was es macht

- Öffnet automatisch den **Following-Feed** (nur Accounts, denen du folgst)
- Blendet **Werbung** und **Vorgeschlagen-für-dich**-Beiträge aus
- Blendet den **Reels-Tab** und **Explore** aus (Reels von Accounts, denen du folgst, bleiben im Feed)
- **Feed-Ende:** nach 40 Beiträgen oder bei Beiträgen, die älter als 3 Tage sind, steht "Du bist durch"
- Blendet im Nachrichten-Tab die **Notizen** aus (der restliche Nachrichtenbereich bleibt unangetastet)
- Entfernt Instagrams eigene "In der App öffnen"-Hinweise

## Installation

### iPhone / iPad (Safari)

1. App **Userscripts** (quoid) aus dem App Store installieren.
2. Einstellungen > Apps > Safari > Erweiterungen > **Userscripts** aktivieren und für instagram.com auf "Erlauben" stellen.
3. In der Userscripts-App einen Ordner für Skripte wählen.
4. [`insta-lean.user.js`](https://raw.githubusercontent.com/caerlii/insta-lean/main/insta-lean.user.js) dort ablegen.
5. instagram.com in **Safari** öffnen.

Tipp: Über "Teilen > Zum Home-Bildschirm" bekommst du ein Icon. **"Als Web-App öffnen" ausschalten**, sonst läuft die Erweiterung nicht.

### Android (Firefox)

1. **Firefox für Android** installieren.
2. Die Erweiterung **Violentmonkey** (oder Tampermonkey) hinzufügen.
3. [Diesen Link](https://raw.githubusercontent.com/caerlii/insta-lean/main/insta-lean.user.js) in Firefox öffnen. Violentmonkey bietet dann die Installation an.
4. instagram.com in Firefox öffnen.

Auf Android ist das Script nicht getestet.

## Einstellungen

Oben in der Datei im Block `CONFIG` lassen sich Funktionen mit `true`/`false` an- und ausschalten, zum Beispiel:

| Einstellung | Bedeutung |
| --- | --- |
| `followingOnly` | Startseite immer als Following-Feed |
| `hideSponsored` / `hideSuggested` | Werbung / Vorschläge ausblenden |
| `hideReels` / `hideExplore` | Reels-Tab / Explore ausblenden |
| `hideNotes` | Notizen im Nachrichten-Tab ausblenden |
| `feedLimit` | Feed-Ende nach so vielen Beiträgen (0 = aus) |
| `feedMaxAgeDays` | Feed-Ende bei Beiträgen älter als so viele Tage (0 = aus) |
| `debug` | kleines Banner oben mit Zählern (Werbung, Vorschläge, Reihenfolge) |

## Schutzmechanismen

- **Notbremse:** Werden mehr als 80 % der ersten 20 Beiträge ausgeblendet, stellt das Script alles wieder her.
- **Redirect-Schutz:** Weiterleitungen höchstens einmal pro Minute.
- Läuft gedrosselt und nur im sichtbaren Tab, um Akku zu sparen.

## Bekannte Grenzen

- Instagram ändert sein Markup. Wenn etwas durchrutscht, `debug: true` setzen und nachsehen, wie das Label heißt.
- Erkennung läuft über Texte auf Deutsch und Englisch. Andere Sprachen müssen in `SPONSORED`/`SUGGESTED` ergänzt werden.
- Safaris eigener "App öffnen"-Banner lässt sich nicht zuverlässig entfernen.
- Nur für den eigenen Gebrauch. Das Script verändert nur die Darstellung im Browser und löst keine Aktionen aus.
