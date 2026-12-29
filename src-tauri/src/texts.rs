// The shell's own words, in the language the app speaks: the stored choice
// (fints.locale, lib/i18n/locale.ts), else the system's — German for a German
// system, English for every other (the Electron shell's i18n.cjs shellLocale). Only what
// the shell draws before the page can, or the page cannot: the start window,
// the first start's migration screen, the file types of a Save As and what a
// save answers. Everything else is the page's (lib/i18n/messages).

use crate::prefs::Prefs;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Lang {
  De,
  En,
}

pub fn lang(prefs: &Prefs) -> Lang {
  match prefs.get("fints.locale").as_deref() {
    Some("de") => return Lang::De,
    Some("en") => return Lang::En,
    _ => {}
  }
  let system = sys_locale::get_locale().unwrap_or_default().to_lowercase();
  if system.starts_with("de") { Lang::De } else { Lang::En }
}

/// Core's console (console.rs): the window in the start window's place when
/// a module Girovo needs cannot be used, and the modules' list from Einstellungen.
pub struct Console {
  pub title_stopped: &'static str,
  pub title: &'static str,
  pub core: &'static str,
  pub waiting: &'static str,
  pub extras: &'static str,
  pub folder: &'static str,
  pub folder_text: &'static str,
  pub fix: &'static str,
  pub fix_failed: &'static str,
  pub fixing: &'static str,
  pub repair: &'static str,
  pub again: &'static str,
  /// "{date}" is the day the earlier state is from; the console's page writes it out.
  pub back: &'static str,
  pub quit: &'static str,
  pub close: &'static str,
  pub check: &'static str,
}

impl Console {
  pub fn of(lang: Lang) -> Self {
    match lang {
      Lang::De => Console {
        title_stopped: "Girovo startet nicht",
        title: "Module",
        core: "Kern",
        waiting: "wartet",
        extras: "Zusätzlich",
        folder: "Modulordner",
        folder_text: "Girovo kann ihn nicht öffnen. Deine Daten bleiben.",
        fix: "Girovo holt es neu aus der Installation. Deine Daten bleiben.",
        fix_failed: "Reparieren hat nicht geholfen. Installiere Girovo neu. Deine Daten bleiben.",
        fixing: "Girovo repariert es.",
        repair: "Reparieren",
        again: "Erneut versuchen",
        back: "Zurück zum {date}",
        quit: "Beenden",
        close: "Schließen",
        check: "Erneut prüfen",
      },
      Lang::En => Console {
        title_stopped: "Girovo does not start",
        title: "Modules",
        core: "Core",
        waiting: "waiting",
        extras: "Extras",
        folder: "Module folder",
        folder_text: "Girovo cannot open it. Your data stays.",
        fix: "Girovo takes it from the installation again. Your data stays.",
        fix_failed: "Repairing did not help. Install Girovo again. Your data stays.",
        fixing: "Girovo is repairing it.",
        repair: "Repair",
        again: "Try again",
        back: "Back to {date}",
        quit: "Quit",
        close: "Close",
        check: "Check again",
      },
    }
  }

  /// What is wrong with a module, by the name of Core's reason (girovo_core::Code::name).
  pub fn lead(lang: Lang, problem: &str) -> &'static str {
    match (lang, problem) {
      (Lang::De, "missing") => "Fehlt.",
      (Lang::De, "signature") => "Signatur ungültig.",
      (Lang::De, "unsupported") => "Passt nicht zu dieser Version.",
      (Lang::De, "io") => "Nicht lesbar.",
      (Lang::De, _) => "Beschädigt.",
      (Lang::En, "missing") => "Missing.",
      (Lang::En, "signature") => "Signature not valid.",
      (Lang::En, "unsupported") => "Does not fit this version.",
      (Lang::En, "io") => "Cannot be read.",
      (Lang::En, _) => "Damaged.",
    }
  }

  /// A needed module's name while its own package cannot say it.
  pub fn module(lang: Lang, id: &str) -> Option<&'static str> {
    match (lang, id) {
      (Lang::De, "girovo-bankdata-de") => Some("Bankenverzeichnis Deutschland"),
      (Lang::En, "girovo-bankdata-de") => Some("German bank directory"),
      _ => None,
    }
  }
}

/// The start window (splash.rs), as the Electron shell's i18n.cjs said it.
pub struct Splash {
  pub title: &'static str,
  pub title_updating: &'static str,
  pub slow: &'static str,
}

impl Splash {
  pub fn of(lang: Lang) -> Self {
    match lang {
      Lang::De => Splash {
        title: "Girovo wird gestartet",
        title_updating: "Girovo wird aktualisiert",
        slow: "Das dauert länger als sonst. Nach einem Update oder Neustart ist das normal.",
      },
      Lang::En => Splash {
        title: "Starting Girovo",
        title_updating: "Updating Girovo",
        slow: "This is taking longer than usual. That’s normal after an update or restart.",
      },
    }
  }

  pub fn step(lang: Lang, key: &str) -> &'static str {
    match (lang, key) {
      (Lang::De, "finishing") => "Update abschließen",
      (Lang::De, "preparing") => "Girovo vorbereiten",
      (Lang::De, "checking") => "Nach Updates suchen",
      (Lang::De, "downloading") => "Update herunterladen",
      (Lang::De, "installing") => "Update installieren",
      (Lang::De, "starting") => "Girovo starten",
      (Lang::De, "opening") => "Fenster öffnen",
      (Lang::En, "finishing") => "Finish the update",
      (Lang::En, "preparing") => "Get Girovo ready",
      (Lang::En, "checking") => "Check for updates",
      (Lang::En, "downloading") => "Download the update",
      (Lang::En, "installing") => "Install the update",
      (Lang::En, "starting") => "Start Girovo",
      (Lang::En, "opening") => "Open the window",
      _ => "",
    }
  }

  pub fn progress(lang: Lang, n: u8) -> String {
    match lang {
      Lang::De => format!("{n} %"),
      Lang::En => format!("{n}%"),
    }
  }

  pub fn version(version: &str) -> String {
    format!("Version {version}")
  }

  /// During an update, from which version to which; a nightly's are long, so the new one starts a line of its own.
  pub fn version_to(from: &str, to: &str) -> String {
    if from.len() + to.len() > 28 { format!("Version {from}\n→ {to}") } else { format!("Version {from} → {to}") }
  }
}

/// The notification area while "Neue Umsätze melden" is on (background.rs).
pub struct Tray {
  pub tooltip: &'static str,
  pub open: &'static str,
  pub check: &'static str,
  pub quit: &'static str,
  /// The first time the window closes into the notification area.
  pub still_title: &'static str,
  pub still: &'static str,
}

impl Tray {
  pub fn of(lang: Lang) -> Self {
    match lang {
      Lang::De => Tray {
        tooltip: "Girovo meldet neue Umsätze",
        open: "Girovo öffnen",
        check: "Jetzt nach neuen Umsätzen sehen",
        quit: "Beenden",
        still_title: "Girovo läuft weiter",
        still: "Es meldet neue Umsätze. Beenden kannst du es über das Symbol im Infobereich.",
      },
      Lang::En => Tray {
        tooltip: "Girovo reports new transactions",
        open: "Open Girovo",
        check: "Look for new transactions now",
        quit: "Quit",
        still_title: "Girovo keeps running",
        still: "It reports new transactions. Quit it from its icon in the notification area.",
      },
    }
  }
}

/// The install window (install_window.rs), as the Electron shell's C# install window said it.
pub struct Install {
  pub title: &'static str,
  pub failed_title: &'static str,
  /// The installer gave up and the previous version is still there.
  pub failed_kept: &'static str,
  /// The installer gave up and took the previous version with it.
  pub failed_gone: &'static str,
  pub close: &'static str,
  pub open: &'static str,
  pub download: &'static str,
}

impl Install {
  pub fn of(lang: Lang) -> Self {
    match lang {
      Lang::De => Install {
        title: "Girovo wird aktualisiert",
        failed_title: "Update nicht abgeschlossen",
        failed_kept: "Die Installation wurde abgebrochen. Die bisherige Version ist noch da.",
        failed_gone: "Die Installation wurde abgebrochen, Girovo ist nicht mehr vollständig installiert. Lade die neue Version herunter und installiere sie.",
        close: "Schließen",
        open: "Girovo öffnen",
        download: "Download-Seite öffnen",
      },
      Lang::En => Install {
        title: "Updating Girovo",
        failed_title: "Update not completed",
        failed_kept: "The installation was cancelled. The previous version is still there.",
        failed_gone: "The installation was cancelled and Girovo is no longer fully installed. Download the new version and install it.",
        close: "Close",
        open: "Open Girovo",
        download: "Open download page",
      },
    }
  }
}

/// The first start of the Tauri app after the Electron one (migrate.rs).
pub struct Migration {
  pub title: &'static str,
  pub note: &'static str,
  /// A secret that could not be taken over: what to do about it.
  pub secret_failed: &'static str,
}

impl Migration {
  pub fn of(lang: Lang) -> Self {
    match lang {
      Lang::De => Migration {
        title: "Girovo zieht um",
        note: "Ab Version 6 ist Girovo schlanker. Deine Banken, Konten und Einstellungen bleiben, wie sie sind.",
        secret_failed: "Windows Hello, „Weitere Banken mit anmelden“ und „Neue Umsätze melden“ sind jetzt aus. Schalte sie in den Einstellungen wieder ein.",
      },
      Lang::En => Migration {
        title: "Girovo is moving",
        note: "From version 6, Girovo is leaner. Your banks, accounts and settings stay as they are.",
        secret_failed: "Windows Hello, “Log in to further banks too” and “Report new transactions” are now off. Turn them on again in Settings.",
      },
    }
  }

  pub fn step(lang: Lang, key: &str) -> &'static str {
    match (lang, key) {
      (Lang::De, "found") => "Gespeicherte Daten finden",
      (Lang::De, "settings") => "Einstellungen übernehmen",
      (Lang::De, "secret") => "Anmeldedaten übernehmen",
      (Lang::De, "autostart") => "Start mit Windows übernehmen",
      (Lang::De, "cleanup") => "Alte Dateien löschen",
      (Lang::De, "starting") => "Girovo starten",
      (Lang::En, "found") => "Find the saved data",
      (Lang::En, "settings") => "Take over the settings",
      (Lang::En, "secret") => "Take over the login data",
      (Lang::En, "autostart") => "Take over starting with Windows",
      (Lang::En, "cleanup") => "Delete old files",
      (Lang::En, "starting") => "Start Girovo",
      _ => "",
    }
  }
}

/// Saving a file the app made (save.rs) and the PDF export (pdf.rs): the
/// file types a Save As offers, and what a save tells the page, as
/// the Electron shell's i18n.cjs said it.
pub struct Files {
  pub csv: &'static str,
  pub png: &'static str,
  pub pdf: &'static str,
  pub pdf_document: &'static str,
  pub zip: &'static str,
  pub backup: &'static str,
  pub save_failed: &'static str,
  pub open_elsewhere: &'static str,
  pub not_there: &'static str,
}

impl Files {
  pub fn of(lang: Lang) -> Self {
    match lang {
      Lang::De => Files {
        csv: "CSV-Datei",
        png: "PNG-Bild",
        pdf: "PDF",
        pdf_document: "PDF-Dokument",
        zip: "ZIP-Archiv",
        backup: "Girovo-Sicherung",
        save_failed: "Die Datei konnte nicht gespeichert werden.",
        open_elsewhere: "Die Datei ist noch offen, etwa in Excel. Schließe sie dort oder wähle einen anderen Namen.",
        not_there: "Die Datei konnte dort nicht gespeichert werden. Wähle einen anderen Ordner.",
      },
      Lang::En => Files {
        csv: "CSV file",
        png: "PNG image",
        pdf: "PDF",
        pdf_document: "PDF document",
        zip: "ZIP archive",
        backup: "Girovo backup",
        save_failed: "The file could not be saved.",
        open_elsewhere: "The file is still open, in Excel for example. Close it there or choose a different name.",
        not_there: "The file could not be saved there. Choose a different folder.",
      },
    }
  }

  /// In the language the app speaks right now: a change in the app reaches the next dialog.
  pub fn now(app: &tauri::AppHandle) -> Self {
    use tauri::Manager;
    Files::of(app.try_state::<Prefs>().map(|p| lang(&p)).unwrap_or(Lang::De))
  }
}
