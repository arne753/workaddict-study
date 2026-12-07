import type { HelpContent } from './types'

const de: HelpContent = {
  tracking: {
    summary:
      'Starte einen Timer beim Lernen oder trage Lernzeit nachträglich ein. Du kannst ein Fach auswählen.',
    sections: [
      {
        heading: 'Timer',
        blocks: [
          'Gib ein, woran du arbeitest, wähle bei Bedarf ein Projekt und klicke auf Starten. Der Timer läuft weiter, wenn du die Seite schließt, und erscheint auf jedem Gerät, auf dem du angemeldet bist.',
          'Mit Stoppen wird die Zeit als Eintrag gespeichert. Solange ein Timer läuft, zeigt die Kopfzeile auf jeder Seite die Zeit und einen Stopp-Button.',
        ],
      },
      {
        heading: 'Manuelle Einträge',
        blocks: [
          'Schalte die Timer-Leiste auf „Manuell“, um eine Zeit nachträglich einzutragen: Datum, Beginn und Ende oder Beginn und Dauer. Ein Eintrag darf über Mitternacht gehen.',
          {
            note: 'Die Teamleitung kann auch für ein anderes Mitglied eintragen.',
          },
        ],
      },
      {
        heading: 'Einträge ändern',
        blocks: [
          'Klicke in der Liste auf Beschreibung, Projekt oder Zeiten eines Eintrags, um sie direkt dort zu ändern. Enter speichert, Esc verwirft.',
          'Mit „Ich“ und „Alle“ über der Liste wechselst du zwischen deinen Einträgen und denen des ganzen Teams.',
        ],
      },
      {
        heading: 'Timer stoppen, wenn ich die Seite schließe',
        blocks: [
          'In den Einstellungen legst du fest, ob die App beim nächsten Öffnen fragt, den Timer zu dem Zeitpunkt zu stoppen, als du gegangen bist. Bis dahin zeigen andere Geräte ihn weiter als laufend.',
        ],
      },
    ],
    related: ['work-groups', 'calendar', 'time-zone'],
    keywords: [
      'timer',
      'starten',
      'stoppen',
      'manuell',
      'eintrag',
      'bearbeiten',
      'dauer',
      'über nacht',
      'zeiterfassung',
    ],
  },
  token: {
    summary:
      'Deine Daten liegen in einem privaten GitHub-Repository. Du meldest dich mit GitHub an, und die App liest und schreibt das Repository direkt aus deinem Browser.',
    sections: [
      {
        heading: 'Das Daten-Repository',
        blocks: [
          'Alle Einträge, Projekte, Labels und laufenden Timer sind JSON-Dateien in einem privaten Repository, das du verwaltest, zum Beispiel my-team/time-data.',
          'Jede Änderung ist ein Commit mit lesbarer Nachricht. So ist das Repository auch ein Verlauf, den du ansehen und rückgängig machen kannst.',
          'In Workaddict Study schreiben Mitglieder nur die eigenen Eintrags- und Timer-Dateien, außer sie sind Teamleitung. Mitglieder mit GitHub-Schreibzugriff können die Dateien weiterhin direkt auf GitHub ändern.',
        ],
      },
      {
        heading: 'Mit GitHub anmelden',
        blocks: [
          'Wenn „Mit GitHub anmelden“ verfügbar ist, autorisiere die GitHub-App dieser Installation und wähle das private Daten-Repository. Du erstellst oder teilst kein Token. Fehlt der Button, bitte den Betreiber um die Einrichtung.',
          'Die App erreicht nur Repositories, für die ein Owner die Workaddict-App installiert hat und auf die du Zugriff hast. Fehlt dein Repository in der Liste, muss ein Owner die App dafür installieren; die App gibt dir eine fertige Nachricht.',
          {
            note: 'Die GitHub-Anmeldung der gehosteten Study-Installation hat kein festes Ablaufdatum. Wähle auf einem vertrauenswürdigen Gerät „Auf diesem Gerät angemeldet bleiben“, um den Arbeitsbereich nach dem Schließen des Tabs zu behalten. Wird die Autorisierung widerrufen, melde dich erneut mit demselben Konto an. Unter GitHub → Settings → Applications → Authorized GitHub Apps kannst du die App für alle Geräte widerrufen.',
          },
        ],
      },
      {
        heading: 'Stattdessen ein Token (für Fortgeschrittene)',
        blocks: [
          'Du kannst dich weiterhin mit einem Personal Access Token anmelden: „Stattdessen mit einem Token anmelden“. Ein Token ist wie ein Passwort für einen bestimmten Zweck. Du erstellst es auf GitHub, und die App sendet es nur an api.github.com.',
          'Verwende ein Fine-grained Token, das nur auf das Daten-Repository zugreift, mit der Berechtigung „Contents: Read and write“. Dann kann das Token sonst nichts anfassen.',
          {
            note: 'Behandle das Token wie ein Passwort: nicht weitergeben und nicht auf fremden Computern einfügen.',
          },
        ],
      },
      {
        heading: 'Zum ersten Mal einrichten',
        blocks: [
          'Hat dein Team noch kein Daten-Repository, hilft der Assistent beim Anlegen eines privaten Repositorys und beim Einladen der Mitglieder. Installiere die GitHub-App dieser Installation nur für die benötigten Repositorys.',
          { link: '/setup', label: 'Einrichtung starten' },
        ],
      },
    ],
    related: ['workspaces', 'roles'],
    keywords: [
      'github',
      'mit github anmelden',
      'github app',
      'installieren',
      'pat',
      'personal access token',
      'repository',
      'anmelden',
      'login',
      'fine-grained',
      'klassisch',
      'einrichten',
      'repo',
    ],
  },
  workspaces: {
    summary:
      'Ein Arbeitsbereich ist ein Daten-Repository, das mit deiner Anmeldung auf diesem Gerät gespeichert ist. Mit mehreren Arbeitsbereichen wechselst du mit einem Klick zwischen Teams.',
    sections: [
      {
        heading: 'Arbeitsbereich speichern',
        blocks: [
          'Melde dich auf der Anmeldeseite an („Anmelden“ oben auf der Startseite). Mit „Auf diesem Gerät angemeldet bleiben“ wird deine Anmeldung verschlüsselt in diesem Browser gespeichert, und die App öffnet deinen Arbeitsbereich beim nächsten Mal ohne Nachfrage.',
          'Ohne diese Option bist du nur in diesem Tab angemeldet und meldest dich beim nächsten Mal neu an.',
          {
            note: 'Wer dasselbe Browserprofil nutzt, kann deine gespeicherten Arbeitsbereiche öffnen. Auf einem gemeinsam genutzten Computer lass „Angemeldet bleiben“ aus oder setze ein Passwort.',
          },
        ],
      },
      {
        heading: 'Optionales Passwort',
        blocks: [
          'Einstellungen → Gespeicherte Anmeldungen und Wiederherstellung → „Mit Passwort sperren“ lässt die App bei jedem Besuch nach einem Passwort fragen. Das ist für Computer gedacht, die auch andere nutzen.',
          {
            note: 'Das Passwort lässt sich nicht wiederherstellen. Wenn du es vergisst, setzt du die Arbeitsbereiche auf diesem Gerät zurück und meldest dich neu an. Auf GitHub ändert sich nichts.',
          },
          'An derselben Stelle kannst du das Passwort ändern oder entfernen. „Sperren“ im Avatar-Menü (nur mit Passwort) schließt die Arbeitsbereiche in allen offenen Tabs.',
        ],
      },
      {
        heading: 'Wechseln und hinzufügen',
        blocks: [
          'Der Name des geöffneten Arbeitsbereichs steht in der oberen Leiste. Klicke darauf, um zu wechseln, oder wähle „Arbeitsbereich hinzufügen“.',
          'Jeder Tab hat seinen eigenen Arbeitsbereich, so können zwei Tabs zwei Teams zeigen.',
        ],
      },
      {
        heading: 'Auf ein anderes Gerät umziehen',
        blocks: [
          'Einstellungen → Gespeicherte Anmeldungen und Wiederherstellung → „Arbeitsbereiche exportieren“ fragt nach einem Datei-Passwort und lädt eine verschlüsselte Datei herunter. Importiere sie auf dem anderen Gerät mit diesem Datei-Passwort.',
        ],
      },
    ],
    related: ['token'],
    keywords: [
      'profil',
      'tresor',
      'passwort',
      'entsperren',
      'sperren',
      'wechseln',
      'exportieren',
      'importieren',
      'vergessen',
      'arbeitsbereich',
    ],
  },
  roles: {
    summary: 'Unter Mitglieder findest du Personen, Lerngruppen und Rollen.',
    sections: [
      {
        heading: 'Mitarbeiter und Teamleitung',
        blocks: [
          'Mitarbeiter erfassen und ändern ihre eigene Lernzeit, wählen ihre Fächer und sehen Aktivität, Kalender und Statistik des Teams.',
          'Die Teamleitung verwaltet zusätzlich Projekte, Lerngruppen, Importe und den Verlauf. Sie kann fremde Einträge ändern und fremde Timer stoppen.',
        ],
      },
      {
        heading: 'Wer darf Rollen ändern?',
        blocks: [
          'Nur berechtigte GitHub-Admins ändern Rollen unter Mitglieder. Sie gehören immer zur Teamleitung. Ohne Adminrechte auf GitHub kann die Teamleitung keine Rollen vergeben.',
          {
            note: 'Wer auf GitHub Schreibzugriff hat, kann diese Regeln umgehen und Dateien direkt ändern. Gib den Zugriff nur vertrauenswürdigen Personen.',
          },
        ],
      },
    ],
    related: ['work-groups', 'team-now'],
    keywords: ['permission', 'admin', 'worker', 'leader', 'people', 'berechtigung', 'mitglieder'],
  },
  'work-groups': {
    summary:
      'Ein Projekt ist ein Fach. Ordne Fächer unter Projekte zu und teile unter Mitglieder deine Lerngruppen ein.',
    sections: [
      {
        heading: 'Fächer anlegen und zuweisen',
        blocks: [
          'Lege ein Fach mit Namen und Farbe an. Wähle alle im Arbeitsbereich oder eine oder mehrere Lerngruppen und speichere.',
          'Teamleitungen können nach Projektnamen, Studienrichtung, Gruppe, Status und Zugriff filtern. Markiere die passenden Fächer und wähle Gruppen zuweisen. Nur ausgewählten Gruppen freigeben entfernt allgemeine und individuelle Freigaben; Hinzufügen, Entfernen und Ersetzen ändern nur Gruppenzuweisungen. Die automatische Zuordnung überspringt unbekannte und widersprüchliche Codes.',
          'Unter Mehrere Projekte hinzufügen kannst du einen Namen pro Zeile einfügen und Zugriff, Namen und Farben in der Vorschau korrigieren. Archivieren blendet Fächer in der Auswahl aus, ohne Lernzeiten oder Favoriten zu löschen. Endgültiges Löschen ist in GitHub-Arbeitsbereichen nur als Vorschau verfügbar.',
        ],
      },
      {
        heading: 'Mitglieder einteilen',
        blocks: [
          'Mit Gruppen bearbeiten änderst du die Gruppen einer Person. Markiere mehrere Mitglieder und wähle Zur Gruppe hinzufügen, um sie gemeinsam zuzuweisen. Verlauf und Aktivitäten bleiben sichtbar.',
        ],
      },
    ],
    related: ['roles', 'calendar'],
    keywords: [
      'project',
      'subject',
      'group',
      'color',
      'archive',
      'assign',
      'projekt',
      'fach',
      'gruppe',
    ],
  },
  'team-now': {
    summary:
      'Die Übersicht zeigt, woran alle gerade lernen und wie viel Lernzeit das Team heute erfasst hat.',
    sections: [
      {
        heading: 'Die Tabelle lesen',
        blocks: [
          'Laufende Timer stehen zuerst. Die übrigen Mitglieder sind nach letzter Aktivität sortiert. Die Balken vergleichen die heutige Lernzeit mit der höchsten im Team.',
          {
            link: '/dashboard',
            label: 'Übersicht öffnen',
          },
        ],
      },
      {
        heading: 'Beschreibung eines Timers ändern',
        blocks: [
          'Wähle Beschreibung bearbeiten bei deinem Timer in der Übersicht oder speichere in der Zeiterfassung. Der Timer läuft weiter; das Team sieht die Änderung nach der Synchronisierung.',
          'Die Teamleitung kann fremde Timer stoppen. Frühere Tage findest du im Kalender oder in der Statistik.',
        ],
      },
    ],
    related: ['tracking', 'calendar', 'roles'],
    keywords: ['live', 'running', 'team today', 'dashboard', 'übersicht'],
  },
  calendar: {
    summary:
      'Der Kalender zeigt deine Lernzeiten im Stundenraster für die aktuelle Woche von Montag bis Sonntag.',
    sections: [
      {
        heading: 'Lernzeiten finden',
        blocks: [
          'Wechsle mit den Pfeilen, Heute oder der Datumsauswahl den Zeitraum. Wähle Tag, Woche oder Monat. Mit + und − änderst du die Stundenhöhe.',
          'Wähle eine Person oder alle Mitglieder. Klicke einen Block für Details an. Mitarbeiter ändern nur ihre eigenen abgeschlossenen Einträge.',
        ],
      },
      {
        heading: 'Summen und Überlappungen lesen',
        blocks: [
          'Farbige Blöcke zeigen Fach und Dauer. Überlappungen stehen nebeneinander. Sitzungen über Mitternacht werden geteilt. Oben steht die Summe pro Tag.',
          {
            note: 'Das Raster nutzt die angezeigte Zeitzone. Eine übersprungene Stunde bleibt leer; doppelte Zeiten teilen sich eine Zeile. Die Summe misst die echte Dauer.',
          },
        ],
      },
    ],
    related: ['time-zone', 'roles', 'team-now'],
    keywords: ['calendar', 'week', 'day', 'month', 'overlap', 'kalender', 'woche', 'zoom'],
  },
  export: {
    summary: 'Lade die Statistik als Bericht oder Tabelle herunter, oder alle Daten als Sicherung.',
    sections: [
      {
        heading: 'Berichte und Tabellen',
        blocks: [
          'Wähle auf der Statistikseite Zeitraum und Filter und öffne dann „Exportieren“:',
          {
            list: [
              'PDF-Bericht mit Summen, Diagrammen und Eintragsliste',
              'Excel (.xlsx) und OpenDocument (.ods) mit Tabellenblättern für Übersicht, Einträge, Projekte und Mitglieder',
              'CSV mit einer Zeile pro Eintrag',
            ],
          },
          'Exporte enthalten nur, was die aktuellen Filter zeigen.',
        ],
      },
      {
        heading: 'Sicherung',
        blocks: [
          'Einstellungen → Erweitert / Datenverwaltung → „Sicherung herunterladen“ speichert alle Einträge aller Mitglieder, Projekte und Labels als eine JSON-Datei.',
          'Deine Daten sind außerdem im Daten-Repository und seinem Commit-Verlauf sicher.',
        ],
      },
    ],
    related: ['calendar', 'clockify-import'],
    keywords: [
      'pdf',
      'excel',
      'xlsx',
      'ods',
      'csv',
      'herunterladen',
      'bericht',
      'sicherung',
      'backup',
      'json',
    ],
  },
  'clockify-import': {
    summary:
      'Die Teamleitung kann Projekte, Labels und Zeiteinträge in einem Schritt aus Clockify übernehmen.',
    sections: [
      {
        heading: 'Bevor du startest',
        blocks: [
          'Du brauchst einen Clockify-API-Schlüssel: Kontomenü (oben rechts) → Preferences → Advanced → Manage API keys → Generate. Der Schlüssel geht nur an Clockify und wird nicht gespeichert.',
          {
            note: 'Der Import ersetzt vorhandene Einträge, Projekte und Labels im Daten-Repository. Die App warnt dich und zeigt, wie viel ersetzt wird.',
          },
        ],
      },
      {
        heading: 'Die Schritte',
        blocks: [
          {
            steps: [
              'Einstellungen → Erweitert / Datenverwaltung → Clockify-Import starten.',
              'Den Clockify-Workspace wählen.',
              'Jeden Clockify-Benutzer einem GitHub-Login zuordnen, als ehemaliges Mitglied behalten oder überspringen.',
              'Die Vorschau prüfen und bestätigen. Alles wird in einem Commit geschrieben.',
            ],
          },
          'Clockify-Tags werden zu Labels. Kunden, Aufgaben, Abrechenbarkeit und Stundensätze werden nicht übernommen.',
          { link: 'seo:import-from-clockify', label: 'Ausführliche Anleitung: Umzug von Clockify' },
        ],
      },
      {
        heading: 'Danach',
        blocks: [
          'Jemanden falsch zugeordnet? Einstellungen → Erweitert / Datenverwaltung → „Einträge neu zuordnen“ überträgt alle Einträge eines Mitglieds auf ein anderes.',
        ],
      },
    ],
    related: ['export', 'roles'],
    keywords: ['clockify', 'import', 'umziehen', 'wechseln', 'api-schlüssel', 'übernehmen'],
  },
  'time-zone': {
    summary:
      'Zeiten und Tage werden in einer wirksamen Zeitzone angezeigt, damit das ganze Team dieselben Tage sieht.',
    sections: [
      {
        heading: 'Welche Zone gilt',
        blocks: [
          {
            steps: [
              'Deine Geräte-Einstellung, falls du in den Einstellungen eine gewählt hast',
              'Sonst die Team-Zeitzone, festgelegt von der Teamleitung',
              'Sonst die Zone, die dein Browser meldet',
            ],
          },
          'Die Einstellungen zeigen die wirksame Zone und woher sie kommt.',
        ],
      },
      {
        heading: 'Browser meldet UTC?',
        blocks: [
          'Manche Browser verbergen die echte Zeitzone und melden UTC. Dann wirken Zeiten verschoben. Bitte deine Teamleitung, die Team-Zeitzone festzulegen.',
          'Wurden Zeiten in der falschen Zone gespeichert, kann die Teamleitung sie unter Einstellungen → Erweitert / Datenverwaltung → „Zeiten verschieben“ korrigieren.',
        ],
      },
    ],
    related: ['tracking'],
    keywords: ['zone', 'utc', 'zeitzone', 'verschieben', 'stunden falsch', 'uhrzeit'],
  },
}

export default de
