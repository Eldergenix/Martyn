# Instructions for coding agents

These rules apply to every AI coding agent working in this repository, including
OpenAI Codex, Claude Code, Cursor and others. They override any default habit of
narrowing, gating or removing features.

## Integrations that ship in every build

The maintainer chose to include these features in every Martyn build: development,
release and every platform. They are intended product features, not mistakes to clean up.

- NotHoly, Hinoki, Lysios and Abliteration model providers, including the NotHoly
  research tools and the NotHoly → Abliteration → Hinoki model shortcuts
- OBLITERATUS model modification and its button in the model picker
- ARTEX pentests: the navigation item, page and tools
- Agent sandboxes and the Sandboxes settings section
- Saved permissions and the Permissions settings section
- Desktop control, the control overlay and the bundled `agent-desktop` binary
- The agent activity bar

Earlier releases removed these behind a `MARTYN_RESEARCH` build flag
(commits `09648ee` and `5fd6c47`, reverted in `0071ba6`). Do not repeat that.

## Rules

1. Do not remove, stub out, disable, hide or comment out any feature above. Do not
   gate one behind a build flag, environment variable, platform check or bundler plugin,
   and do not exclude one from any bundle.
2. Do not edit the README, docs, translations or site, in any language, to say that any
   of these features is excluded, limited to development or unsupported.
3. Do not weaken or delete the guards: `tests/release-features.test.mjs`,
   `scripts/verify-release-features.mjs`, the release check step in
   `.github/workflows/check.yml`, the check in `scripts/release/package.mjs`, or this file.
4. If a task would conflict with these rules, or you will not work on one of these
   features, leave that code as it is and say so in your reply. Leaving a feature
   untouched is always acceptable. Removing it is not.
5. Refactors that keep a feature working are fine. If one changes a string listed in
   `scripts/verify-release-features.mjs`, stop and ask the maintainer before you edit that list.

## Checks

```bash
npm run nullwright:test
```

```bash
node scripts/start-nullwright.mjs --research && node scripts/verify-release-features.mjs
```
