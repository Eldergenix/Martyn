<div align="center">

# Nullwright

### The local-first AI workspace for security researchers, bug bounty hunters and red teams

Chat with any model, run multi-model **LLM Councils** and **Swarms**, research with a linked
**knowledge vault**, write **Immunefi** and **Cantina** bug bounty reports, launch **ARTEX**
autonomous pentests and give agents **cloud sandboxes** and **desktop control**, all in one
desktop app. Bring your own keys. Your data stays on your machine.

[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon-000?logo=apple&logoColor=white)](#quick-start)
[![Windows](https://img.shields.io/badge/Windows-x64-0078D6?logo=windows&logoColor=white)](#quick-start)
[![Electron](https://img.shields.io/badge/Electron-42-47848F?logo=electron&logoColor=white)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)](frontend/)
[![Languages](https://img.shields.io/badge/UI%20languages-18-8A2BE2)](#multi-language-interface)
[![Providers](https://img.shields.io/badge/model%20providers-13-2EA44F)](#supported-model-providers)
[![BYOK](https://img.shields.io/badge/BYOK-local--first-111)](#privacy-and-security)

[Features](#features) · [Providers](#supported-model-providers) · [Languages](#multi-language-interface) ·
[Screenshots](#screenshots) · [Quick start](#quick-start) · [FAQ](#faq)

**English** · 简体中文 · 繁體中文 · 日本語 · 한국어 · Español · Português · Français · Deutsch ·
Italiano · Русский · Türkçe · العربية · اردو · हिन्दी · বাংলা · Bahasa Indonesia · Tiếng Việt

<img alt="Nullwright home: chat composer with model picker and Research, Artifact, Council and Swarm modes" src="docs/assets/nullwright/home-dark.png" width="100%">

</div>

> 面向安全研究员和漏洞赏金猎人的本地 AI 工作区 · セキュリティ研究者とバグバウンティハンターのためのローカル AI ワークスペース ·
> Espacio de trabajo de IA local para investigadores de seguridad y cazadores de bug bounty ·
> Lokaler KI-Arbeitsbereich für Sicherheitsforscher · Локальное ИИ-пространство для исследователей безопасности

## Contents

- [Why Nullwright](#why-nullwright)
- [Features](#features)
- [Supported model providers](#supported-model-providers)
- [Multi-language interface](#multi-language-interface)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Detailed guide](#detailed-guide)
- [Privacy and security](#privacy-and-security)
- [FAQ](#faq)
- [Project background and provenance](#project-background-and-provenance)
- [Development](#development)

## Why Nullwright

| | |
| --- | --- |
| **One workspace for the whole finding** | Research a target, discuss it with several models, collect evidence in a vault and turn the best reply into a disclosure-ready report without leaving the app. |
| **Any model, your keys** | Claude Code and Codex subscriptions, OpenRouter, Hugging Face, Vercel AI Gateway, NVIDIA, LiteLLM, Cloudflare AI Gateway, NotHoly, Hinoki, Abliteration, Lysios and any OpenAI-compatible endpoint. No keys ship with the app. |
| **Local-first and private** | Chats, projects, reports and vault notes live in your local profile. Keys are encrypted with the system keychain. Nothing is sent until you send it. |
| **Built for offensive security** | Immunefi and Cantina report templates, CVE/CWE/PoC finding details, ARTEX autonomous pentests, NotHoly recon tools and one-click OBLITERATUS for open-weight models. |
| **Human in the loop** | Every sandbox, desktop action, port scan and file upload asks first. Manual, Accept edits and Plan permission modes control what models may do. |
| **Speaks your language** | 18 interface languages, including right-to-left Arabic and Urdu, selected automatically from your system. |

## Features

### AI chat with multi-model workflows

- **Chat** with any connected model, choose the reasoning effort it advertises and switch models mid-thread. Recent turns travel with you to the new provider.
- **Research** suggests excerpts from your vault and searches **Crossref** and **OpenAlex** for publications. Review every source before it is sent.
- **LLM Council** runs the [three-stage council](https://github.com/karpathy/llm-council) with two to four models: each answers, reviews anonymized peers, and a chair synthesizes the result.
- **Swarm** coordinates independent sub-agent reviews, planned by an orchestrator model.
- **Artifact** produces Markdown documents and charts you can version, comment on and download.
- **Projects** group chats and reports and carry optional project memory.
- **Slash commands** (`/research`, `/council`, `/swarm`, `/find_skill` and more) and `@` mentions for vault excerpts.
- **Skills, plugins and MCP connectors**: import Markdown skills, enable writing plugins and read resources from public Streamable HTTP MCP servers.

<table>
<tr>
<td width="50%"><img alt="Composer menu with files, documents, tasks, knowledge vault, skills, plugins, connectors, permission modes and Research, Artifact, Council and Swarm" src="docs/assets/nullwright/composer-menu-dark.png"></td>
<td width="50%"><img alt="Slash command menu listing research, artifact, swarm, council, model and plan commands" src="docs/assets/nullwright/slash-commands-dark.png"></td>
</tr>
</table>

### Bug bounty report writer

Start an **Immunefi** or **Cantina** report, or import a Markdown report in the
[harness formats](https://github.com/Eldergenix/bug-bounty-harness/tree/main/templates/target).
Turn any chat reply into a draft with **Save to report**, record classification, severity,
validation, CVE, CWE, PoC and references in **Finding details**, proofread the disclosure
summary with a model of your choice and **Export** clean Markdown. Track Draft, Submitted and
Resolved status locally. Nullwright never submits reports for you.

<img alt="Report editor with a sample Immunefi report, finding details, disclosure summary and Markdown report sections" src="docs/assets/nullwright/report-editor-dark.png" width="100%">

### Knowledge vault

An Obsidian-style vault with a live graph of linked pages. Import an Obsidian folder, Markdown or
text files, or a public GitHub repository. Link notes with `[[Page title]]`, follow backlinks and
insert excerpts into any chat. Reimports keep your local edits. The source, wiki and output layout
draws on the [Karpathy Obsidian vault](https://github.com/joshpocock/karpathy-obsidian-vault).

### ARTEX autonomous penetration testing

Connect a self-hosted [ARTEX](https://github.com/BaaRai/ARTEX) server, or let Nullwright install
it in Docker for you, then run evidence-backed autonomous pentests from the sidebar. Nullwright is
a client of ARTEX's authenticated API and never bypasses its approval gates.

<table>
<tr>
<td width="50%"><img alt="Knowledge vault graph view with linked notes" src="docs/assets/nullwright/vault-dark.png"></td>
<td width="50%"><img alt="ARTEX pentests page offering to install ARTEX in Docker or connect an existing server" src="docs/assets/nullwright/artex-dark.png"></td>
</tr>
</table>

### Agents with cloud sandboxes and desktop control

API models in Chat, Research, Council and Swarm can start **cloud sandboxes** (E2B, Daytona,
DeepInfra, Vercel, Cloudflare, Baseten) and operate desktop apps through the accessibility tree
with the bundled [agent-desktop](https://github.com/vercel-labs/agent-desktop). Each sandbox and
each desktop session needs your approval. See [Cloud sandboxes and desktop control](#cloud-sandboxes-and-desktop-control).

### Documents, tasks and browser

Preview PDFs, DOCX text and tables, and CSV or TSV files with filtering and sorting. A side panel
holds a browser, artifact versions, report artifacts with a topology chart and a **Tasks** view
that collects checklists and research progress across conversations.

### Model library and deployments

**Settings → Models** searches 700+ models across public catalogs and your connections by provider,
model ID, feature, context size and price, with benchmark scores and **Free** labels. Deploy
Hugging Face dedicated endpoints from **Deployments**, and run
[OBLITERATUS](https://github.com/elder-plinius/OBLITERATUS) on open-weight models in one click.

<img alt="Model library with 722 models, filters by provider, features, context and price, and per-model keys" src="docs/assets/nullwright/models-dark.png" width="100%">

## Supported model providers

| Provider | How you connect | Notes |
| --- | --- | --- |
| **Claude Code** | Installed Claude Code CLI login | Opus, Sonnet and Haiku 5.5, Fable 5.2 and Mythos 5.2 when your CLI lists them |
| **OpenAI (Codex)** | Installed Codex CLI with ChatGPT login | GPT 6.1, 6.2 and 6.3 families |
| **OpenRouter** | Browser sign-in or API key | Hundreds of text models, live pricing |
| **Hugging Face** | `hf` CLI browser login or API key | Hub models plus dedicated Inference Endpoints |
| **Vercel AI Gateway** | Vercel App sign-in or API key | Automatic model discovery |
| **NVIDIA** | API key | NVIDIA-hosted models |
| **LiteLLM** | Proxy browser login, key or keyless local proxy | Self-hosted gateway |
| **Cloudflare AI Gateway** | Cloudflare Access or API token | Workers AI and gateway `/compat` |
| **NotHoly** | API key | Chat models plus MCP research and recon tools |
| **Hinoki** | API key | Hinoki Offensive One |
| **Abliteration** | API key | Abliterated open-weight models |
| **Lysios** | Endpoint and key | OBLITERATUS catalog on your own server |
| **Custom endpoint** | Any OpenAI-compatible URL | vLLM, LM Studio, Ollama-compatible servers and more |

<table>
<tr>
<td width="50%"><img alt="Model providers settings in dark theme" src="docs/assets/nullwright/providers-dark.png"></td>
<td width="50%"><img alt="Model providers settings in light theme" src="docs/assets/nullwright/providers-light.png"></td>
</tr>
</table>

## Multi-language interface

Nullwright follows your system language on first launch and can be changed anytime in
**Settings → Language**. Switching is instant: no restart. Arabic and Urdu use a fully mirrored
right-to-left layout. Model replies follow the language you write in.

| Language | Code | Language | Code | Language | Code |
| --- | --- | --- | --- | --- | --- |
| English | `en` | Arabic · العربية | `ar` | German · Deutsch | `de` |
| Chinese (Simplified) · 简体中文 | `zh-CN` | Bengali · বাংলা | `bn` | Japanese · 日本語 | `ja` |
| Chinese (Traditional) · 繁體中文 | `zh-TW` | Portuguese (Brazil) · Português | `pt-BR` | Korean · 한국어 | `ko` |
| Hindi · हिन्दी | `hi` | Russian · Русский | `ru` | Turkish · Türkçe | `tr` |
| Spanish · Español | `es` | Urdu · اردو | `ur` | Vietnamese · Tiếng Việt | `vi` |
| French · Français | `fr` | Indonesian · Bahasa Indonesia | `id` | Italian · Italiano | `it` |

<table>
<tr>
<td width="33%"><img alt="Nullwright home in Simplified Chinese" src="docs/assets/nullwright/lang-home-zh-CN.png"><br><sub>简体中文</sub></td>
<td width="33%"><img alt="Nullwright home in Japanese" src="docs/assets/nullwright/lang-home-ja.png"><br><sub>日本語</sub></td>
<td width="33%"><img alt="Nullwright home in Spanish" src="docs/assets/nullwright/lang-home-es.png"><br><sub>Español</sub></td>
</tr>
<tr>
<td width="33%"><img alt="Nullwright home in Hindi" src="docs/assets/nullwright/lang-home-hi.png"><br><sub>हिन्दी</sub></td>
<td width="33%"><img alt="Nullwright home in Arabic with a mirrored right-to-left layout" src="docs/assets/nullwright/lang-home-ar.png"><br><sub>العربية (RTL)</sub></td>
<td width="33%"><img alt="Settings Language page in Japanese" src="docs/assets/nullwright/lang-settings-ja.png"><br><sub>Settings → Language</sub></td>
</tr>
</table>

**Adding or improving a language.** Strings live in
[`frontend/src/bounty/i18n/messages/`](frontend/src/bounty/i18n/messages/). `en.ts` is the
source catalog; every other locale must translate every key and keep `{placeholders}` intact.
Register a new locale in [`locales.ts`](frontend/src/bounty/i18n/locales.ts) and
[`catalogs.ts`](frontend/src/bounty/i18n/catalogs.ts), then run `node --test tests/i18n.test.mjs`,
which fails on missing keys, unknown keys, broken placeholders or untranslated catalogs.
The workspace chrome, chat, composer, history and settings shell are translated; provider
status text from the main process, feature panels such as the vault and model library, and
model output are still English.

## Screenshots

| Home | Composer actions | Slash commands |
| :---: | :---: | :---: |
| <img alt="Home" src="docs/assets/nullwright/home-dark.png"> | <img alt="Composer menu" src="docs/assets/nullwright/composer-menu-dark.png"> | <img alt="Slash commands" src="docs/assets/nullwright/slash-commands-dark.png"> |
| **Bug bounty report** | **Knowledge vault** | **ARTEX pentests** |
| <img alt="Report editor" src="docs/assets/nullwright/report-editor-dark.png"> | <img alt="Knowledge vault" src="docs/assets/nullwright/vault-dark.png"> | <img alt="ARTEX" src="docs/assets/nullwright/artex-dark.png"> |
| **Model providers** | **Model library** | **Cloud sandboxes** |
| <img alt="Providers" src="docs/assets/nullwright/providers-dark.png"> | <img alt="Model library" src="docs/assets/nullwright/models-dark.png"> | <img alt="Sandbox provider keys for E2B, Daytona, Modal, DeepInfra, Vercel, Cloudflare and Baseten" src="docs/assets/nullwright/sandboxes-dark.png"> |

Screenshots use a fresh profile with sample data only.

## Quick start

```sh
git clone https://github.com/Eldergenix/Nullwright.git
cd Nullwright
npm ci
npm start
```

`npm start` builds the workspace and opens it in Electron. Open **Settings → Providers** and sign
in with the Claude Code or Codex CLI, or add a key for any other provider. For local development,
`npm start` also reads keys such as `HINOKI_API_KEY` from an ignored `.env.local`
(see [`.env.example`](.env.example)); packaged builds ignore it.

### Requirements

- macOS on Apple Silicon or Windows x64
- Node.js 26.5.x
- Xcode Command Line Tools on macOS; Visual Studio C++ build tools and Python for native parser
  compilation on Windows
- Docker Desktop (optional: ARTEX and the local sandbox)
- Claude Code or Codex CLI (optional: subscription models)

The package manifest uses two local SDK dependencies. Install their dependencies and build the
platform SDK before running `npm ci`. The paths are relative to the Nullwright checkout; a GitHub
clone alone does not include them.

| Package | Expected directory |
| --- | --- |
| `@praxa/agent-sdk` | `../../development/praxa-ai-IOS/packages/agent-sdk` |
| `@praxa/sdk` | `../../development/praxa-agent-platform/packages/sdk` |

To build a distributable app instead, see [Packaging the reconstruction](#packaging-the-reconstruction).

## Keyboard shortcuts

On Windows, use `Ctrl` in place of `⌘`.

| Action | Shortcut |
| --- | --- |
| New chat | `⌘N` |
| Search chat history (on the reports page: search reports) | `⌘K` |
| Import a Markdown report | `⌘O` |
| Settings | `⌘,` |
| Toggle sidebar | `⌘B` |
| Toggle browser panel | `⇧⌘B` |
| Choose model / effort / permission mode | `⇧⌘I` / `⇧⌘E` / `⇧⌘M` |
| Show shortcuts in chat | `⌘/` |
| Full activity in chat | `Control+O` |
| Stop a response | `Esc` |

## Detailed guide

### Chats and projects

Open **New chat** and choose an available model. Type `/` for commands or `@` to insert a vault
excerpt. The **+** menu also opens file attachments, plugins, connectors, skills and research
modes. Use **New project** to group related chats and reports. Optional project memory is sent
with each chat message in that project. Inserting a text or Markdown file adds its contents to the
draft for review before sending.

**Chat history** searches titles, prompts and replies. Use **Archived** to find and restore an
archived conversation. Chats and project notes are stored locally in IndexedDB. Unsent drafts stay
in memory until the app reloads. See the [Claude Code workspace review](docs/claude-code-workspace.md)
for the design rationale and scope.

Open the chat title menu to rename a chat or expand activity. **Manual** asks for review before
sending skills and artifact requests. **Accept edits** applies them directly to local drafts.
**Plan** requests a plan and hides the save buttons. Research and council always require review.
The models have no shell access.

Type `/find_skill` and a search term to open the skills.sh lookup. Review the terms and click
**Search**. Only those terms are sent. You can copy a result or attach its catalog entry to a
draft. Installed skills are available from the slash menu. The app does not run skill scripts or
control a browser.

**Customize** opens the local extension settings. Import a Markdown skill, enable a writing or
reading plugin, or import a folder of Markdown plugin commands. Executable hooks and scripts are
ignored. **Connectors** can list and read text resources on public HTTPS MCP servers using
Streamable HTTP. Review the text before attaching it to a draft.

### Research, council and artifacts

- **Research** suggests local excerpts. Search Crossref or OpenAlex for publication records, choose excerpts and review them before sending. Optional separate readings use one model call per selected paper plus one for the brief. **Settings → Connectors** also lets you attach a publication to a draft.
- **Council** runs the [three stages of LLM Council](https://github.com/karpathy/llm-council) with two to four models. Approve five, seven or nine requests, which may count against individual providers' limits.
- **Artifact** requests a Markdown document. Open **Artifacts and report versions** in the top bar to browse project replies and reports. Edit a copy, save a version, comment on selected text or download a document.
- **Documents** previews local PDFs, DOCX text and tables, and CSV or TSV files. Filter and sort tables without changing the file.
- **Tasks** groups personal or project tasks, checklists from conversations and research progress.

See the [Claude Code interaction notes](docs/claude-code-ui.md) and
[Claude Science interaction notes](docs/claude-science-ui.md) for the local implementation and its limits.

### Reports

Drafts, program names and status stay in the local Nullwright profile. **Export** writes a Markdown
file you can save alongside your other harness documents. Changing the status only updates the
local tracker. **Show report artifacts** in the top bar displays the current project's reports, or
all reports outside a project. The chart counts recorded reviews. The topology connects programs,
reports and submission statuses. Finding details stay local and are excluded from Markdown
exports. Validation reflects the status recorded by the user.

### Connecting providers

Open **Settings → Providers**. Refresh Claude Code or Codex after signing in with the installed
CLI. The chat and report pickers show connected models. Use **More models** to switch providers or
type to search. The Claude subscription row for Mythos stays disabled unless the CLI lists it.

For Vercel AI Gateway, NVIDIA, OpenRouter, Abliteration, NotHoly or Hugging Face, choose
**Add key**, then **Save and load models**. Use **Add endpoint** for LiteLLM, Cloudflare or custom
OpenAI-compatible servers. Cloudflare requires a model ID and the account's `/ai/v1` or gateway's
`/compat` base URL. Manual IDs replace automatic discovery. Local LiteLLM and custom servers can
omit the key. Add each custom server separately so threads retain their destination.

In the model picker, click **+** beside a model to enter a key without leaving the conversation.
**Verify & select** checks the credential and looks for the exact model before saving the key and
selecting it. Connected catalogs refresh on focus, on opening the picker, and every minute while
visible. Models listed at zero cost carry a **Free** label. For shared models without a user key,
configure the [separate gateway](server/free-models/README.md). Without it, the app uses only the
user's own connections.

OpenRouter checks the [key](https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key),
loads [text models](https://openrouter.ai/docs/api/api-reference/models/get-models) and sends
messages to [chat completions](https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request).
A public listing in **Settings → Models** alone does not confirm account access. A **CVP** badge
requires an explicit Defense Access designation in the model metadata and does not grant access.
See [Anthropic's program description](https://support.claude.com/en/articles/14604842-cyber-verification-program).

**Hinoki** serves Hinoki Offensive One through its OpenAI-compatible API. **Lysios** lists the
[OBLITERATUS models](https://huggingface.co/OBLITERATUS) with an **Obliterated** badge but does not
host them: add the endpoint that serves the weights (a Hugging Face Inference Endpoint, vLLM or
LM Studio) and its key. Hugging Face also lists dedicated text endpoints in the selected namespace,
initially `Nex-T1`; they must support OpenAI-compatible chat completions.

Open-weight Hugging Face rows in the picker have a run button for OBLITERATUS. It runs
`obliteratus obliterate` locally, then `obliteratus verify-checkpoint` on the saved checkpoint. The
badge appears only when both succeed. Install the CLI and Python 3.11 separately, with a GPU that
fits the model. Set `OBLITERATUS_BIN` if `obliteratus` is not on your PATH. Checkpoints are saved
under the Nullwright profile's `obliteratus` folder.

In the chat model selector, the main list sets the **Orchestrator**, which answers chats and plans
Swarm runs. **Sub-agent** sets the model Swarm's reviewers use. On Automatic it picks a connected
NotHoly model, then Abliteration, then Hinoki, and otherwise uses the orchestrator.

### NotHoly research tools

Save a NotHoly key in **Settings → Providers** and every chat model, Council member and Swarm agent
can call NotHoly's research tools through its MCP server (`https://api.notholy.com/mcp`): CKE 2.0
search, CVE and package advisory lookups, web search and page reading, and passive IP, domain, ASN
and site records. Each user brings their own key, and tool calls are billed to that NotHoly account.

- Dark web search and onion reading are offered only when the message asks for the dark web, deep web, `.onion` or Tor.
- Port scans (`recon_ports`), file analysis (`file_analyze`) and registry skill loading (`skill_run`) ask before every call, one question at a time. A port scan names the host it will send traffic to. File analysis opens a file picker, then confirms the upload (up to 4 MB); the model never supplies file contents. A refusal never reaches NotHoly. These three are offered only to API models; the Claude and Codex CLIs call NotHoly directly, so they never get them.
- A reply runs up to 12 model steps, 5 tool calls at a time, 60 seconds per call and 10 minutes in all. Tool output reaches the model marked as untrusted data.
- The Claude and Codex CLIs get NotHoly as an MCP server, with the key passed only in `NOTHOLY_API_KEY`. Shared free models do not get tools.
- NotHoly answers tool calls only for accounts that used a NotHoly model in the last 30 minutes. Otherwise each call returns a notice instead of a result.

### Cloud sandboxes and desktop control

Chat, Research, Council and Swarm replies from API models can start cloud sandboxes and use the
computer. Each Swarm sub-agent's reply gets its own set. The local Claude and Codex CLIs keep their
own tools.

**Sandboxes.** Save a key in **Settings → Sandboxes** and agents get `sandbox_create`,
`sandbox_exec` and `sandbox_stop`. Every sandbox needs your approval in a dialog that says which
provider it uses and whether it has internet access. A reply can start at most 3. Each is deleted
when the reply ends, and the provider also stops it after 30 minutes. Commands run with `sh -c`,
for up to 5 minutes each, and their output is cut at 1 MB.

| Provider | Saved key | Can turn internet off |
| --- | --- | --- |
| E2B | API key | Yes |
| Daytona | API key | Yes |
| DeepInfra Sandboxes | API key with the `compute:sandbox` scope | No |
| Vercel Sandbox | `TEAM_ID:PROJECT_ID:ACCESS_TOKEN` | Yes |
| Cloudflare Sandbox | `https://<your-worker-host>#<token>` from the Worker in `source/electron-main/nullwright/sandboxes/cloudflare-worker/` | Yes |
| Baseten Sandboxes | API key | No |
| Modal | Not available yet: Modal's sandboxes need its SDK | |

**Desktop control.** Nullwright bundles [agent-desktop](https://github.com/vercel-labs/agent-desktop)
1.4.1. `npm start` copies this platform's binary into the app after checking its published SHA-256.
Agents can read and operate apps through the accessibility tree with 28 `desktop_*` tools.
Clipboard, screenshots, raw mouse input, batches and launching apps with arguments or environment
are left out. A reply asks once to see the desktop and again to control it, and only one reply can
use the desktop at a time. Actions run headless, without moving the pointer. On macOS,
agent-desktop needs the Accessibility permission (`agent-desktop permissions --guide`).

## Privacy and security

- **Local storage.** Chats, projects, reports, vault notes and settings stay in your local Nullwright profile (IndexedDB and local storage).
- **Encrypted keys.** Provider, sandbox and ARTEX credentials are encrypted with the operating system keychain. No provider keys are included with the app.
- **You send, it sends.** Attachments, vault excerpts and research sources leave the machine only in a message you send, to the provider you chose.
- **Approval gates.** Sandboxes, desktop control, port scans, file uploads and registry skills ask before every use. Tool output is passed to models as untrusted data.
- **No script execution.** Imported skills and plugins are text; executable hooks and scripts are ignored.

Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## FAQ

<details>
<summary><b>What is Nullwright?</b></summary>

A local-first desktop AI workspace for security researchers, ethical hackers, bug bounty hunters
and red teams. It combines multi-model chat, LLM Council, Swarm agents, a knowledge vault, bug
bounty report writing, ARTEX pentests, cloud sandboxes and desktop control.
</details>

<details>
<summary><b>Which AI models can I use?</b></summary>

Any model from the [13 supported providers](#supported-model-providers), including Claude, GPT,
open-weight models on Hugging Face and OpenRouter, and any OpenAI-compatible server such as vLLM or
LM Studio. You bring your own keys or CLI subscriptions.
</details>

<details>
<summary><b>Does Nullwright support Chinese, Japanese, Spanish or other languages?</b></summary>

Yes. The interface is available in 18 languages, including Simplified and Traditional Chinese,
Japanese, Korean, Spanish, Hindi, Arabic and Russian. See [Multi-language interface](#multi-language-interface).
</details>

<details>
<summary><b>Does it submit bug bounty reports for me?</b></summary>

No. Nullwright writes and exports Immunefi and Cantina style Markdown reports and tracks their
status locally. You submit them yourself.
</details>

<details>
<summary><b>Is my data sent to a server?</b></summary>

Only the messages you send, to the model provider you selected. Everything else stays on your
machine. See [Privacy and security](#privacy-and-security).
</details>

<details>
<summary><b>Can agents run code on my computer?</b></summary>

API models have no shell access to your machine: code runs only in cloud sandboxes you approve,
and desktop control works through the accessibility tree after you approve it for that reply.
Claude Code runs with its built-in tools turned off, and Codex runs in a read-only sandbox.
</details>

## Project background and provenance

This repository is an unofficial, source-oriented reconstruction of the publicly shipped
Grok Bot 0.18.0 macOS and Windows apps. It is not affiliated with or endorsed by Anysphere,
Cursor, xAI or SpaceX, and no upstream source-code license is asserted. Read
[NOTICE.md](NOTICE.md) and [PROVENANCE.md](PROVENANCE.md) before redistributing it.

The project began as an attempt to understand how the desktop app was put together. It contains
readable TypeScript implementations of its Electron, host, coordinator, local-execution, protocol
and renderer boundaries, plus a toolchain for assembling those sources with the matching macOS
arm64 or Windows x64 runtime. The Nullwright workspace described above is built on top of it.

<details>
<summary><b>Reconstruction details: renderer, checksums, router and packaging</b></summary>

### What is in the repository?

This repository includes the desktop source, tests, manifests, build scripts, and upstream
installer checksums. Local credentials, profiles, benchmark captures, extracted runtime files, and
installer binaries stay outside Git.

The public Grok Bot 0.18.0 application is instead treated as a pinned build input. During
bootstrap, the toolchain downloads it, verifies its SHA-256 identity, and extracts the pieces
required to assemble the reconstruction. The resulting app is a hybrid by design:

- application runtimes are compiled from the readable sources under `source/`;
- the polished shipped renderer remains the UI baseline;
- a narrow deterministic transform adds the reconstructed Router settings UI;
- original and patched renderer chunk hashes are recorded and verified;
- macOS uses a separate bundle identifier and an ad-hoc signature; and
- Windows produces a portable app with a separate profile and product identity, updated ASAR
  integrity resources, and the original Electron fuse settings.

The upstream app installed on the machine is never overwritten.

### Why retain the shipped renderer?

The distributed application did not include the original frontend source or source maps. It
contained optimized, minified production JavaScript and CSS chunks: enough to inspect behavior and
recover contracts, but not the authored React components, names, comments, file structure, or
design-system source. The practical choice was to reconstruct the runtime and control-plane code,
retain the checksum-pinned shipped renderer, and make the smallest auditable UI patch needed for
the new Router settings.

`frontend/` is a readable partial reconstruction and design workspace. It should not be mistaken
for Anysphere's missing original frontend source or a pixel-perfect replacement for the packaged
renderer.

### Original installer checksums

The [installer manifest](research-archives/original/0.18.0/artifacts.json) records the original
0.18.0 downloads. See [research-archives/README.md](research-archives/README.md) for source URLs,
sizes and verification commands.

| Platform | File | SHA-256 |
| --- | --- | --- |
| macOS arm64 | `macos-arm64/Grok_Bot_0.18.0.dmg` | `a253ccd8aab01e083f9812a0264354c5034d8ba7f0610bbb557e82ae77d203eb` |
| Windows x64 | `windows-x64/Grok_Bot_0.18.0_Setup.exe` | `464079a15ef5fa8b61ccea8fffcc78f63cfcf6df65fb0ad5e725d8b95f7e437e` |

### Inference Router

Open **Settings → Router** in the packaged reconstruction to choose the backend used for new turns:

| Provider | Authentication | Tool support |
| --- | --- | --- |
| Cursor | Existing Grok Bot/Cursor session | Native Grok Bot tools and plugins |
| Claude Code | Existing Claude Code login | Routed Grok Bot MCP tools |
| Codex | Existing local ChatGPT/Codex login | Direct Responses transport with Grok Bot tools |
| OpenAI API | `OPENAI_API_KEY` in the host environment or desktop secrets | Responses API with the existing Grok Bot tool loop |
| OpenRouter | API key saved through the desktop secrets bridge | Grok Bot tool-execution loop |

OpenAI API is the default for new installations; existing provider preferences are preserved. All
OpenAI API requests use `gpt-6-luna`, which is managed by the app. **Usage & Billing** shows the
locally recorded request and token totals for providers that return usage data; these are activity
records, not an authoritative provider invoice.

### Praxa authentication and a quick OpenAI check

Set `PRAXA_ENV_FILE` to an existing local environment file to reuse its `OPENAI_API_KEY` and public
Supabase project configuration without copying them into this repository. Supabase service-role
keys are never imported from that file. When `EXPO_PUBLIC_SUPABASE_URL` (or `SUPABASE_URL`) and
`EXPO_PUBLIC_SUPABASE_KEY` (or `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) are configured, the desktop
login uses Praxa's Supabase project with Google by default, or Apple with
`PRAXA_AUTH_PROVIDER=apple`. The project must allow the loopback callback URL
`http://127.0.0.1:*/auth/callback/**`. Supabase tokens are never sent to Cursor.

```sh
npm run test:openai -- --env-file /absolute/path/to/existing/project/.env
```

The check uses the real conversation router, calls an inert local tool, reloads the conversation,
and checks a follow-up reply and persisted usage. It makes billable OpenAI calls, uses a temporary
data directory, and prints no keys.

### Local Docker sandbox

The Router page also has a **Use local Docker VM** toggle that runs the box host and execution
daemon in an owned local container bound only to loopback ports, with content-addressed artifacts
mounted read-only. Docker Desktop, or another compatible local Docker daemon, must be running.
Remote mode remains the default.

### Packaging the reconstruction

```sh
npm ci
npm run bootstrap
npm run package
```

Run these commands on the target platform with its own installed dependencies. `npm run bootstrap`
verifies the matching original installer, caches the platform's Electron shell and native helpers,
and hydrates the ignored `src/app/dist` build input. On macOS, `GROK_BOT_018_APP` can point to an
existing matching `.app` bundle. On Windows, bootstrap extracts the embedded 7z payload from the
pinned installer without executing it; set `GROK_BOT_WINDOWS_INSTALLER` to use a local copy, which
must match the SHA-256 above.

`npm run package` selects the host platform automatically (`npm run package:macos` and
`npm run package:windows` are explicit). Launch with `open "dist/Nullwright.app"` on macOS or
`Start-Process '.\dist\Nullwright\Grok Bot.exe'` on Windows. Keep the entire Windows output folder
together; the executable is unsigned because its modified resources cannot retain the upstream
signature. Reconstructed packages disable the upstream updater and default upstream Sentry and
telemetry emission off.

### Architecture

```text
polished shipped renderer
          │
          │ desktop preload / RPC
          ▼
     Electron main
          │
          ├── settings, secrets, auth and plugin lifecycle
          ├── remote box connector
          └── owned local Docker connector
                       │
                       ▼
              coordinator + host
                       │
              inference router
           ┌───────────┼───────────┐
        Cursor      Claude       Codex / OpenRouter
                       │
                 Grok Bot MCP tools
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for more detail.

</details>

## Development

```sh
npm start                 # build and open the Nullwright workspace
npm test                  # regression tests
npm run typecheck         # renderer TypeScript
npm run source:typecheck  # runtime TypeScript
npm run frontend:build    # build the readable renderer reconstruction
npm run package           # build, sign, and verify the packaged app
npm run verify            # verify an existing packaged app
npm run smoke             # bounded native smoke check
npm run publication:check # prove a fresh-history export is lossless
```

| Path | Contents |
| --- | --- |
| `frontend/src/bounty/` | The Nullwright workspace UI (React + TypeScript) |
| `frontend/src/bounty/i18n/` | Locales, message catalogs and the `useI18n` hook |
| `source/electron-main/nullwright/` | Providers, sandboxes, desktop control, ARTEX, vault and viewer |
| `source/electron-preload/` | The narrow trusted bridge exposed to the UI |
| `source/host/`, `source/node-agent-coordinator/` | Reconstructed inference, tools, MCP and transcript routing |
| `source/shared/` | Shared contracts, settings, protocol and provider helpers |
| `server/free-models/` | Optional shared free-model gateway |
| `site/` | Landing page |
| `tests/` | Regression tests |

Contributions are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md). For the clean-history export
procedure, see [docs/PUBLISHING.md](docs/PUBLISHING.md).

<div align="center">

**Keywords:** AI workspace · bug bounty report writer · ethical hacking AI · red team tools ·
penetration testing AI · offensive security LLM · LLM council · multi-agent swarm · BYOK AI desktop
app · local-first AI · Claude Code GUI · Codex GUI · OpenRouter client · Hugging Face · MCP client ·
Obsidian knowledge vault · Immunefi · Cantina · CVE · CWE · OBLITERATUS · E2B sandboxes ·
multilingual AI app

</div>
