# Praxa / Composio connectors

The existing connector screens use Praxa when Praxa authentication is configured.
`PRAXA_API_ORIGIN` selects the trusted backend that serves `/api/composio/desktop`.
The desktop sends its Supabase user token only to that configured origin. Composio
and Supabase service keys stay on the backend.

## Local use

On macOS, `npm run start:praxa-ui` starts and waits for the local connector
service when `PRAXA_API_ORIGIN` points to `http://127.0.0.1:<port>`. It registers
one user LaunchAgent that also starts at sign-in and restarts after an exit, so
opening the installed app from the Dock does not require a terminal process.
Hosted connector origins are unchanged. The readiness route contains no account
data; all connector operations still require Supabase authentication.

The launcher uses `PRAXA_ENV_FILE`, optional `PRAXA_CONNECTORS_ROOT` and
`PRAXA_CONNECTORS_SOURCE_ARCHIVE`, and local defaults saved in
`.cache/praxa-connectors-service.json` (`envFile`, `praxaRoot`, `sourceArchive`,
and `nodeExecutable`). Only paths are saved there, never credentials. The
standalone runner and `service.log` live under
`~/Library/Application Support/Praxa/DesktopConnectors/` so macOS can start them
independently of the Downloads checkout. To stop automatic startup, unload and
remove the `com.praxa.desktop-connectors.*.plist` job in `~/Library/LaunchAgents`;
stop using the local launcher or it will register the job again.

For a manual foreground service, run the real Praxa route with the installed
dependencies from chat-template-main after unloading any managed instance:

```sh
node scripts/start-praxa-connectors.mjs \
  --praxa-root "$HOME/development/chat-template-main" \
  --env-file "$HOME/development/chat-template-main/.env"
```

Launch the desktop with `PRAXA_API_ORIGIN=http://127.0.0.1:8791` and its existing
`PRAXA_ENV_FILE` setting. The local server requires a valid Supabase user session;
it has no authentication bypass. It listens only on loopback. Stop it with Ctrl+C.

If a checkout cleanup moved the route's dependencies into a preserved source
archive, add `--source-archive /path/to/preserved-source` (the folder containing
`src/`), or set `PRAXA_CONNECTORS_SOURCE_ARCHIVE`. The runner resolves missing
imports from that archive without copying files back into the checkout. The
existing environment file still supplies the backend configuration.

Open Plugins to see existing Praxa accounts under Yours or add another connector
from Marketplace. Browser
authorization returns to a random local callback; the backend verifies the exact
connected account before it appears as connected. Model tool calls use account-
scoped search and execution. External writes show their exact action in a native
confirmation dialog. Cancelling does not execute the write; uncertain execution
results are not retried automatically.

The backend creates a private conversation titled `Desktop connector session` for
the approval scope. Existing accounts are reused through the same Composio project
and Praxa's existing `aura_<Supabase user id>` mapping.

## Hosted use

Deploy the new Praxa route through the project's normal authorized deployment
workflow and configure its HTTPS origin in `PRAXA_API_ORIGIN`. No deployment is
performed by the local runner.

The local OpenAI route executes connectors through the desktop. A separately
provisioned headless host can use the same adapter with an explicit HTTPS
`PRAXA_API_ORIGIN` and private absolute `PRAXA_CONNECTOR_TOKEN_FILE`. That file
contains `{origin, accessToken, expiresAtMs}` for a short-lived user credential;
the host rereads it for rotation and rejects expired or mismatched credentials.
Host provisioning must own rotation/revocation. The localhost desktop server is
not exposed to Docker. Headless writes without a user confirmation channel remain
approval-required.
