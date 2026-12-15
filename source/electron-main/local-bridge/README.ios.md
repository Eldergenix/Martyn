# iPhone Local Bridge relay

This developer relay connects the existing signed Praxa Local Bridge to an
approved iPhone automation session. It uses the current device grants, operation
journal and outbound polling. The LAN connection uses TLS 1.2 with a 32-byte
pre-shared key; input operation IDs are preserved and uncertain effects are
never automatically replayed.

## Prerequisites

1. Node.js 22 or later, this checkout's installed `esbuild`, and an installed
   `@praxa/sdk` version exporting the iOS Local Bridge contracts. The CLI loads
   the package's public exports and works with a published SDK containing only
   `dist`; it does not require the SDK source tree.
2. A Praxa gateway version supporting `platform: "ios"`, `screen.read` and
   `input.act`, reachable at the supplied API **origin**, and its product ID.
   The relay does not update or deploy the gateway. Use HTTPS; HTTP is accepted
   only on loopback for a local development gateway.
3. A running, locally approved native phone session. In the separate Praxa
   developer companion, import the phone's pairing record, start the session,
   grant local-network access and open **Pair a local controller**. Its JSON
   supplies `host`, `port`, `sessionId` and `secretBase64` for the `ios` field
   below. The controller and phone must be on a reachable LAN. Physical devices
   additionally require Developer Mode, a matching mounted Developer Disk Image
   and the loopback VPN described in the iOS module's
   `ios/DeveloperApp/README.md`. The Xcode simulator fixture provides its own
   session JSON and uses `127.0.0.1` as the controller host.
4. For `--pair`, an existing authenticated Praxa account access token and explicit
   capabilities. Choose `["screen.read"]` for observation or
   `["screen.read", "input.act"]` for observation and input. No capability is
   granted by default. Use the account's existing sign-in flow to obtain its
   current token; this CLI does not create another authentication flow.

The physical-device companion is a separate Debug target using private XCTest
APIs. It is not part of the consumer Expo application's App Store target.
Its local session expires after 15 minutes and cross-app background execution
has iOS's finite background-task allowance. Simulator checks do not establish
physical-device compatibility.

## Create a temporary device pairing

Run from this desktop checkout and pipe the following JSON shape to stdin from
your approved credential source. All values shown here are placeholders:

```json
{
  "accessToken": "CURRENT_ACCOUNT_ACCESS_TOKEN",
  "label": "Developer iPhone",
  "capabilities": ["screen.read", "input.act"],
  "ios": {
    "host": "192.168.1.20",
    "port": 9411,
    "sessionId": "SESSION_ID_FROM_PHONE",
    "secretBase64": "BASE64_KEY_FROM_PHONE"
  }
}
```

```sh
node scripts/run-ios-local-bridge.mjs --pair \
  --api-url https://agent.praxa.io --product-id praxa \
  --state-dir "$HOME/Library/Application Support/Praxa/iPhone Relay"
```

Use your gateway origin and product ID. The command reads stdin until EOF; do
not place real tokens or pairing keys in argv or shell history. Input and
credentials remain in process memory and are never printed or saved by this
mode. The relay creates the device through the SDK's authenticated
`localDevices.pair`, with iOS/outbound transport, no filesystem/browser grants
and background access disabled. The device appears under the supplied label
in the current account's device list.

Ctrl-C or SIGTERM stops the relay and revokes this temporary platform pairing.
A relay startup failure also revokes a pairing already created. Revocation
uses the same account token; if it expires or the gateway is unavailable, the
CLI reports that revocation failed. Revoke that device in Praxa before
reconnecting. A forced process kill or lost pairing response cannot guarantee
cleanup; inspect the account's device list before creating another pairing.

## Use an existing platform pairing

Omit `--pair` and provide this shape on stdin:

```json
{
  "device": "FULL_IOS_DEVICE_OBJECT_FROM_THE_EXISTING_PAIR_RESPONSE",
  "deviceToken": "EXISTING_DEVICE_TOKEN",
  "signingSecret": "EXISTING_SIGNING_SECRET",
  "ios": {
    "host": "192.168.1.20",
    "port": 9411,
    "sessionId": "SESSION_ID_FROM_PHONE",
    "secretBase64": "BASE64_KEY_FROM_PHONE"
  }
}
```

`device` must be the actual object, not the explanatory string above. It must
be an iOS/outbound device with only screen/input capabilities and no folders or
browser origins. Use the same command without `--pair`; `--product-id` remains
available. This mode does not create or revoke platform pairings. The existing
desktop runtime can also load the native `ios` connection from its current
OS-encrypted credential vault.

`--port` optionally changes the loopback helper port; its default is 18473.
The state directory preserves signed operation outcomes, including observations.
`--pair` puts each temporary device's journal under its device ID within this
directory. Existing-pairing mode uses the supplied directory directly; keep it
dedicated to that device so reconnecting uses the same operation history. Phone
keys, account tokens and device credentials are not added to the journal.

The model uses canonical `device.status`, `device.screenshot`, `device.tap`,
`device.swipe`, `device.type_text`, `device.press_button`, `device.launch_app`
and `device.stop` operations. Coordinates refer to an observed frame ID.
The exported Node `IOSDeviceClient` additionally supports direct LAN
`device.start_stream` / `device.stop_stream` with `onEvent` frame callbacks;
the signed request/result helper uses screenshots for the model's observation
loop.

## Run the API-to-simulator workflow

`scripts/test-ios-device-workflow.mjs` runs the fixture's actual counter, swipe
and text-entry workflow through the normal SDK device API, outbound signed
helper and simulator TLS listener. It uses no fake authorization, database,
operation envelope or input. It does not submit a model turn or establish that
an LLM autonomously chose the actions.

Prepare these inputs before starting the simulator's 240-second XCTest window:

- A current account token accepted by the target gateway and an existing
  product grant allowing both `computer.use` and `computer.read`. The script
  does not create users, mint tokens or change product grants.
- The gateway implementation and database migration supporting iOS Local
  Bridge devices, including `045_platform_ios_devices.sql`. Applying
  migrations and starting/deploying a gateway are separate operator steps.
- The existing generated `DeviceAutomation.xcodeproj`, its matching
  `Session.json`, and a simulator selected for the `DeviceAutomation` scheme.
  Start the existing XCTest `testAuthenticatedSimulatorControl` and wait for
  `PRAXA_DEVICE_SERVER listening` before running this workflow. Do not run the
  direct `check-simulator-connection.mjs` against that same session: the fixture
  allows one controller and expects the counter to change exactly once.

From this desktop checkout, supply only `{"accessToken":"CURRENT_TOKEN"}`
on stdin from the approved credential source, then run:

```sh
node scripts/test-ios-device-workflow.mjs \
  --api-url https://agent.praxa.io --product-id praxa-ios \
  --session /absolute/path/to/simulator-fixture/Session.json \
  --output /absolute/path/to/private-workflow-output
```

The script creates a dedicated conversation through the SDK. To use a genuine
existing conversation owned by that same account and product, add
`--conversation-id ACTUAL_CONVERSATION_ID`. It creates and later revokes one
temporary iOS pairing; it preserves the conversation and operation history for
inspection. It never logs account/device credentials or native session keys.

The workflow reads simulator status, captures the initial frame, taps the
counter once, captures, swipes the scroll area, captures, focuses the input,
types `Praxa simulator 42`, captures, repeats the exact already-completed tap
request, reconciles that original operation ID, and stops. Repeated receipt
requests must not call the helper executor again. Each new coordinate action
uses the most recent observed frame. The helper polls every 300 ms and the
workflow stops after 210 seconds; it never retries an uncertain input effect.

Output contains private JPEG/PNG screenshots and `workflow-result.json` with
operation IDs/statuses, screenshot metadata/hashes, helper call counts and
cleanup outcomes. JSON summaries contain no screenshot base64. The same
XCTest run separately asserts visible `Taps: 1`, `Swipe completed`, and the exact
entered text. Both the runner result and that XCTest result are needed to claim
the full workflow passed.

If the deployed gateway lacks the required handlers, a genuine local option is
the current `services/api/src/index.ts` Worker on a loopback HTTP origin, backed
by the actual approved Supabase database. Keep its normal `authenticate`,
`createDatabase`, `createLocalDeviceRepository` and `createLocalDeviceService`
paths. Required service configuration is `SUPABASE_URL` (HTTPS),
`SUPABASE_SERVICE_ROLE_KEY`, `PRAXA_LOCAL_DEVICE_CREDENTIAL_KEY` (32 bytes in
canonical base64url), and the correct product header/default; optionally supply
`SUPABASE_ANON_KEY`. Existing device ciphertext requires the same credential
key. The account token must be verified by Supabase and the account/product
grants must exist in that database. Supply the resulting loopback origin as
`--api-url`. This proves current local API handlers with real authentication,
database and simulator execution; it is not proof of a deployed gateway or
model-driven workflow. If no valid token, grant or gateway is available, report
that missing input instead of substituting an in-memory authority.
