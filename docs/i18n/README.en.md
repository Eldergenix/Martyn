<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

**English** · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**Chat with different AI models, connect your notes and write reports in one desktop app.**

Keep a conversation open beside a PDF or a table. Check a source, save the relevant passage and turn your notes into a Markdown report without losing your place.

[Watch the 53-second demo](https://martyn-ai.com/) · [Download the video](../assets/martyn/martyn-tour.mp4?raw=true) · [GitHub releases](https://github.com/Eldergenix/Martyn/releases/latest)

![A project conversation alongside a CSV table and a task list](../assets/martyn/tour-panels.png)

## Download Martyn

| Computer | Download |
| --- | --- |
| Mac with Apple silicon (M series) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Mac with an Intel processor | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [Installer](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

On Mac, open the disk image and drag Martyn into Applications. On Windows, run the installer. On Linux, install the Debian package or mark the AppImage executable and open it.

**Before you install**

Both Mac builds of Martyn 0.18.5 are signed with Developer ID and notarized by Apple. The Windows installer is unsigned and may trigger a warning. [Check the SHA-256 checksums](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt).

## Your first project

1. Martyn follows your system language. To choose another, open **Settings → Language**. Some panels are still in English.
2. Open **Settings → Providers**. Connect a signed-in Claude Code or OpenAI Codex CLI, or bring your own API key. You can use OpenRouter, Hugging Face, NVIDIA, Vercel AI Gateway, Cloudflare AI Gateway, LiteLLM or an OpenAI-compatible endpoint. Available models and prices depend on your account.
3. Select **New project** and give it a name. In **Knowledge vault**, import Markdown files, an Obsidian vault or a public GitHub repository. Follow links between notes in the graph.
4. Open **New chat**, select a model and type `@` to insert a passage. Try asking “Which observations support this conclusion? Quote the relevant rows and flag missing data.”

## Research and writing

- **Literature search** — Find papers through Crossref and OpenAlex. Review sources before adding excerpts to a draft.
- **Model comparison** — Use LLM Council to compare answers and review a synthesis. Multiple model requests can incur separate charges.
- **Documents** — Read PDF and DOCX files, filter CSV and TSV tables and keep tasks beside your chat. Split the panel or move a tab to its own window.
- **Reports** — Edit a Markdown draft, save versions and export a copy. Search conversation history or restore an archived thread.
- **Extensions** — Type `/` for commands. Add Markdown skills, writing plugins and text resources from MCP connectors.

![A Markdown brief with saved versions next to the conversation](../assets/martyn/tour-brief.png)

## Keyboard shortcuts

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| New chat | `⌘ N` | `Ctrl N` |
| Search | `⌘ K` | `Ctrl K` |
| Settings | `⌘ ,` | `Ctrl ,` |
| Stop a reply | `Esc` | `Esc` |

## Privacy and availability

Your profile stores notes, chats and reports locally. You can work on notes and reports without a model account. No API keys are included. A remote model can receive recent messages, project memory, attachments and selected passages. Catalogs, literature searches and remote connectors also use the network.

Open Settings → Sandboxes to connect a provider and approve a sample calculation. Provider charges may apply.

Every download includes ARTEX pentests, NotHoly research and recon tools, the Hinoki, Abliteration and Lysios providers, one-click OBLITERATUS, cloud sandboxes and desktop control. Each sandbox, desktop session, port scan, file upload and ARTEX setup asks for your approval first. Only test systems you own or are authorized to test.

[English source guide](../../README.md) · [Report a security issue](../../SECURITY.md) · [Project notices](../../NOTICE.md)
