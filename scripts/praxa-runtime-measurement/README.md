These helpers recover a **new** stable measurement client from persistent workspace files after the host restart removed the temporary private client and captures. They do not reconstruct the missing artifacts or imply the new client matches D2. The owning renderer/viewport and coordinator instrumentation remains in `frontend/src/production/praxa-send-latency.ts`, `ProductionRenderer.tsx`, `source/shared/observability/praxa-send-latency.ts`, `praxa-transcript-latency.ts`, and `praxa-platform-transcript.ts`.

The root integrator is the only executor. No helper sends, retries, navigates, evaluates JavaScript in the page, copies account credentials, or changes production authority.

From the selected desktop checkout `Nullwright`:

```sh
node scripts/praxa-runtime-measurement/extract-retained-coordinator.mjs
node scripts/praxa-runtime-measurement/prepare-client.mjs prepare
```

Preparation pins existing source and packaged inputs, overlays six bounded coordinator spans, checks the inverse and syntax, copies the full app and frontend, verifies retained bytes, and writes an exclusive persistent `selection.json`. It does not perform a product build. Existing output is never deleted or overwritten. A failed preparation remains for diagnosis.

Launch through the existing launcher with the original authenticated profile and current user's already authorized test product:

```sh
env SAND_USER_DATA_DIR="$PWD/.cache/praxa-local-profile" PRAXA_PRODUCT_ID=praxa-runtime-canary2-20261010 node scripts/start-praxa-ui.mjs --prepared-client "$PWD/.cache/praxa-runtime-repair-20261010/client-recovered/selection.json" --debug-port 9233
```

The normal launcher validates the complete immutable snapshot and inherits the ordinary installed environment. `PRAXA_PRODUCT_ID` is the actual existing product selector. The prepared option performs no build or tool installation and does not stop unowned installed apps. Its restart guard requires its own recorded PID, process start, executable and app directory. The original launch path is preserved.

When the public UI cannot reveal why the normal authenticated setup receives a product denial, the root can prepare the separate content-free identity variant. This adds only the owning `createAccountBoundPraxaClient` diagnostic block to the coordinator and Electron main, with exact function-scoped insertion and inverse proof. It preserves the prior snapshot and never changes grants or account state:

```sh
node scripts/praxa-runtime-measurement/prepare-client.mjs prepare-identity
env SAND_USER_DATA_DIR="$PWD/.cache/praxa-local-profile" PRAXA_PRODUCT_ID=praxa-runtime-canary2-20261010 PRAXA_CLIENT_IDENTITY_TRACE=1 node scripts/start-praxa-ui.mjs --prepared-client "$PWD/.cache/praxa-runtime-repair-20261010/client-recovered-identity/selection.json" --debug-port 9233
```

Observe a new `PRAXA_CLIENT_IDENTITY` line in the original private `.cache/praxa-local.log` after normal client creation. Its JSON has exactly `userId`, `productId`, `apiUrl`, and `epoch`; it never serializes the session, token, credentials, or message content. The marker proves the factory's actual captured account/routing configuration, not a valid grant or successful application turn. The diagnostic defaults off and is enabled only by `PRAXA_CLIENT_IDENTITY_TRACE=1` in this explicit launch. Preparation writes `client-recovered-identity` exclusively and refuses to overwrite an existing attempt.

The queued POST transport diagnostic has a separate derivative. `prepare-transport` validates the complete existing `client-recovered-identity` snapshot and its exact selection checksum, then overlays the reviewed SDK transport module and account-bound factory in Electron main and the coordinator. It preserves the factory's current-token account/epoch/product/API fence with an AST comparison, checks inverse edits and syntax, and retains every other app file and all renderer bytes. It compiles only those source spans; it does not rebuild the dirty SDK or product. Both owning source digests and per-file parent/output proofs are recorded in the new exclusive selection:

```sh
node scripts/praxa-runtime-measurement/prepare-client.mjs prepare-transport
env SAND_USER_DATA_DIR="$PWD/.cache/praxa-local-profile" PRAXA_PRODUCT_ID=praxa-runtime-canary2-20261010 PRAXA_CLIENT_IDENTITY_TRACE=1 PRAXA_CLIENT_TRANSPORT_TRACE=1 node scripts/start-praxa-ui.mjs --prepared-client "$PWD/.cache/praxa-runtime-repair-20261010/client-recovered-transport/selection.json" --debug-port 9233
```

Root selects/relaunches only after the normal same-account authentication is available. Preparation alone is neither selection nor measurement. The opt-in `[praxa-client-transport]` records distinguish token-before, fetch headers, token-after, response-body read, and request completion/failure using one SDK request identity and monotonic baseline. Concurrent attempts sharing a conversation/idempotency key suppress ambiguous wrapper spans while SDK events retain their own exact identities. The private records contain a nonce hash and finite routing/timing fields, never the raw nonce, path/query, token, payload, or response content.

`capture-frames.mjs` also anchors the normal private log's inode/device and starting byte offset. At stop it reads at most 8 MiB from that window, retains only allowlisted transport records with byte offsets and line hashes, and records truncation/rotation/rejected rows in `transportLog`. No log polling competes with the measured turn. `transportLog.complete` describes bounded log extraction, not application success or independently verified process attribution; correlate each row with the same nonce/conversation and the pinned launcher/process evidence. This does not recover spans from older captures or forward Node markers through the renderer. Missing or ambiguous spans remain unavailable.

Use root-owned CUA to identify the foreground app/window and perform normal initialization. Then inspect the loopback CDP target list once and supply the exact page target id; never select another browser's page by title alone. First exercise only recorder start/stop on an already completed response, without a Send, to resolve the concrete stop/backpressure regression:

```sh
node scripts/praxa-runtime-measurement/capture-frames.mjs --selection "$PWD/.cache/praxa-runtime-repair-20261010/client-recovered/selection.json" --launch "$PWD/.cache/praxa-runtime-repair-20261010/launcher.json" --target ACTUAL_TARGET_ID --output "$PWD/.cache/praxa-runtime-repair-20261010/capture-stop-check" --duration 10000
```

Type `stop` into that helper's stdin to stop it. Capture verifies the recorded Electron PID/start/app and that this exact process owns the CDP listener. It verifies selected files and the loaded renderer entry. Debugger script inspection is disabled before capture becomes ready; actual renderer console/function markers and pixels are then collected with Page/Runtime only. PNG1292×776 changes encoding resolution, not the CSS viewport. ACKs precede disk writes, disk concurrency and bytes are bounded, Stop precedes disk draining, and a failed stop or changed target remains a failed capture. The helper owns only its socket/stdin and never kills the app.

For an animated browser turn, add `--every-nth-frame 2` to sample every second compositor frame within the same 128 MiB cap. The option accepts integers 1–4 and defaults to 1; the actual value is retained in `encoding.everyNthFrame` in start/final capture manifests. This changes capture sampling only, with no CSS viewport change or larger byte budget. Report actual retained frame intervals and the reduced temporal resolution. The candidate62aa browser capture that reached the byte limit at 1,078 frames/134,180,148 bytes remains a failed measurement; sampling does not repair it or authorize repeating its accepted side effects.

The retained `candidate62aa-followup` capture exhausted its 45-second window: capture began 38.362 seconds before Send, and its last pixel preceded the later-retained first-text event by about 213 ms. Its absent answer/frame markers do not demonstrate a viewport failure. Preserve that incomplete measurement and its original accepted turn; start future capture close to the authorized Send and budget for actual task duration rather than resending to replace evidence.

During a later separately authorized measurement, root must correlate the same nonce/submission with `renderer-transcript-latency` lifecycle, `renderer-viewport-current`, `renderer-first-text`/commit and coordinator `coordinator-observe-start`/`coordinator-stream-first-text`/terminal events. A selected URL or process argv is insufficient. Inspect captured pixels for the **new parent answer**, preserve the preceding nonqualifying frame, and report the actual frame interval as a bracket. A callback or geometry sample is not proof of visible pixels; captured renderer pixels are not independently timed OS presentation. Record foreground/visibility separately through CUA.

The retained coordinator extractor reads only the four known327 turn identities from the original persistent `.cache/praxa-local.log`, retains source prefix checksum, inode/device, original line numbers/byte offsets and line hashes, and writes finite latency fields. It does not recreate lost renderer logs, pixel captures, native checkpoint proofs or provider traces. The browser turn's `completed` terminal status does not erase its observed controller-conflict task failure. Missing evidence is N/A, and an accepted turn must not be repeated to replace it.

These helpers are prepared source until the root executes them. No checks, build, launch, profiling or Send is claimed here. macOS process-bound capture is implemented; Windows launch compatibility is retained in source but unexercised, and other platforms remain untested.

An offline turn check now joins the actual protected operator timing response wrapper (`{httpStatus,response:{scope,result}}`) with a finished capture and explicit expected identity. Root executes it once for an existing accepted turn; it never sends or retries:

```sh
node scripts/praxa-runtime-measurement/verify-turn.mjs --timing PROTECTED_TIMING_JSON --capture CAPTURE_DIRECTORY/capture.json --archive EXPECTED_ARCHIVE_SHA256 --user EXPECTED_USER_UUID --product EXPECTED_PRODUCT --generation EXPECTED_RUNTIME_GENERATION_UUID --submission EXPECTED_SUBMISSION_UUID --conversation EXPECTED_CONVERSATION_UUID --nonce CORRELATED_NONCE_SHA256 --output NEW_RESULT_JSON
```

The native proof must be complete and untruncated, bind the expected account/product/generation/archive/conversation/submission to one runtime process and native child, and contain receipt/handler/ask, per-call Luna/medium dispatch/live answer/terminal, memory loading, publication, and successful settlement markers. The client must bind the same nonce and parent submission to the exact selected loaded renderer entry, coordinator delivery spans, current viewport, first/final receipt, React commit, and frame callback markers. Default parent agent is `assistant`; use `--parent-agent EXPECTED_AGENT_ID` for a different authorized parent. Errors, replay/recovery, unknown outcomes, wrong routes, missing markers, reloads, and incomplete proofs produce a retained `rejected` result and nonzero exit. Existing results cannot be overwritten. Rejection does not erase the accepted application turn or authorize another Send.

The check verifies the immutable selection checksum, loaded entry protocol/file hashes, main/coordinator files, the recorder's start/end process snapshots, and adjacent frame files needed for manual inspection. The recorder itself checked exact launcher PID/start/app/CDP ownership and artifact pins at capture start and stop. Its mutable `launcher.json` may legitimately be replaced by a later normal launch: that later difference is reported, while the agreeing original start/end capture snapshots remain explicit evidence. If an original launch ledger was retained, pass `--launch RETAINED_LAUNCH_JSON`; that supplied ledger must exactly match the captured process. Do not reconstruct a missing historical launch file from the capture. Keep a copy of the launcher ledger with future measurements before relaunching.

`accepted_for_correlated_timing` qualifies trace correlation only. It does not establish task correctness, substantive visible pixels, canonical provider checkpoint restoration, a cryptographic signature, or an independently hashed native child executable. Inspect the new parent answer and the retained adjacent frames separately; callback/geometry markers remain distinct from pixel inspection and display presentation. Native and renderer durations stay on their own monotonic clocks. Memory loading is witnessed without claiming identical memory contents or successful recall; provider-returned model/tier remain N/A where unavailable. Retain failed/rejected attempts beside success-conditioned latency and capability results.

The candidate greeting and follow-up exposed a harness ordering defect: native result/agent completion occurred before the independent first-text publication acknowledgment, and follow-up settlement had already begun. The check now validates separate execution, settlement, and publication causal chains. It retains terminal publication after successful settlement/execution and after first-text publication, plus provider/native/client ordering within their own clocks. It imposes no first-text-publication-before-native-result/settlement rule and reports separate overlapping chains without adding their spans. Preserve the earlier `runtime:clock_order` rejection as a harness failure; a fresh offline check of the same retained evidence needs a new result filename, never another Send.
