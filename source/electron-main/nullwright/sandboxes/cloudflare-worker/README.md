# Nullwright Cloudflare Sandbox Worker

Cloudflare Sandboxes run inside your own Cloudflare account, driven from a Worker. Nullwright cannot call them directly, so you deploy this small Worker once and Nullwright calls it over HTTPS with a shared token. Based on Cloudflare's current `sandbox-sdk` minimal example (Durable Object + Containers).

## Deploy

Needs Node 20+, Docker running (Wrangler builds the image) and a Cloudflare account with Containers enabled (Workers Paid).

```sh
cp -r cloudflare-worker ~/nullwright-sandbox && cd ~/nullwright-sandbox
npm install
openssl rand -hex 24                   # a random token of 48 characters; keep it
npx wrangler secret put NULLWRIGHT_TOKEN   # paste that token (first deploy may ask to create the Worker; run `npx wrangler deploy` first if so)
npx wrangler deploy                    # prints https://nullwright-sandbox.<you>.workers.dev
```

## In Nullwright

Settings, Sandboxes, Cloudflare, paste: `https://nullwright-sandbox.<you>.workers.dev#<token>`

Only https, a bare host, and a token of 32+ letters, digits, `-` or `_` are accepted.

## API (all need `Authorization: Bearer <token>`)

- `POST /sandboxes` `{internet, minutes}` returns `{id}` (`nw-` + 32 hex).
- `POST /sandboxes/:id/exec` `{command, timeoutSeconds}` returns `{exitCode, stdout, stderr}`. Runs `sh -c` in `/workspace`. Timeouts return exit code 124.
- `DELETE /sandboxes/:id` destroys the container (idempotent).

## Behaviour

- Lifetime: a Durable Object alarm destroys the container after `minutes` (max 360, the Containers inactivity cap). Files and processes are wiped whenever the container stops, by lifetime, idle sleep or `DELETE`.
- Internet: `enableInternet` is set per sandbox when the container starts, so `internet: false` really blocks outbound traffic. Cloudflare's docs describe DNS for outside hosts failing in this mode; test with `curl https://example.com` after deploy.
- Edit `Dockerfile` to change the installed tools and `instance` in `src/index.mts` (`lite`, `basic`, `standard-1`..`standard-4`) for more CPU or memory.
- Anyone with the token can run commands in your account. Rotate it with `wrangler secret put` and update Nullwright.
