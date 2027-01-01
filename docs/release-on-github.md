# Ein stabiles Release, ganz auf GitHub

*Build development artifacts* mit `release` baut und signiert alles und legt
den **Entwurf** mit allen neun Dateien an. Auf keinem PC ist etwas zu tun.
Veröffentlicht wird nichts, das macht immer ein Mensch.

## Ein Release machen

1. Auf `main` müssen stehen: die Version in `package.json`, der Text des
   Releases in `docs/release-notes/<version>.md` und die Neuigkeiten für Google
   Play in `android/store/whats-new-<version>.txt`. Fehlt etwas davon oder gibt
   es die Version schon, bricht der Lauf gleich am Anfang ab.
2. Actions → *Build development artifacts* → *Run workflow* → `main`, nur
   `release` anhaken.
3. Zweimal freigeben (*Review deployments*): zuerst `signing` (Windows, Azure),
   danach `release-signing` (Android und Update).
4. Den Entwurf öffnen. Der Link steht in der Zusammenfassung des Laufs.
   Ansehen, dann **Publish release**.
5. *Google Play* und *Microsoft Store* starten von selbst und warten auf ihre
   Freigabe (`docs/store-releases.md`).

Der Entwurf gehört fest zu dem Commit, der gebaut wurde. Was danach auf `main`
kommt, ist nicht dabei und stört nicht.

Der Text in `docs/release-notes/<version>.md` ist mit dem Update unterschrieben
und steht so in der App unter „Was ist neu“. Wer ihn nur im Entwurf ändert,
ändert ihn in der App nicht.

Der Lauf ersetzt nie ein Release und keinen Entwurf. Gibt es für die Version
schon einen Entwurf, bricht der letzte Job ab: den alten selbst löschen, dann
*Re-run failed jobs*.

## Die Schlüssel

| Secret in der Umgebung `release-signing` | Was es ist |
|---|---|
| `GIROVO_ANDROID_KEYSTORE_BASE64`, `GIROVO_ANDROID_KEYSTORE_PASSWORD`, `GIROVO_ANDROID_KEY_ALIAS`, `GIROVO_ANDROID_KEY_PASSWORD` | der App-Schlüssel, für die APK und das Play-Bundle derselbe |
| `GIROVO_STABLE_SIGNING_KEY` | der stabile Update-Schlüssel |

Es sind dieselben Schlüssel wie bisher, nur als Kopie. Installierte Apps merken
keinen Unterschied. Mit dem App-Schlüssel muss man besonders vorsichtig sein:
Installierte APKs nehmen nur Updates mit ihm an, und er lässt sich nicht einfach
austauschen. Deshalb:

- Die Umgebung lässt nur `main` zu und wartet auf eine Freigabe.
- Nur der Job `sign-release` bekommt die Schlüssel. Er baut nichts, führt keine
  Installationsskripte aus Paketen aus und darf nicht ins Repository schreiben.
  Gebaut wird vorher, ohne Schlüssel. Den Entwurf legt danach ein Job an, der
  keinen Schlüssel hat.
- Vor dem Signieren werden App-ID, Version und Versionscode geprüft, danach das
  Zertifikat. Mit einem anderen Schlüssel signierte Dateien werden verworfen.

Empfohlen: Zwei-Faktor-Anmeldung für alle mit Schreibrechten, und in der
Umgebung *Allow administrators to bypass configured protection rules* ausschalten.

## Einmal einrichten

Das geht nur auf dem PC, auf dem die Schlüssel liegen, mit dem Konto, dem das
Repository gehört. Nötig sind die GitHub-Kommandozeile (`gh auth login`), ein
JDK und ein aktueller Stand von `main` mit `npm install`.

Erst nur prüfen, das ändert nichts:

```
node scripts/setup-release-keys.mjs --update-key "<Ordner>/girovo-update-stable.key" --check
```

Sind alle Zeilen in Ordnung, derselbe Befehl ohne `--check`. Er fragt nach dem
Passwort des Update-Schlüssels, legt die Umgebung `release-signing` an, prüft
ihren Schutz und trägt erst dann die fünf Secrets ein.

Das Skript erzeugt und ändert keinen Schlüssel. Es nimmt nur die beiden an, die
installierte Apps kennen, und bricht ab, wenn eines der Secrets schon da ist.
Andere Secrets fasst es nicht an. Die Schlüsseldateien und ihre Sicherung
danach **behalten**: GitHub gibt ein Secret nie wieder heraus.

## Was nicht dabei ist

Girovos eigenes F-Droid-Repository (`android/README.md`) hat einen eigenen
Schlüssel und liegt auf girovo.de. Es wird weiter von Hand gepflegt.
