<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · **Deutsch**<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**Chatte mit verschiedenen KI-Modellen, verknüpfe deine Notizen und schreibe Berichte – alles in einer Desktop-App.**

Lass den Chat neben einer PDF-Datei oder einer Tabelle geöffnet. Prüfe eine Quelle, speichere die passende Textstelle und erstelle aus deinen Notizen einen Markdown-Bericht, ohne den Faden zu verlieren.

[Demo ansehen (53 Sekunden)](https://martyn-ai.com/) · [Video herunterladen](../assets/martyn/martyn-tour.mp4?raw=true) · [Releases auf GitHub](https://github.com/Eldergenix/Martyn/releases/latest)

![Ein Projektchat neben einer CSV-Tabelle und einer Aufgabenliste](../assets/martyn/tour-panels.png)

## Martyn herunterladen

| Computer | Download |
| --- | --- |
| Mac mit Apple-Chip (M-Serie) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Mac mit Intel-Prozessor | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [Installationsprogramm](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

Öffne auf dem Mac das Image und ziehe Martyn in den Ordner „Programme“. Führe unter Windows das Installationsprogramm aus. Unter Linux kannst du das Debian-Paket installieren oder die AppImage-Datei ausführbar machen und öffnen.

**Vor der Installation**

Beide Mac-Versionen von Martyn 0.18.5 sind mit einer Developer ID signiert und von Apple notarisiert. Das Windows-Installationsprogramm ist unsigniert und kann eine Warnung auslösen. [SHA-256-Prüfsummen überprüfen](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt).

## Dein erstes Projekt

1. Martyn verwendet deine Systemsprache. Unter **Einstellungen → Sprache** kannst du eine andere Sprache auswählen. Einige Bereiche sind noch auf Englisch.
2. Öffne **Einstellungen → Anbieter**. Verbinde Martyn mit Claude Code oder der OpenAI Codex CLI, wenn du dort bereits angemeldet bist, oder gib deinen eigenen API-Schlüssel ein. Du kannst OpenRouter, Hugging Face, NVIDIA, Vercel AI Gateway, Cloudflare AI Gateway, LiteLLM oder einen OpenAI-kompatiblen Endpunkt nutzen. Welche Modelle verfügbar sind und was sie kosten, hängt von deinem Konto ab.
3. Wähle **Neues Projekt** und gib dem Projekt einen Namen. Importiere unter **Wissensspeicher** Markdown-Dateien, einen Obsidian-Vault oder ein öffentliches GitHub-Repository. Im Graphen kannst du den Verknüpfungen zwischen deinen Notizen folgen.
4. Klicke auf **Neuer Chat**, wähle ein Modell aus und tippe `@`, um eine Textstelle einzufügen. Probiere es zum Beispiel mit „Welche Beobachtungen stützen diese Schlussfolgerung? Zitiere die relevanten Zeilen und weise auf fehlende Daten hin.“

## Recherchieren und schreiben

- **Literaturrecherche** — Suche mit Crossref und OpenAlex nach wissenschaftlichen Arbeiten. Prüfe die Quellen, bevor du Auszüge in deinen Entwurf übernimmst.
- **Modellvergleich** — Vergleiche mit der Funktion **Rat** (LLM Council) die Antworten verschiedener Modelle und prüfe die gemeinsame Zusammenfassung. Anfragen an mehrere Modelle können einzeln berechnet werden.
- **Dokumente** — Lies PDF- und DOCX-Dateien, filtere CSV- und TSV-Tabellen und behalte deine Aufgaben neben dem Chat im Blick. Teile die Ansicht oder verschiebe einen Tab in ein eigenes Fenster.
- **Berichte** — Bearbeite einen Markdown-Entwurf, speichere Versionen und exportiere eine Kopie. Durchsuche deinen Chatverlauf oder stelle einen archivierten Chat wieder her.
- **Erweiterungen** — Tippe `/`, um die verfügbaren Befehle anzuzeigen. Füge Skills im Markdown-Format, Plug-ins zum Schreiben und Textressourcen aus MCP-Konnektoren hinzu.

![Ein Kurzbericht in Markdown mit gespeicherten Versionen neben dem Chat](../assets/martyn/tour-brief.png)

## Tastaturkurzbefehle

| Aktion | macOS | Windows / Linux |
| --- | --- | --- |
| Neuer Chat | `⌘ N` | `Ctrl N` |
| Verlauf durchsuchen | `⌘ K` | `Ctrl K` |
| Einstellungen | `⌘ ,` | `Ctrl ,` |
| Antwort stoppen | `Esc` | `Esc` |

## Datenschutz und Verfügbarkeit

Martyn speichert Notizen, Chats und Berichte lokal in deinem Profil. Du kannst auch ohne Konto bei einem Modellanbieter an Notizen und Berichten arbeiten. API-Schlüssel sind nicht enthalten. Ein externes Modell kann die letzten Nachrichten, den Inhalt des Projektgedächtnisses, Anhänge und ausgewählte Textstellen erhalten. Auch Kataloge, Literaturrecherchen und externe Konnektoren nutzen das Netzwerk.

In den Einstellungen können Sie eine statistische Auswertung von Zahlen in einer Sandbox genehmigen.

Jeder Download enthält ARTEX-Pentests, die Recherche- und Aufklärungswerkzeuge von NotHoly, die Anbieter Hinoki, Abliteration und Lysios, OBLITERATUS per Klick, Cloud-Sandboxes und die Desktop-Steuerung. Jede Sandbox, jede Desktop-Sitzung, jeder Portscan, jeder Datei-Upload und jede ARTEX-Einrichtung fragt zuerst nach Ihrer Zustimmung. Testen Sie nur Systeme, die Ihnen gehören oder für die Sie eine Erlaubnis haben.

[Englische Originalanleitung](../../README.md) · [Sicherheitsproblem melden](../../SECURITY.md) · [Projekthinweise](../../NOTICE.md)
