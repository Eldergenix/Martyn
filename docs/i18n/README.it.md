<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · **Italiano** · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**Chatta con diversi modelli di IA, collega le tue note e scrivi report in un’unica app desktop.**

Tieni aperta una conversazione accanto a un PDF o a una tabella. Verifica una fonte, salva il passaggio che ti interessa e trasforma le tue note in un report in Markdown senza perdere il filo.

[Guarda la demo di 53 secondi](https://martyn-ai.com/) · [Scarica il video](../assets/martyn/martyn-tour.mp4?raw=true) · [Versioni su GitHub](https://github.com/Eldergenix/Martyn/releases/latest)

![Una conversazione del progetto accanto a una tabella CSV e a un elenco di attività](../assets/martyn/tour-panels.png)

## Scarica Martyn

| Computer | Download |
| --- | --- |
| Mac con chip Apple (serie M) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Mac con processore Intel | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [Programma di installazione](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

Su Mac, apri l’immagine disco e trascina Martyn nella cartella Applicazioni. Su Windows, esegui il programma di installazione. Su Linux, installa il pacchetto Debian oppure concedi al file AppImage i permessi di esecuzione e aprilo.

**Prima dell’installazione**

Entrambe le versioni di Martyn 0.18.3 per Mac sono firmate con Developer ID e autenticate da Apple. Il programma di installazione per Windows non è firmato e può generare un avviso. [Verifica le somme di controllo SHA-256](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt).

## Il tuo primo progetto

1. Martyn usa la lingua del sistema. Per sceglierne un’altra, apri **Impostazioni → Lingua**. Alcuni pannelli sono ancora in inglese.
2. Apri **Impostazioni → Provider**. Se hai già effettuato l’accesso alla CLI di Claude Code o di OpenAI Codex, collegala a Martyn. Puoi anche usare la tua chiave API. Puoi scegliere tra OpenRouter, Hugging Face, NVIDIA, Vercel AI Gateway, Cloudflare AI Gateway, LiteLLM e un endpoint compatibile con OpenAI. I modelli disponibili e i prezzi dipendono dal tuo account.
3. Seleziona **Nuovo progetto** e dagli un nome. In **Archivio della conoscenza**, importa file Markdown, un vault di Obsidian o un repository pubblico di GitHub. Nel grafo, segui i collegamenti tra le note.
4. Apri **Nuova chat**, scegli un modello e digita `@` per inserire un estratto. Prova a chiedere «Quali osservazioni sostengono questa conclusione? Cita le righe pertinenti e segnala i dati mancanti».

## Ricerca e scrittura

- **Ricerca bibliografica** — Cerca articoli scientifici su Crossref e OpenAlex. Verifica le fonti prima di aggiungere estratti a una bozza.
- **Confronto tra modelli** — Usa la funzione Consiglio (LLM Council) per confrontare le risposte ed esaminarne la sintesi. Ogni richiesta inviata a un modello può essere fatturata separatamente.
- **Documenti** — Leggi file PDF e DOCX, filtra tabelle CSV e TSV e tieni le attività in vista accanto alla chat. Dividi il pannello o sposta una scheda in una finestra separata.
- **Report** — Modifica una bozza in Markdown, salva diverse versioni ed esporta una copia. Cerca nella cronologia delle conversazioni o ripristina una chat archiviata.
- **Estensioni** — Digita `/` per visualizzare i comandi. Aggiungi competenze in Markdown, plugin per la scrittura e risorse testuali tramite i connettori MCP.

![Un breve report in Markdown con le versioni salvate accanto alla conversazione](../assets/martyn/tour-brief.png)

## Scorciatoie da tastiera

| Azione | macOS | Windows / Linux |
| --- | --- | --- |
| Nuova chat | `⌘ N` | `Ctrl N` |
| Cerca nella cronologia | `⌘ K` | `Ctrl K` |
| Impostazioni | `⌘ ,` | `Ctrl ,` |
| Interrompi risposta | `Esc` | `Esc` |

## Privacy e disponibilità

Le note, le chat e i report vengono salvati in locale nel tuo profilo. Puoi lavorare alle note e ai report anche senza un account presso un provider di modelli. Martyn non include chiavi API. Un modello remoto può ricevere i messaggi recenti, la memoria del progetto, gli allegati e gli estratti selezionati. Anche i cataloghi, le ricerche bibliografiche e i connettori remoti usano la rete.

Nelle impostazioni puoi autorizzare il calcolo di statistiche in una sandbox.

Ogni download include i pentest con ARTEX, gli strumenti di ricerca e ricognizione di NotHoly, i provider Hinoki, Abliteration e Lysios, OBLITERATUS con un clic, le sandbox cloud e il controllo del desktop. Ogni sandbox, sessione desktop, scansione delle porte, caricamento di file e configurazione di ARTEX chiede prima la tua approvazione. Testa solo sistemi di tua proprietà o che sei autorizzato a testare.

[Guida originale in inglese](../../README.md) · [Segnala un problema di sicurezza](../../SECURITY.md) · [Avvisi del progetto](../../NOTICE.md)
