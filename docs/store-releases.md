# Stabile Releases in den Microsoft Store und zu Google Play

Wird auf GitHub ein **stabiles** Release veröffentlicht (`7.3.0` oder
`v7.3.0`), starten zwei Workflows von selbst:

| Workflow | Store | Umgebung | Was er nimmt |
|---|---|---|---|
| `google-play.yml` | Google Play, Produktion | `google-play` | die fertig signierte `Girovo-<version>-play.aab` aus dem Release |
| `store-release.yml` | Microsoft Store | `microsoft-store` | baut das MSIX neu (`npm run store:dist`), mit der signierten `girovo-mcp.exe` aus der `Setup.exe` des Releases |

Beide warten vor dem Store auf eine Freigabe in GitHub. Entwürfe,
Vorabversionen, Nightlies, Girovo Next und Entwicklungsversionen kommen nicht
durch: Ein Release muss auf GitHub veröffentlicht und keine Vorabversion sein,
sein Tag eine reine Versionsnummer, sein Commit auf `main` liegen und seine
`package.json` dieselbe Version nennen (`scripts/stores/release.mjs`).

Es gibt kein dauerhaftes Passwort und keinen JSON-Schlüssel. GitHub meldet sich
mit einem Token an, das nur Minuten gilt (OIDC). Der Android-Upload-Schlüssel
bleibt auf dem PC des Besitzers.

## Ein Release, Schritt für Schritt

1. Version in `package.json` erhöhen und `android/store/whats-new-<version>.txt`
   anlegen: je ein Block `<de-DE>` und `<en-US>`, jeder höchstens 500 Zeichen.
   Beides muss im Commit des Releases auf `main` stehen.
2. Windows: *Build development artifacts* auf `main` mit `release` starten und
   die Umgebung `signing` freigeben. Die `Setup.exe` **dieses Laufs** gehört ins
   Release. Eine auf einem PC gebaute, nicht über Azure signierte lehnt der
   Microsoft-Workflow ab.
3. Android: `npm run android:release` auf dem PC mit dem Upload-Schlüssel.
4. Auf GitHub einen **Entwurf** anlegen, **alle** Dateien hochladen, warten, bis
   sie fertig sind, und erst dann veröffentlichen. Die Workflows starten in dem
   Moment und suchen die Dateien sofort.
5. Beide Workflows prüfen das Release. Danach wartet jeder auf seine Freigabe
   (*Review deployments* im Lauf). Eine Person genügt. Ohne Freigabe verfällt
   der Lauf nach 30 Tagen.
6. Nach der Freigabe wird noch einmal alles geprüft, hochgeladen und eingereicht.
   Google und Microsoft prüfen danach selbst. Das kann Tage dauern.
7. Wie weit es ist, zeigt ein Lauf mit `status`.

Das Paket danach **nicht** auch noch von Hand hochladen. Ist es schon da,
meldet der Workflow das und lädt nichts doppelt hoch.

### Neuigkeiten im Microsoft Store

Der Microsoft-Workflow ändert nur das Paket. Texte, Bilder, Preise und Märkte
bleiben wie bei der letzten Übermittlung, also auch der alte Text unter „Neues
in dieser Version“. Am besten steht dort etwas, das immer stimmt, etwa ein Link
auf die Release-Seite. Bei Google Play kommen die Neuigkeiten aus
`whats-new-<version>.txt`.

## Von Hand starten

Actions → *Google Play* oder *Microsoft Store* → *Run workflow*. Unter *Use
workflow from* den **Tag** des Releases wählen, das Feld `tag` leer lassen.

| `mode` | Was passiert | Ändert etwas im Store |
|---|---|---|
| `check` (Vorgabe) | prüft alles wie vor einer Veröffentlichung, meldet sich an, liest den Stand und sagt, was eine Veröffentlichung täte | nein |
| `status` | zeigt, wie weit die Einreichung ist, mit den Fehlern aus der Zertifizierung | nein |
| `publish` | dasselbe wie ein veröffentlichtes Release, für einen neuen Versuch | **ja** |

Auch `check` und `status` brauchen die Freigabe, weil sie sich am Store anmelden.

**Von `main` aus** geht nur `check`, mit dem Tag im Feld `tag`. Das prüft die
Dateien des Releases und meldet sich nirgends an: Die Umgebungen lassen nur Tags zu.

Ein Tag bringt seine eigene Fassung der Workflows mit. Tags von vor diesen
Workflows stehen deshalb nicht zur Wahl.

Dass `check` und `status` nichts ändern, steht im Code und nicht nur hier:

- `google-play.mjs` lässt dort nur `GET`-Anfragen durch. Es öffnet auch keinen
  „Edit“, denn das wäre schon ein Schreibzugriff.
- `microsoft-store.mjs` startet dort nur lesende Befehle. `msstore publish` ist
  auch mit `--noCommit` keine Probe: Es löscht einen offenen Entwurf und legt
  einen neuen an.

## Was geprüft wird

**Google Play**, vor dem Hochladen:

- genau eine Datei `Girovo-<version>-play.aab`, ganz hochgeladen, mit der
  SHA-256, die GitHub nennt
- jede Datei darin signiert, nur mit dem Upload-Zertifikat (SHA-256
  `7E:4B:7B:7E:…:E6:CE:4C`, ganz in `scripts/stores/aab.mjs`)
- App-ID `de.elnino0916.android.girovo`, passende Version und Versionscode, kein Debug-Build
- der Versionscode ist bei Google noch unbenutzt und höher als der in der Produktion
- in der Produktion ist kein Entwurf, kein schrittweiser Rollout und keine
  laufende Prüfung

Alles geschieht in einem „Edit“. Scheitert etwas vor dem Absenden, wird nur
dieser eigene Edit verworfen, und bei Google hat sich nichts geändert.

**Microsoft Store**, vor dem Hochladen:

- `Setup.exe` und die `girovo-mcp.exe` darin tragen die Signatur des
  Azure-Profils von MT-Media. Verglichen werden Herausgeber und die dauerhafte
  Identität des Profils, nie ein Fingerabdruck (`docs/mt-media-code-signing.md`)
- das MSIX hat die Identität aus dem Partner Center, die Version
  `<version>.0`, ist x64 und unsigniert. Der Store signiert es selbst
- die Version ist höher als die im Store
- es ist **keine Übermittlung offen**, auch unmittelbar vor dem Hochladen nicht.
  Sonst bricht der Lauf ab. Er löscht nie eine Übermittlung
- Preis, Kategorie und Store-Einträge sind vorhanden. Fehlt etwas davon, würde
  Microsofts Werkzeug selbst etwas eintragen

Nach dem Hochladen vergleicht der Lauf Texte, Bilder, Preis, Märkte und
Kategorie mit der vorigen Übermittlung und warnt bei einem Unterschied. Dann
verfolgt er die Zertifizierung 45 Minuten lang. Ist sie dann nicht fertig, ist
das kein Fehler.

## Einrichtung

Nichts davon ist geheim im Sinn eines Passworts. Trotzdem stehen die Werte als
Repository-Secrets bereit:

| Secret | Wofür |
|---|---|
| `GOOGLE_PROJECT_ID`, `GOOGLE_SERVICE_ACCOUNT`, `GOOGLE_WORKLOAD_IDENTITY_PROVIDER` | Anmeldung bei Google |
| `MSSTORE_TENANT_ID`, `MSSTORE_CLIENT_ID`, `MSSTORE_SELLER_ID`, `MSSTORE_PRODUCT_ID` | Anmeldung im Partner Center |
| `GIROVO_OFFICIAL_JSON` | schon vorhanden, macht das MSIX zum offiziellen Girovo (`docs/source-builds.md`) |

**GitHub**

- Umgebungen `google-play` und `microsoft-store`: Freigabe nötig, nur Tags `*.*.*`.
  Das Muster lässt auch Nightly-Tags durch. Die Workflows prüfen deshalb selbst
  noch einmal auf eine reine Versionsnummer.
- **Administratoren können die Freigabe überspringen**, solange *Allow
  administrators to bypass configured protection rules* an ist. Die Prüfungen im
  Workflow gelten trotzdem. Empfohlen: ausschalten.
- Empfohlen: eine Tag-Regel (*Settings → Rules → Rulesets*), damit nur der
  Besitzer Versions-Tags anlegen, verschieben oder löschen kann. Wer einen Tag
  setzt, bestimmt, welche Fassung der Workflows läuft.
- `nightly` und `girovo-next` brauchen dieselben Workflow-Dateien wie `main`.
  Weichen sie ab, lehnt GitHub das Veröffentlichen einer Nightly ab (siehe
  Kommentar in `nightly.yml`).

**Google Play**

- Der Workload-Identity-Provider muss aktiv sein. Seine Bedingung: Repository
  `1311219100`, Besitzer `84574414`, Umgebung `google-play`, Ref ein stabiler Versions-Tag.
- Das Dienstkonto braucht `roles/iam.workloadIdentityUser` für diese Identität,
  und im Projekt muss die *Google Play Android Developer API* an sein.
- Play Console → *Nutzer und Berechtigungen* → das Dienstkonto einladen, nur für
  Girovo: App-Informationen ansehen, *Releases in der Produktion*.

**Microsoft Store**

- Die erste Übermittlung muss von Hand gemacht und veröffentlicht sein
  (`docs/microsoft-store.md`).
- Die Entra-App `girovo-store-publish` braucht einen föderierten Zugang: Aussteller
  `https://token.actions.githubusercontent.com`, Zielgruppe
  `api://AzureADTokenExchange`, Betreff
  `repo:elNino0916@84574414/Girovo@1311219100:environment:microsoft-store`.
- Partner Center → *Kontoeinstellungen* → *Benutzerverwaltung* →
  *Microsoft Entra-Anwendungen* → die App hinzufügen, Rolle **Manager (Windows)**.
- `publisher` und `identityEku` in `src-tauri/signing/artifact-signing.json`
  müssen ausgefüllt sein. Sonst hält der Workflow vor dem Bauen an.

## Der erste Test

Erst lesen, dann veröffentlichen:

1. **Ohne Store, gleich nach dem Zusammenführen:** beide Workflows von `main` mit
   `check` und einem vorhandenen Tag starten. Google Play prüft damit die AAB.
   Der Microsoft-Workflow lehnt Releases bis 7.2 ab: Ihre `Setup.exe` trägt noch
   das alte Zertifikat. Das ist richtig so.
2. **Das nächste stabile Release** veröffentlichen, aber die beiden wartenden
   Läufe in *Review deployments* **ablehnen** (*Reject*).
3. Vom Tag dieses Releases beide Workflows mit `status` starten und freigeben.
   Jetzt zeigt sich zum ersten Mal, ob Anmeldung und Rechte stimmen.
4. Vom selben Tag mit `check` starten und die Zusammenfassung lesen: Stimmen
   Version, Stand im Store und „A publish now“?
5. Erst wenn beides passt: mit `publish` starten und freigeben.

Ab dem nächsten Release genügt die Freigabe.

## Wenn etwas schiefgeht

| Meldung | Was zu tun ist |
|---|---|
| `holds no file …` | Die Datei fehlte beim Veröffentlichen. Nachreichen, dann vom Tag mit `publish` neu starten. |
| `is not signed by MT-Media's Azure profile` | Die `Setup.exe` stammt nicht aus dem signierten Lauf. Siehe Schritt 2 oben. |
| `unauthorized_client`, `The given credential is rejected by the attribute condition` (Google) | Der Lauf passt nicht zur Bedingung des Providers, oder der Provider ist aus. |
| `HTTP 401` oder `403` (Google Play) | Dem Dienstkonto fehlt das Recht in der Play Console, oder die API ist aus. Neue Rechte brauchen manchmal einen Tag. |
| `Google Play already has a bundle with version code …` | Jemand hat es von Hand hochgeladen. In der Play Console weitermachen. |
| `changesNotSentForReview` im Fehlertext | Google verlangt, dass diese Änderung in der Play Console abgeschickt wird, etwa nach einer Ablehnung. |
| `Whether the release was sent is not known` | Google hat auf das Absenden nicht geantwortet. Erst mit `status` nachsehen, nicht blind wiederholen. |
| `Entra says: AADSTS…` | Der föderierte Zugang passt nicht: Betreff, Aussteller oder Zielgruppe vergleichen. |
| `Entra accepts GitHub's token, …` | Die Anmeldung klappt, aber die Rolle im Partner Center fehlt oder die Seller ID stimmt nicht. |
| `The Store has an open submission` | Im Partner Center fertigstellen oder löschen, dann neu starten. Der Workflow löscht sie nicht. |
| `A submission was left open` | Microsofts Werkzeug ist mittendrin gescheitert. Im Partner Center ansehen und von Hand löschen. |
| `CertificationFailed` | Der Grund und der Bericht stehen im Lauf. Beheben und mit einer höheren Version neu veröffentlichen. |

Eine Übermittlung, die der Workflow angelegt hat, nicht im Partner Center
bearbeiten: Microsoft lässt sie danach nicht mehr über die API ändern.

Einen Stand zurückholen kann kein Workflow. Ein Fehler in einer
veröffentlichten Version wird mit einer höheren behoben.

## Aufbau

Nur der letzte Job jedes Workflows darf sich anmelden (`id-token: write`, nur
dort). Er baut nichts und lädt keine npm-Pakete. Er nimmt das vorher geprüfte
Paket und vergleicht dessen SHA-256. Alle Actions sind an Commits gebunden,
Microsofts Werkzeug (`msstore` 0.4.5) an seine SHA-256. Je Store
veröffentlicht immer nur ein Lauf. Ein zweiter wartet, auch solange der erste
noch auf seine Freigabe wartet. `check` und `status` hält das nicht auf.

| Datei | Aufgabe |
|---|---|
| `scripts/stores/release.mjs` | Ist das ein stabiles Release? Dateien daraus holen |
| `scripts/stores/aab.mjs` | Signatur, App-ID, Version und Neuigkeiten der AAB |
| `scripts/stores/google-play.mjs` | Google Play |
| `scripts/stores/msix.mjs` | `girovo-mcp.exe` holen, MSIX prüfen |
| `scripts/stores/microsoft-store.mjs` | Microsoft Store |
| `scripts/stores/stores.test.mjs` | Tests mit nachgebauten Stores (`npm test`) |

Eine neue Fassung von `msstore`: `CLI` in `microsoft-store.mjs` ändern und vorher
im Quelltext nachsehen, was `publish` mit offenen Übermittlungen macht.
