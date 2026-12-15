# Nullwright

Nullwright is a desktop assistant for macOS and Windows. This source fork
keeps the Praxa account, SDK, and connector integrations. See
[Requirements](#requirements) for the two local SDK dependencies.

## Desktop screenshots

Nullwright on macOS with a sample workspace. The screenshots follow your GitHub theme.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/desktop/home-dark.png">
  <img alt="Nullwright Home with the task composer, suggested prompts, agents, and recent chats" src="docs/assets/desktop/home-light.png" width="100%">
</picture>

| Agents | Space | Calendar |
| :---: | :---: | :---: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/desktop/agents-dark.png"><img alt="Five agents with descriptions, activity filters, and controls to set up or chat with each agent" src="docs/assets/desktop/agents-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/desktop/space-dark.png"><img alt="Winter collection project page with creative direction and a launch checklist" src="docs/assets/desktop/space-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/desktop/calendar-dark.png"><img alt="Monthly calendar with color-coded studio, editorial, personal, and event schedules" src="docs/assets/desktop/calendar-light.png"></picture> |
| [Light](docs/assets/desktop/agents-light.png) · [Dark](docs/assets/desktop/agents-dark.png) | [Light](docs/assets/desktop/space-light.png) · [Dark](docs/assets/desktop/space-dark.png) | [Light](docs/assets/desktop/calendar-light.png) · [Dark](docs/assets/desktop/calendar-dark.png) |

## Project background

This repository is an unofficial, source-oriented reconstruction of the
publicly shipped Grok Bot 0.18.0 macOS and Windows apps.

The project began as an attempt to understand how the desktop app was put
together. It now contains readable TypeScript implementations of its Electron,
host, coordinator, local-execution, protocol, and renderer boundaries, plus a
toolchain for assembling those sources with the matching macOS arm64 or
Windows x64 runtime.

It also adds a few practical experiments:

- an inference router for Cursor, Claude Code, Codex, and OpenRouter;
- Grok Bot plugin/MCP tools across the routed providers;
- local usage tracking for routed inference;
- an optional local Docker sandbox in place of the remote box; and
- a reconstructed settings surface integrated into the polished shipped UI.

This is a hacking and research project, not Anysphere's original monorepo and
not an official Grok Bot release. Names and module boundaries inferred from a
compiled application may differ from the original source.

## What is in the repository?

This repository includes the desktop source, tests, manifests, build scripts,
and upstream installer checksums. Local credentials, profiles, benchmark
captures, extracted runtime files, and installer binaries stay outside Git.

The public Grok Bot 0.18.0 application is instead treated as a pinned build
input. During bootstrap, the toolchain downloads it, verifies its SHA-256
identity, and extracts the pieces required to assemble the reconstruction.

The resulting app is a hybrid by design:

- application runtimes are compiled from the readable sources under `source/`;
- the polished shipped renderer remains the UI baseline;
- a narrow deterministic transform adds the reconstructed Router settings UI;
- original and patched renderer chunk hashes are recorded and verified; and
- macOS uses a separate bundle identifier and an ad-hoc signature;
- Windows produces a portable app with a separate profile and product identity,
  updated ASAR integrity resources, and the original Electron fuse settings.

The upstream app installed on the machine is never overwritten.

### Why retain the shipped renderer?

The distributed application did not include the original frontend source or
source maps. It contained optimized, minified production JavaScript and CSS
chunks: enough to inspect behavior and recover contracts, but not the authored
React components, names, comments, file structure, or design-system source.

Recreating the complete frontend with the same polish and behavior would have
been a separate, much larger reverse-engineering project. It was not a realistic
goal for a weekend build. The practical choice was therefore to reconstruct the
runtime and control-plane code, retain the checksum-pinned shipped renderer,
and make the smallest auditable UI patch needed for the new Router settings.

`frontend/` is a readable partial reconstruction and design workspace. It is
useful for understanding UI contracts and experimenting with clean components,
but it should not be mistaken for Anysphere's missing original frontend source
or a pixel-perfect replacement for the packaged renderer.

## Original installer checksums

The [installer manifest](research-archives/original/0.18.0/artifacts.json)
records the original 0.18.0 downloads. The upstream Git LFS archive described
in [NOTICE.md](NOTICE.md) and [PROVENANCE.md](PROVENANCE.md) is separate from
this fork.

| Platform | File | SHA-256 |
| --- | --- | --- |
| macOS arm64 | `macos-arm64/Grok_Bot_0.18.0.dmg` | `a253ccd8aab01e083f9812a0264354c5034d8ba7f0610bbb557e82ae77d203eb` |
| Windows x64 | `windows-x64/Grok_Bot_0.18.0_Setup.exe` | `464079a15ef5fa8b61ccea8fffcc78f63cfcf6df65fb0ad5e725d8b95f7e437e` |

See [research-archives/README.md](research-archives/README.md) for source URLs,
sizes, verification commands, and the machine-readable artifact manifest.

## Current features

### Inference Router

Open **Settings → Router** to choose the backend used for new turns:

| Provider | Authentication | Tool support |
| --- | --- | --- |
| Cursor | Existing Grok Bot/Cursor session | Native Grok Bot tools and plugins |
| Claude Code | Existing Claude Code login | Routed Grok Bot MCP tools |
| Codex | Existing local ChatGPT/Codex login | Direct Responses transport with Grok Bot tools |
| OpenAI API | `OPENAI_API_KEY` in the host environment or desktop secrets | Responses API with the existing Grok Bot tool loop |
| OpenRouter | API key saved through the desktop secrets bridge | Grok Bot tool-execution loop |

OpenAI API is the default for new installations; existing provider preferences
are preserved. All OpenAI API requests use `gpt-6-luna`. This model is managed
by the app; saved preferences and environment variables cannot override it.
Claude Code and Codex do not require separate API keys
when their local clients are already authenticated. The application preserves
streaming responses, thinking state, reactions, rich plugin mentions, and MCP
tool execution across routed conversations.

**Usage & Billing** shows the locally recorded request and token totals for
providers that return usage data. These figures are activity records, not an
authoritative provider invoice.

### Praxa authentication and a quick OpenAI check

Set `PRAXA_ENV_FILE` to an existing local environment file to reuse its
`OPENAI_API_KEY` and public Supabase project configuration without copying them
into this repository. The host reads only the integration's selected variables;
Supabase service-role keys are never imported from that file by this integration.

When `EXPO_PUBLIC_SUPABASE_URL` (or `SUPABASE_URL`) and
`EXPO_PUBLIC_SUPABASE_KEY` (or `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) are
configured, the existing desktop login action uses Praxa's Supabase project.
The browser flow uses Google by default, or Apple with `PRAXA_AUTH_PROVIDER=apple`.
Login sessions use a separate encrypted, project-scoped store. The project must
allow the loopback callback URL used by the desktop login:
`http://127.0.0.1:*/auth/callback/**`. Redirect allowlisting must be configured
in the Supabase project; the integration does not change project settings.

Supabase tokens are never sent to Cursor. Cursor cloud entitlements, hosted
computers, and Cursor-owned connectors still require their own backend support;
a Supabase identity alone does not grant those permissions. This integration
does not convert the desktop shell into a hosted, multi-user SaaS service.

Run the bounded live provider check with an existing key:

```sh
npm run test:openai -- --env-file /absolute/path/to/existing/project/.env
```

The check uses the real conversation router, calls an inert local tool, reloads
the conversation, and checks a follow-up reply and persisted usage. It makes
billable OpenAI calls, uses a temporary data directory, and prints no keys. It
does not claim a live Supabase user login, native UI, or cloud-tool check.

### Local Docker sandbox

The Router page also has a **Use local Docker VM** toggle. When enabled, Grok
Bot runs its box host and execution daemon in an owned local container instead
of connecting to the remote sandbox.

The container:

- is bound only to loopback ports;
- mounts content-addressed host and daemon artifacts read-only;
- reuses the user's existing provider authentication where needed;
- is validated before the coordinator connects; and
- is stopped or replaced through the same settings lifecycle.

Docker Desktop, or another compatible local Docker daemon, must be running.
Remote mode remains the default.

## Requirements

- macOS on Apple Silicon or Windows x64
- Node.js 26.5.x
- Xcode Command Line Tools on macOS; Visual Studio C++ build tools and Python
  for native parser compilation on Windows
- Docker Desktop (optional, only for the local sandbox)
- local Claude Code or Codex authentication for those router choices

The package manifest uses two local dependencies. Install their dependencies
and build the platform SDK before running `npm ci`. The paths below are
relative to the Nullwright checkout. A GitHub clone alone does not include
these SDKs.

| Package | Expected directory |
| --- | --- |
| `@praxa/agent-sdk` | `../../development/praxa-ai-IOS/packages/agent-sdk` |
| `@praxa/sdk` | `../../development/praxa-agent-platform/packages/sdk` |

## Quick start

```sh
git clone https://github.com/Eldergenix/Nullwright.git
cd Nullwright
npm ci
npm run bootstrap
npm run package
```

Run these commands on the target platform with its own installed dependencies.
The retained native artifacts support macOS arm64 and Windows x64; copying
`node_modules` or native build caches between platforms is unsupported.

`npm run bootstrap` verifies the matching original installer, caches the
platform's Electron shell and native helpers, and hydrates the ignored
`src/app/dist` build input. On macOS, `GROK_BOT_018_APP` can point to an existing
matching `.app` bundle. On Windows, bootstrap extracts the embedded 7z payload
from the pinned installer without executing the installer. Its ASAR identity is
recorded from that verified payload and checked again when reused.

`npm run package` selects the host platform automatically. Explicit commands
are `npm run package:macos` and `npm run package:windows`. Both compile the same
reconstructed source UI and runtime with platform-matched native dependencies.

On macOS, launch the generated app:

```sh
open "dist/Nullwright.app"
```

On Windows, launch the generated portable app from PowerShell:

```powershell
Start-Process '.\dist\Nullwright\Grok Bot.exe'
```

Keep the entire Windows output folder together. The reconstructed executable
is unsigned because its modified resources cannot retain the upstream
signature. It uses `%APPDATA%\Grok Bot 0.18 Reconstructed` by default; an explicit
`SAND_USER_DATA_DIR` continues to override that profile. The development UI
launcher (`npm run start:praxa-ui`) supports both platforms and uses an isolated
local profile unless the selected app or environment supplies one.

To use a local copy of the pinned Windows installer, set its path before bootstrap.

```powershell
$env:GROK_BOT_WINDOWS_INSTALLER = 'C:\Downloads\Grok_Bot_0.18.0_Setup.exe'
npm run bootstrap
```

The installer must match the SHA-256 listed above. An existing Windows app
directory can instead be selected with `GROK_BOT_018_APP`, together with an
explicit `GROK_BOT_WINDOWS_ASAR_SHA256` pin for its `resources\app.asar`.

Windows provider discovery recognizes native executables and npm CLI shims.
1Password uses verified `op.exe` publishers and a Windows launch adapter. The
Computer sandbox remains Linux, including when hosted by Docker Desktop on
Windows; Windows local shell execution does not claim filesystem sandboxing.

Reconstructed packages disable the upstream updater at the packaging boundary
and default upstream Sentry and telemetry emission off. Explicitly supplied
environment configuration is still respected.

## Architecture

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

The main source areas are:

- `source/electron-main/` — desktop lifecycle, settings, auth, box connectors,
  coordinator ownership, and RPC handlers;
- `source/electron-preload/` — the narrow trusted bridge exposed to the UI;
- `source/host/` — inference, tools, MCP, settings, and turn execution;
- `source/node-agent-coordinator/` — transcript routing, streaming activity,
  reactions, and the routed MCP bridge;
- `source/shared/` — shared contracts, settings, protocol, and provider helpers;
- `frontend/` — readable React/TypeScript renderer reconstruction and design
  workspace;
- `scripts/` — bootstrap, compilation, renderer patching, packaging, signing,
  and verification; and
- `tests/` — publication and router regressions.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for more detail.

## Development commands

```sh
npm test                  # focused regression tests
npm run typecheck         # renderer TypeScript
npm run source:typecheck  # runtime TypeScript
npm run frontend:build    # build the readable renderer reconstruction
npm run package           # build, sign, and verify the macOS app
npm run verify            # verify an existing packaged app
npm run smoke             # bounded native smoke check
npm run publication:check # prove a fresh-history export is lossless
```

Generated directories including `.cache`, `.build`, `dist`, `src/app/dist`,
`recovered`, `recovery`, and local probe roots are ignored.

## Project status

The app launches and the core reconstructed flows are usable, including routed
inference, connected plugins, and the local Docker sandbox. This is still an
experimental reconstruction: it targets one pinned macOS/arm64 release, depends
on external provider sessions, and does not promise compatibility with future
Grok Bot versions.

For changes, read [CONTRIBUTING.md](CONTRIBUTING.md). For the clean-history
export procedure, see [docs/PUBLISHING.md](docs/PUBLISHING.md). Technical
provenance and retained upstream boundaries are described in
[PROVENANCE.md](PROVENANCE.md) and [NOTICE.md](NOTICE.md).
