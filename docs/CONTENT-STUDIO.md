# Content Studio

Studio lives in the desktop navigation and uses the existing Cursor components,
typography, colors, and window materials. Its native service is shared by the page
and the bot tools; there is no second generation implementation in chat.

## Higgsfield setup

The project uses TypeScript, npm, the official `@higgsfield/client` SDK, and
`dotenv` for local environment parsing. Enter your key **locally** in the project
root's `.env.local`:

```dotenv
HF_CREDENTIALS=your-key-id:your-key-secret
```

Never paste the real value into chat or commit it. `.env.local` is ignored. The
native Studio service reads it at runtime without copying it into the renderer,
bot environment, logs, or saved jobs. An explicitly supplied `HF_CREDENTIALS`
runtime environment variable takes precedence. In the local preview,
`npm run start:praxa-ui` supplies the file's path to the native process; saving a
key and refreshing Studio updates its connection status without another build.

Run the requested **billable** SDK example with:

```sh
npm run higgsfield:example
```

`examples/higgsfield/index.ts` uses the official SDK's `subscribe` method with
`bytedance/seedance-2.5/text-to-video`, prompt `A cinematic scene at sunset`,
duration 5, resolution 720p, and aspect ratio 16:9. It prints a video URL only
after a completed response with a valid HTTPS video URL. Failed, canceled, and
moderated requests exit without claiming success. Network uncertainty preserves
the original request instead of creating another billable submission.

The installed SDK 0.2.6 automatic poller does not recognize canceled requests as
terminal. The example therefore uses `subscribe` with `withPolling: false` and
an explicit, bounded status wait. It saves only request metadata under
`.cache/higgsfield-example/`; running it again resumes the saved request or
returns its completed URL. `npm run higgsfield:example -- --new` deliberately
starts a new billable request only after the previous request is terminal.

Configuration or a successful local build does not prove live API access. Only
a completed example run with a returned video URL establishes that result.

## Using Studio

1. Open **Studio** and create a campaign. Save its brief, objective, status,
   dates, references, and optional owning bot.
2. Choose a creation workflow. New generations use Higgsfield; the model controls
   match its documented inputs. The connection panel reports configuration
   status without exposing or accepting a Higgsfield key in the renderer.
3. Create, edit, and reuse images or video in the campaign library. Jobs and
   their returned asset URLs are saved in the account's local Studio journal.
4. Open the post calendar to select a day, prepare a post, or open a saved draft.
   Connect Instagram through MuAPI's OAuth flow, or select a compatible existing
   X connection. Save a caption and selected assets as a draft, then approve that
   revision for immediate or scheduled publication. Editing a draft revokes its
   prior approval. A successful post includes the platform's ID and a link when
   returned. A submitted operation with an uncertain outcome is not retried.
5. To automate creation, assign a bot, enable its daily generation allowance, and
   save a Studio routine. It appears in **Scheduled**, where existing routine
   controls can pause or edit it. Saving another routine for that Studio project
updates the existing project routine for the assigned bot.

## Generation workflows

| Workflow | Higgsfield model | Inputs and controls |
| --- | --- | --- |
| Campaign images | `marketing-studio/image` | Text and image editing at 1K, 2K, or 4K; direct mode accepts references; preset mode uses a live preset, a product photo, and an optional model photo. |
| Text to video | `kling-video/v3.0/pro/text-to-video` | Prompt, 3–15 seconds, aspect ratio, and optional sound. |
| Image to video | `kling-video/v3.0/pro/image-to-video` | Start image and optional end image, prompt, 3–15 seconds, and optional sound; source image controls framing. |
| AI Influencer | `higgsfield/ai-influencer` | Human or animal type, current appearance options, optional identity photo, up to three item references, and optional direction; one fixed 2K, 16:9 character sheet. |
| Video restyle | `higgsfield/genjutsu/restyle/v1.0` | Source video, live style preset, optional image references and direction; 480p, 720p, or 1080p. Preserves source framing/audio and processes up to its first 30 seconds. |
| SDK example / additional video | `bytedance/seedance-2.5/text-to-video` | Text prompt, duration, resolution, and aspect ratio. |

The video editing workflow is provider-based restyling. It is not a local
multi-track timeline editor. Presets and influencer appearance choices come
from Higgsfield's live catalogs rather than invented IDs. Previous jobs from
older providers remain readable and can finish through their original adapters.

Bots use `praxa_studio_list`, `praxa_studio_generate`,
`praxa_studio_refresh_job`, `praxa_studio_save_draft`, and
`praxa_studio_publish_draft`. They can access projects assigned to them, but cannot
grant their own allowance, change credentials, or approve their own drafts. A
known job is refreshed by ID; generation requests have persisted idempotency keys.

## Current boundaries

- Studio queues and Studio bot routines require the desktop app to remain open,
  awake, online, and signed in. The separate background worker does not execute
  Studio operations after the app exits. Overdue approved posts run when the app
  can process them again; this is not a cloud delivery guarantee.
- Provider usage is billed by the connected provider. The bot allowance limits
  submissions per UTC day, not currency. No payment or generation is performed
  merely by configuring a key or saving a routine.
- Asset records retain the provider's public URLs. Their availability follows
  the provider's retention policy; this is not an archival media backup. New
  generation reference uploads are sent to Higgsfield.
- Instagram supports one image or one video per draft. It requires a connected
  Instagram Business account and a MuAPI key. OAuth accounts are scoped to an
  opaque identifier derived from the signed-in Praxa account, never a bot-supplied
  account ID. Async publication handles are persisted and polled without
  submitting the post again. Instagram results may include a media ID without a
  permalink; Studio does not invent one.
- X publishing reuses Praxa's connection-scoped tools and existing connected-app
  approvals. Some X tool versions require Composio `FileUploadable` records, which
  the current desktop connector does not provide. Studio saves image drafts but
  enables image publication only when the discovered upload schema explicitly
  supports URLs. Text publishing requires a compatible X connection; the current
  desktop Composio catalog may not offer one.
- Other social platforms, lip-sync, voice generation, and arbitrary provider
  endpoints are not exposed by this initial catalog.

## Implementation

- `source/shared/content-studio.ts` defines the renderer/bot records and actions;
  `content-studio-models.ts` holds the curated model capabilities.
- `source/electron-main/content-studio/` owns account storage, provider requests,
  durable job/publication state, and publishing adapters.
- `source/node-agent-coordinator/routed-content-studio.ts` binds tool calls to the
  active bot/account. Both direct providers and Claude MCP use these tools.
- `frontend/src/production/codex-workspace/StudioPage.tsx` renders the workspace.

The Open-Higgsfield download was a feature reference. Studio uses independently
implemented adapters to the documented provider APIs rather than importing the
download's application code.

Provider contracts: [Official Higgsfield SDK](https://docs.higgsfield.ai/docs/how-to/sdk),
[Seedance 2.5](https://console.higgsfield.ai/models/bytedance/seedance-2.5/text-to-video/api-reference),
[Kling 3.0 text to video](https://open.higgsfield.ai/models/kling-video/v3.0/pro/text-to-video/api-reference),
[Kling 3.0 image to video](https://open.higgsfield.ai/models/kling-video/v3.0/pro/image-to-video/api-reference),
[Marketing Studio Image](https://open.higgsfield.ai/models/marketing-studio/image/api-reference),
[AI Influencer](https://open.higgsfield.ai/models/higgsfield/ai-influencer/api-reference),
[Genjutsu Restyle](https://open.higgsfield.ai/models/higgsfield/genjutsu/restyle/v1.0/api-reference),
and [MuAPI social publishing](https://muapi.ai/docs/social-publishing).
