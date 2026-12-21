<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/martyn/Martyn-Dark.png">
    <img src="docs/assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

**A local-first AI desktop app for multi-model chat, linked notes, and Markdown reports.**

[Cloud workspace](https://app.martyn-ai.com/) · [Download](#download) · [Desktop demo](#desktop-demo) · [Features](#features) · [Model providers](#supported-model-providers) · [Quick start](#quick-start) · [FAQ](#faq)

[English](docs/i18n/README.en.md) · [Español](docs/i18n/README.es.md) · [Português (Brasil)](docs/i18n/README.pt-BR.md) · [Français](docs/i18n/README.fr.md) · [Italiano](docs/i18n/README.it.md) · [Deutsch](docs/i18n/README.de.md)<br>
[Русский](docs/i18n/README.ru.md) · [Türkçe](docs/i18n/README.tr.md) · [العربية](docs/i18n/README.ar.md) · [اردو](docs/i18n/README.ur.md) · [हिन्दी](docs/i18n/README.hi.md) · [বাংলা](docs/i18n/README.bn.md)<br>
[简体中文](docs/i18n/README.zh-CN.md) · [繁體中文](docs/i18n/README.zh-TW.md) · [日本語](docs/i18n/README.ja.md) · [한국어](docs/i18n/README.ko.md) · [Bahasa Indonesia](docs/i18n/README.id.md) · [Tiếng Việt](docs/i18n/README.vi.md)

</div>

Martyn brings Claude Code, OpenAI Codex, OpenRouter, and Hugging Face into one Electron workspace for macOS, Windows and Linux. Keep a conversation beside its source documents, compare model responses, and turn the result into an editable brief. Use an existing CLI login or bring your own API key (BYOK).

## Cloud workspace

Open [app.martyn-ai.com](https://app.martyn-ai.com/) to create an account. In this desktop source, choose **Cloud workspace** from the sidebar or the **Workspace tools** menu. Use the same email and password, or approve the desktop code in your browser. A project in this workspace can hold tasks, notes and downloadable Markdown reports.

## Download

The public installers below predate the Cloud workspace launcher. To run the integrated desktop app, use this checkout and the [quick start](#quick-start).

[Latest GitHub release](https://github.com/Eldergenix/Martyn/releases/latest) · [SHA-256 checksums](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt)

| Platform | Download |
| --- | --- |
| Mac with Apple silicon (M series) | [Disk image · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Mac with Intel processor | [Disk image · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [Installer](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

Open the disk image and drag Martyn into Applications on macOS. Run the installer on Windows.
On Linux, install the Debian package or mark the AppImage executable and open it.
Both Mac builds of Martyn 0.18.8 are signed with Developer ID and notarized by Apple. The Windows installer is unsigned and may trigger a warning.

When a newer stable release is available, click the download arrow beside **Settings**. Martyn verifies the installer and opens the Mac disk image or shows the file in your Windows or Linux file manager. Right-click the arrow to get a reminder in one hour.

Every download includes the full workspace: chat, projects, the knowledge graph, document panels,
bug bounty reports, **ARTEX** autonomous pentests, one-click **OBLITERATUS**, **NotHoly** research
and recon tools, agent **cloud sandboxes** and **desktop control**. Connect Claude Code, Codex,
OpenRouter, Hugging Face, NotHoly, Hinoki, Abliteration, Lysios, a supported AI gateway or a custom
endpoint with your own keys. No provider keys ship with the app.

Pin or fork threads, preview replies, review file changes and pull requests, and see token use and estimated costs where available.

Every sandbox, desktop session, port scan, file upload and ARTEX setup asks for your approval first.
Only test systems you own or are authorized to test.

**Building from source?** Check the [requirements](#requirements) first. The build depends on two local Praxa SDKs that aren’t included in this repository.

## Desktop demo

https://github.com/user-attachments/assets/93902348-d516-42e2-909f-886dc90e294d

[Watch with chapters and transcript](https://martyn-ai.com/) · [Download the MP4](docs/assets/martyn/martyn-tour.mp4?raw=true) · 53 seconds

**Where did shade make the biggest difference at noon?** Follow a sample urban heat study from a set of linked notes to a table of readings and a short field brief. The tour uses illustrative replies and sample data. No live model calls were used to create it.

| Time | In the tour |
| --- | --- |
| 0:04 | Compare sign-in options, API gateways, and model filters. |
| 0:18 | Open research commands and explore the knowledge graph. |
| 0:27 | Revisit a project chat and check the answer against a CSV. |
| 0:36 | Split the side panel between a table and a checklist, then review a Markdown draft. |
| 0:45 | See the interface in five languages, including right-to-left Arabic. |

## Features

| Feature | What you can do |
| --- | --- |
| **Multi-model chat** | Switch models in a thread, choose reasoning effort where available, and reuse selected text from notes. |
| **Projects and history** | Group conversations and reports, add project memory, pin a thread, search earlier replies, and restore archived chats. |
| **Model comparison** | Filter by context window, price, or provider. Compare several responses with [LLM Council](https://github.com/karpathy/llm-council) and read the synthesis. |
| **Literature search** | Find publications through Crossref and OpenAlex. Review sources before adding excerpts to a conversation. |
| **Knowledge graph** | Import an Obsidian vault, Markdown files, or a public GitHub repository. Follow `[[wiki links]]` and backlinks between notes. |
| **Document viewer** | Read PDFs and DOCX files, filter CSV and TSV tables, or open a browser tab alongside chat. |
| **Tabs and tasks** | Split panes, detach tabs into separate windows, and reopen a conversation with its layout and checklists. |
| **Artifacts and reports** | Edit and version Markdown, inspect charts, track report drafts, and export a document for review. |
| **Extensions** | Use slash commands, Markdown skills, plugins, and Model Context Protocol (MCP) resource connectors. |
| **Bug bounty reports** | Write Immunefi and Cantina reports with severity, CVE, CWE and PoC fields. Track findings by severity in the **Bugs found** menu as a reply streams. |
| **ARTEX pentests** | Install [ARTEX](https://github.com/BaaRai/ARTEX) in Docker or connect a server, then run evidence-backed autonomous pentests, retests, coverage and attack-surface views from the sidebar. A Nullwright-installed ARTEX always runs agent commands in its per-task sandbox (it is stopped if the sandbox is off), and every test tells ARTEX never to run code or files taken from the target. |
| **Security model providers** | Chat with NotHoly, Hinoki Offensive One, Abliteration and Lysios models. NotHoly adds CVE, advisory, web and passive recon tools to every model. |
| **OBLITERATUS** | Run [OBLITERATUS](https://github.com/elder-plinius/OBLITERATUS) on an open-weight model from the model picker. Verified models get an **Obliterated** badge. |
| **Orchestrator and sub-agents** | Pick the model that plans and the one Swarm sub-agents use. Automatic prefers Hinoki Offensive One, then NotHoly Vector Flash 1214, Shade and Pulse. |
| **Cloud sandboxes and desktop control** | Let agents run code in throwaway E2B, Daytona, DeepInfra, Vercel, Cloudflare or Baseten sandboxes, and operate desktop apps with agent-desktop, after you approve. |
| **Appearance and language** | Choose light, dark, or system appearance and switch among [18 interface languages](#multi-language-interface). |

[Keyboard shortcuts](#keyboard-shortcuts) · [Detailed guide](#detailed-guide) · [Privacy and security](#privacy-and-security) · [Development](#development) · [Provenance](#project-background-and-provenance)

## Supported model providers

Open **Settings → Providers** to manage accounts. **Settings → Models** lets you search by model name, ID, or provider and choose what appears in the chat picker. Catalog entries, access, prices, and context limits vary by account.

| Account type | Providers and connections |
| --- | --- |
| CLI subscriptions | Claude Code and OpenAI Codex with ChatGPT login |
| Model catalogs | OpenRouter and Hugging Face |
| AI gateways | Vercel AI Gateway, Cloudflare AI Gateway, and LiteLLM |
| Additional providers | NVIDIA, Abliteration, Hinoki, Lysios, and NotHoly |
| Custom endpoint | An OpenAI-compatible server, including local setups such as LM Studio or vLLM |

**Local-first storage.** Project history, reports, and vault notes are saved on your computer. Requests to remote models can include conversation history, project memory, and selected excerpts. Other online features contact their respective services. See [Privacy and security](#privacy-and-security).

## Screenshots

| Project chat with a table and tasks | Markdown artifact preview |
| :---: | :---: |
| ![Project conversation beside the CSV reader and task list in two stacked panes](docs/assets/martyn/tour-panels.png) | ![Versioned field brief open next to its conversation](docs/assets/martyn/tour-brief.png) |

<details>
<summary><b>Provider settings and model library</b></summary>

![Model accounts in the dark theme](docs/assets/martyn/providers-dark.png)

![Model library with search, pricing, and context filters](docs/assets/nullwright/models-dark.png)

</details>

## Multi-language interface

Martyn follows your system language on first launch and can be changed anytime in
**Settings → Language**. Arabic and Urdu use right-to-left layouts.

| README | Code | README | Code | README | Code |
| --- | --- | --- | --- | --- | --- |
| [English](docs/i18n/README.en.md) | `en` | [Русский](docs/i18n/README.ru.md) | `ru` | [简体中文](docs/i18n/README.zh-CN.md) | `zh-CN` |
| [Español](docs/i18n/README.es.md) | `es` | [Türkçe](docs/i18n/README.tr.md) | `tr` | [繁體中文](docs/i18n/README.zh-TW.md) | `zh-TW` |
| [Português (Brasil)](docs/i18n/README.pt-BR.md) | `pt-BR` | [العربية](docs/i18n/README.ar.md) | `ar` | [日本語](docs/i18n/README.ja.md) | `ja` |
| [Français](docs/i18n/README.fr.md) | `fr` | [اردو](docs/i18n/README.ur.md) | `ur` | [한국어](docs/i18n/README.ko.md) | `ko` |
| [Italiano](docs/i18n/README.it.md) | `it` | [हिन्दी](docs/i18n/README.hi.md) | `hi` | [Bahasa Indonesia](docs/i18n/README.id.md) | `id` |
| [Deutsch](docs/i18n/README.de.md) | `de` | [বাংলা](docs/i18n/README.bn.md) | `bn` | [Tiếng Việt](docs/i18n/README.vi.md) | `vi` |

<table>
<tr>
<td width="33%"><img alt="Martyn home in Simplified Chinese" src="docs/assets/nullwright/lang-home-zh-CN.png"><br><sub>简体中文</sub></td>
<td width="33%"><img alt="Martyn home in Japanese" src="docs/assets/nullwright/lang-home-ja.png"><br><sub>日本語</sub></td>
<td width="33%"><img alt="Martyn home in Spanish" src="docs/assets/nullwright/lang-home-es.png"><br><sub>Español</sub></td>
</tr>
<tr>
<td width="33%"><img alt="Martyn home in Hindi" src="docs/assets/nullwright/lang-home-hi.png"><br><sub>हिन्दी</sub></td>
<td width="33%"><img alt="Martyn home in Arabic with a mirrored right-to-left layout" src="docs/assets/nullwright/lang-home-ar.png"><br><sub>العربية (RTL)</sub></td>
<td width="33%"><img alt="Settings Language page in Japanese" src="docs/assets/nullwright/lang-settings-ja.png"><br><sub>Settings → Language</sub></td>
</tr>
</table>

**Adding or improving a language.** Update the matching [desktop README](docs/i18n/) and its language links. Strings live in
[`frontend/src/bounty/i18n/messages/`](frontend/src/bounty/i18n/messages/). `en.ts` is the
source catalog; every other locale must translate every key and keep `{placeholders}` intact.
Register a new locale in [`locales.ts`](frontend/src/bounty/i18n/locales.ts) and
[`catalogs.ts`](frontend/src/bounty/i18n/catalogs.ts), then run `node --test tests/i18n.test.mjs`,
which fails on missing keys, unknown keys, broken placeholders or untranslated catalogs.
The workspace chrome, chat, composer, history and settings shell are translated; provider
status text from the main process, feature panels such as the vault and model library, and
model output are still English.

## Quick start

### Requirements

- macOS on Apple Silicon or Windows x64
- Node.js 26.5 or later in the 26.x line
- Xcode Command Line Tools on macOS; Visual Studio C++ build tools and Python for native parser
  compilation on Windows
- Docker Desktop (optional: ARTEX and the local sandbox)
- Claude Code or Codex CLI (optional: subscription models)

The package manifest uses two local SDK dependencies. Install their dependencies and build the
platform SDK before running `npm ci`. The paths are relative to the Martyn checkout; a GitHub
clone alone does not include them.

| Package | Expected directory |
| --- | --- |
| `@praxa/agent-sdk` | `../../development/praxa-ai-IOS/packages/agent-sdk` |
| `@praxa/sdk` | `../../development/praxa-agent-platform/packages/sdk` |

```sh
git clone https://github.com/Eldergenix/Martyn.git
cd Martyn
npm ci
npm start
```

`npm start` builds the workspace and opens it in Electron. Open **Settings → Providers** and sign
in with the Claude Code or Codex CLI, or add a compatible provider key.

For packaging details, see [Packaging the reconstruction](#packaging-the-reconstruction).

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

Type `/find_skill` and a search term to open the skills.sh lookup. Review the terms and click
**Search**. Only those terms are sent. You can copy a result or attach its catalog entry to a
draft. Installed skills are available from the slash menu. Imported skill scripts are ignored.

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

Drafts, program names and status stay in the local Martyn profile. **Export** writes a Markdown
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
under the Martyn profile's `obliteratus` folder.

The selector inside the chat box picks the mode: **Default** (one reply), **Council**, **Swarm** or
**Research**. The model selector sits in the row below the chat box. Its main list sets the
**Orchestrator**, which answers chats and plans Swarm runs. **Sub-agent** sets the model Swarm's
reviewers use. On Automatic it picks the first connected model of Hinoki Offensive One, NotHoly
Vector Flash 1214, NotHoly Shade and NotHoly Pulse. Without those it tries any other NotHoly model,
then Abliteration, and otherwise uses the orchestrator. NotHoly's Vector Flash 1017 is deprecated
and no longer listed.

Model ranks combine BenchLM's overall leaderboard with two security boards:
[Bug Hunt Bench](https://bughunt.productcompass.pm/) (planted bugs fixed out of 105, best published
run per model) and BenchLM's
[Binary Exploitation Benchmark](https://benchlm.ai/benchmarks/binaryexploitationhijacks)
(lab-reported control-flow hijacks). Models on those boards but missing from the leaderboard are
listed too. Choose **Bug Hunt Bench** under Benchmark category in the model library to sort or
filter by it.

### NotHoly research tools

Save a NotHoly key in **Settings → Providers** and every chat model, Council member and Swarm agent
can call NotHoly's research tools through its MCP server (`https://api.notholy.com/mcp`): CKE 2.0
search, CVE and package advisory lookups, web search and page reading, and passive IP, domain, ASN
and site records. Each user brings their own key, and tool calls are billed to that NotHoly account.

- Dark web search and onion reading are offered only when the message asks for the dark web, deep web, `.onion` or Tor.
- Port scans (`recon_ports`), file analysis (`file_analyze`) and registry skill loading (`skill_run`) ask before every call, one question at a time. A port scan names the host it will send traffic to. File analysis opens a file picker, then confirms the upload (up to 4 MB); the model never supplies file contents. A refusal never reaches NotHoly. These three are offered only to API models; the Claude and Codex CLIs call NotHoly directly, so they never get them.
- A reply runs up to 12 model steps, 5 tool calls at a time, 60 seconds per call and 10 minutes in all. Tool output reaches the model marked as untrusted data.
- If a chat reply that used tools fails or is stopped, **Resume with N saved tool rounds** appears under it. Resuming replays the finished rounds without running them again, so nothing asks for approval twice and no second pentest starts. The saved rounds are kept for a day, only for the same model and message, in a file only your account can read.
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

**Desktop control.** Martyn bundles [agent-desktop](https://github.com/vercel-labs/agent-desktop)
1.4.1. `npm start` copies this platform's binary into the app after checking its published SHA-256.
Agents can read and operate apps through the accessibility tree with 28 `desktop_*` tools.
Clipboard, screenshots, raw mouse input, batches and launching apps with arguments or environment
are left out. A reply asks once to see the desktop and again to control it, and only one reply can
use the desktop at a time. Actions run headless, without moving the pointer. On macOS,
agent-desktop needs the Accessibility permission (`agent-desktop permissions --guide`).

### Monitors

Watch a web page, a public GitHub repository or a folder on this computer, and say what to do when it changes. There are two ways:

- **In Settings → Monitors**, enter the URL, repository or folder, the instruction and the interval, then choose **Start monitoring**. Each change starts a reply in the monitor's own chat, created at the first change with the model selected in the chat box.
- **In chat**, ask an agent, for example: "Watch github.com/owner/repo and flag any commit that touches authentication." The agent calls `monitor_create`, and you approve it in a dialog that shows the target, how often it is checked and the instruction. Changes reply in that chat.

- **Web pages** are checked every 5 minutes or more, with conditional requests. The change summary lists the lines added and removed.
- **GitHub repositories** are checked every 15 minutes or more, with public, unauthenticated API requests. The summary lists new commits on the default branch, new releases, and issues or pull requests opened or updated.
- **Folders** react to file changes (ignoring `.git`, `node_modules` and build output). The summary lists the changed files. Nullwright never runs git or any other program in a watched folder.

When something changes, Nullwright shows a notification and starts a reply in the chat that created the monitor, with the instruction and the change summary. The summary is marked as outside data, and the model is told never to follow instructions inside it. A chat wakes at most once per interval; changes in between are combined into the next wake-up. If the chat is busy, the wake-up waits. If the chat was deleted or its model is disconnected, the monitor is paused with the reason.

Each monitor shows the site's favicon, or the repository owner's GitHub avatar, fetched with the same private-address checks as the monitor. Monitors run only while Nullwright is open. Manage them in **Settings → Monitors** (check now, pause, resume, delete). The built-in `/monitor` skill guides an agent through setting one up. Monitor tools need an API model; CLI subscriptions don't get them.

### Findings

The **Findings** page (sidebar, or a side panel tab) scans code and apps for vulnerabilities and keeps what it finds. It has five tabs: Overview, Repositories, Scans, Findings and Fixes.

- **Targets:** public GitHub repositories, public GitLab projects, web app URLs and folders on this computer. Private repositories aren't supported yet.
- **Scans:** choose **New scan**, a target and an API model (OpenRouter, NotHoly, Hinoki, Lysios and similar; Claude Code and Codex subscriptions can't use these tools). The model maps how the target can be attacked, validates each candidate and records it as a finding. Built-in checks run alongside it: committed secrets for code, response headers and cookies for web apps. Each scan's reply opens in a chat of its own; web app scans send ordinary GET requests to the app's own pages only.
- **Findings:** the same issue reported again adds an observation instead of a duplicate, and a finding marked fixed that turns up again is reopened. Change status and owner, add notes, or ask about it in chat.
- **Fixes:** **Generate fix** asks a model for a patch, which Nullwright checks against the current files before you see it. Review the diff, then copy or save it; for a folder you can apply it directly after a confirmation. Agents can propose fixes but never apply them.
- **Agents:** every API model gets the `security_` tools and a built-in `/security-scan` skill, so you can also ask in chat. Starting a scan from chat asks for approval first.
- **Lean checks:** with Docker Desktop installed, API models also get `lean_test` and `lean_check` and a built-in `/formal-check` skill. The agent models the small piece of logic a finding depends on in Lean 4, then searches random inputs for a counterexample (Plausible) or proves a property. The result is recorded on the finding: **Counterexample found**, **No counterexample**, **Inconclusive**, **Proven** or **Not proven**, with the Lean file so anyone can run it again. A result covers the Lean model, not the code itself, and "no counterexample" is evidence rather than proof. The first check asks to install the checker: a local Docker image with Lean 4.37.0 and Plausible, built from pinned, hash-checked downloads (about 660 MB to download, 3 GB on disk, 5 GB free needed to build). Each check runs in a fresh container with no network, no access to your files, a read-only filesystem and CPU, memory and time limits.

Everything is stored on this computer in `security.json` in Nullwright's data folder.

## Privacy and security

- **Local storage.** Chats, projects, reports, vault notes and settings stay in your local Martyn profile (IndexedDB and local storage).
- **Encrypted keys.** Provider, sandbox and ARTEX credentials are encrypted with the operating system keychain. No provider keys are included with the app.
- **Remote requests.** A model request can include recent turns, project memory, attachments, and excerpts. Catalog refreshes, literature searches, and remote connectors also make network requests. Check the destination before sharing private material.
- **Permissions.** Review saved approvals in **Settings → Permissions**. A remembered choice can apply to future requests.
- **No script execution.** Imported skills and plugins are text; executable hooks and scripts are ignored.

Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## FAQ

<details>
<summary><b>What is Martyn?</b></summary>

Martyn is an Electron and TypeScript desktop app for chat, research, and writing. A project can hold conversations, shared notes, and reports. You can keep a document open beside a thread while you work.
</details>

<details>
<summary><b>Which AI models can I use?</b></summary>

Choose from the models returned by your [connected accounts](#supported-model-providers). A model appearing in a public catalog doesn’t guarantee access through your account.
</details>

<details>
<summary><b>Does Martyn support Chinese, Japanese, Spanish or other languages?</b></summary>

Yes. The interface is available in 18 languages, including Simplified and Traditional Chinese,
Japanese, Korean, Spanish, Hindi, Arabic and Russian. See [Multi-language interface](#multi-language-interface).
</details>

<details>
<summary><b>Does it submit bug bounty reports for me?</b></summary>

No. Martyn writes and exports Immunefi and Cantina style Markdown reports and tracks their
status locally. You submit them yourself.
</details>

<details>
<summary><b>Is my data sent to a server?</b></summary>

Yes, when you use online features. Chat requests can include recent conversation history and project context. Catalog updates and research tools also contact remote services. See [Privacy and security](#privacy-and-security).
</details>

<details>
<summary><b>Can agents run code on my computer?</b></summary>

Not directly. API models have no shell on your computer: code runs only in cloud sandboxes you
approve, and desktop control works through the accessibility tree after you approve it for that
reply. Claude Code runs with its built-in tools turned off, and Codex runs in a read-only sandbox.
</details>

## Project background and provenance

This repository is an unofficial, source-oriented reconstruction of the publicly shipped
Grok Bot 0.18.0 macOS and Windows apps. It is not affiliated with or endorsed by Anysphere,
Cursor, xAI or SpaceX, and no upstream source-code license is asserted. Read
[NOTICE.md](NOTICE.md) and [PROVENANCE.md](PROVENANCE.md) before redistributing it.

The project began as an attempt to understand how the desktop app was put together. It contains
readable TypeScript implementations of its Electron, host, coordinator, local-execution, protocol
and renderer boundaries, plus a toolchain for assembling those sources with the matching macOS
arm64 or Windows x64 runtime. The Martyn workspace described above is built on top of it.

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
`npm run package:windows` are explicit). Launch the resulting app from the generated platform directory. Keep the entire Windows output folder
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
npm start                 # build and open the Martyn workspace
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
| `frontend/src/bounty/` | The Martyn workspace UI (React + TypeScript) |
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
