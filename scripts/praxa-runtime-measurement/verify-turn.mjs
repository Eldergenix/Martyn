import { createHash } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Offline measurement qualification only. Never sends, retries, contacts a
// service, evaluates the page, or becomes an application admission gate.
const options = {}, inputs = {}, warnings = [];
const required = ["timing", "capture", "output", "archive", "user", "product", "generation", "submission", "conversation", "nonce"];
const allowed = new Set([...required, "launch", "parent-agent"]);
const sha256 = value => createHash("sha256").update(value).digest("hex");
const finite = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const positive = value => Number.isSafeInteger(value) && value > 0;
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
function need(condition, reason) { if (!condition) throw Object.assign(new Error(reason), { reason }); }
async function json(label, filename, limit = 16 * 1024 ** 2) {
  let bytes;
  try {
    const info = await stat(filename);
    need(info.isFile() && info.size <= limit, `${label}:invalid_file`);
    bytes = await readFile(filename);
  } catch (error) { need(false, error.reason ?? `${label}:unreadable`); }
  inputs[label] = { path: path.resolve(filename), sha256: sha256(bytes), bytes: bytes.length };
  try { return JSON.parse(bytes); } catch { need(false, `${label}:invalid_json`); }
}
function one(rows, stage) {
  const matches = rows.filter(row => row.stage === stage);
  need(matches.length === 1, `marker:${stage}:${matches.length ? "duplicate" : "missing"}`);
  return matches[0];
}
function ordered(rows, field, label) {
  need(rows.every(row => finite(row[field])), `${label}:clock_missing`);
  need(rows.every((row, index) => !index || row[field] >= rows[index - 1][field]), `${label}:clock_order`);
}
const spans = rows => Object.fromEntries(rows.slice(1).map((row, index) =>
  [`${rows[index].stage}->${row.stage}`, row.monotonicMs - rows[index].monotonicMs]));
async function qualify() {
  for (let index = 2; index < process.argv.length; index += 2) {
    const key = process.argv[index]?.replace(/^--/, ""), value = process.argv[index + 1];
    need(process.argv[index]?.startsWith("--") && allowed.has(key) && value && !value.startsWith("--") && !Object.hasOwn(options, key), "arguments:invalid");
    options[key] = value;
  }
  for (const key of required) need(options[key], `arguments:missing_${key}`);
  need(hash(options.archive) && hash(options.nonce), "arguments:invalid_digest_or_nonce_hash");
  for (const key of ["user", "generation", "submission", "conversation"]) need(uuid(options[key]), `arguments:invalid_${key}`);
  need(/^[A-Za-z0-9_.:-]{1,80}$/.test(options.product), "arguments:invalid_product");
  const wrapper = await json("timing", options.timing, 256 * 1024), capture = await json("capture", options.capture);
  need(wrapper.httpStatus === 200 && wrapper.response?.scope && wrapper.response?.result, "timing:protected_response_unavailable");
  const proof = wrapper.response.result, scope = wrapper.response.scope;
  need(proof.version === 1 && proof.platform === "praxa-agent-platform", "timing:wrong_contract");
  const expected = { artifactDigest: options.archive, userId: options.user, productId: options.product,
    generation: options.generation, submissionId: options.submission, conversationId: options.conversation };
  for (const [key, value] of Object.entries(expected)) need(proof[key] === value, `timing:wrong_${key}`);
  for (const key of ["userId", "productId", "computerId", "computerGeneration", "cellId", "generation"])
    need(typeof proof[key] === "string" && proof[key] && scope[key] === proof[key], `timing:scope_${key}`);
  need(uuid(proof.computerGeneration) && hash(proof.computerId), "timing:invalid_computer_binding");
  need([proof.runtimePid, proof.runtimeNamespacePid, proof.runtimeUid, proof.workspaceUid].every(positive)
    && /^[0-9]{1,20}$/.test(proof.runtimeStart), "timing:invalid_process_binding");
  need(proof.truncated === false && Array.isArray(proof.events) && proof.events.length > 0 && proof.events.length <= 128
    && proof.matchedEventCount === proof.events.length && hash(proof.checksum), "timing:truncated_or_incomplete");
  const events = proof.events;
  need(events.every(row => row && typeof row.stage === "string" && row.processId === proof.runtimeNamespacePid
    && row.processStart === proof.runtimeStart && finite(row.monotonicMs) && Number.isFinite(Date.parse(row.at))), "timing:event_process_or_clock");
  need(!events.some(row => row.fallback === true || /fallback/.test(row.stage) || row.replayed === true || row.recover === true
    || row.stage === "provider_replay_first_event"), "timing:fallback_replay_or_recovery");
  need(!events.some(row => row.failed === true || row.cancelled === true || row.incomplete === true || row.aborted === true
    || row.isError === true || row.succeeded === false || ["native_api_error", "model_request_failed", "provider_error", "settlement_unknown_finished"].includes(row.stage)), "timing:failed_or_unknown_outcome");
  const requiredStages = ["runtime_received", "execution_started", "execution_authorized", "context_ready", "native_received",
    "handler_started", "native_ask_started", "assistant_first_text", "first_text_published", "native_result_received", "agent_completed",
    "settlement_effects_read", "settlement_learning_intent", "settlement_projection_finished", "settlement_admission_committed", "execution_completed"];
  for (const stage of requiredStages) one(events, stage);
  const native = ["native_received", "handler_started", "native_ask_started"].map(stage => one(events, stage));
  need(native.every(row => positive(row.nativeProcessId) && row.nativeProcessId === native[0].nativeProcessId), "timing:native_child_mismatch");
  ordered(native, "nativeMonotonicMs", "native_child");
  const result = one(events, "native_result_received");
  need(result.isError === false && result.resultSubtype === "success" && result.permissionDenialCount === 0, "timing:native_result_not_success");
  for (const stage of ["agent_completed", "execution_completed"]) need(one(events, stage).status === "completed", `timing:${stage}:not_completed`);
  for (const stage of requiredStages.filter(stage => stage.startsWith("settlement_"))) need(one(events, stage).succeeded === true, `timing:${stage}:unconfirmed`);
  const terminal = events.filter(row => row.stage === "submission_event_published" && row.eventType === "submission.completed");
  need(terminal.length === 1, "timing:terminal_publication_missing_or_invalid");
  // Publication drains independently of native execution and settlement. Its
  // first-text acknowledgment may arrive after the native result or settlement.
  const causalChains = {
    execution: ["runtime_received", "execution_started", "execution_authorized", "context_ready", "native_received",
      "handler_started", "native_ask_started", "assistant_first_text", "native_result_received", "agent_completed"].map(stage => one(events, stage)),
    settlement: ["agent_completed", "settlement_effects_read", "settlement_learning_intent", "settlement_projection_finished",
      "settlement_admission_committed", "execution_completed"].map(stage => one(events, stage)).concat(terminal),
    publication: [one(events, "assistant_first_text"), one(events, "first_text_published"), terminal[0]],
  };
  for (const [name, chain] of Object.entries(causalChains)) ordered(chain, "monotonicMs", name);
  const memory = events.filter(row => row.stage === "context_source_ready" && row.source === "memory");
  need(memory.length > 0 && memory.every(row => row.outcome === "loaded" && row.monotonicMs <= one(events, "context_ready").monotonicMs), "timing:memory_context_unconfirmed");

  const received = events.filter(row => row.stage === "model_request_received"), calls = [];
  need(received.length > 0 && new Set(received.map(row => row.modelRequestId)).size === received.length, "timing:model_call_identity");
  for (const request of received) {
    need(/^[a-f0-9]{16}:[1-9][0-9]{0,8}$/.test(request.modelRequestId) && positive(request.modelCall), "timing:model_request_identity");
    const rows = events.filter(row => row.modelRequestId === request.modelRequestId);
    need(rows.every(row => row.modelCall === request.modelCall && row.model === "gpt-6-luna"), "timing:model_route_changed");
    const prepared = one(rows, "model_request_prepared"), completed = one(rows, "model_step_completed"), persisted = one(rows, "model_step_persisted");
    const attempts = rows.filter(row => row.stage === "provider_request"), transports = [];
    need(attempts.length > 0 && new Set(attempts.map(row => row.providerCall)).size === attempts.length, "timing:provider_dispatch_missing_or_duplicate");
    for (const attempt of attempts) {
      need(positive(attempt.providerCall) && attempt.effort === "medium" && typeof attempt.transport === "string", "timing:provider_config_changed_or_missing");
      const group = rows.filter(row => row.providerCall === attempt.providerCall), first = one(group, "provider_first_event"),
        token = one(group, "provider_first_token"), end = one(group, "provider_completed");
      ordered([request, prepared, attempt, first, end, completed, persisted], "monotonicMs", "provider");
      ordered([first, token, end], "monotonicMs", "provider_token");
      need(finite(first.durationMs) && finite(token.durationMs) && finite(end.durationMs), "timing:provider_duration_missing");
      need(end.failed === false && end.cancelled === false && end.incomplete === false, "timing:provider_terminal_unconfirmed");
      const answer = group.find(row => row.stage === "provider_first_text");
      if (answer) {
        const translated = one(rows, "model_first_text");
        ordered([attempt, first, answer, translated, end], "monotonicMs", "provider_answer");
        need(finite(answer.durationMs) && answer.observation === "delta" && translated.replayed === false, "timing:answer_not_live_delta");
      }
      transports.push({ attempt: attempt.providerCall, transport: attempt.transport, effort: attempt.effort,
        firstEventMs: first.durationMs, firstTokenMs: token.durationMs, firstTokenKind: token.tokenKind,
        firstAnswerMs: answer?.durationMs ?? null, completedMs: end.durationMs,
        inputTokens: end.inputTokens ?? null, outputTokens: end.outputTokens ?? null,
        cacheReadTokens: end.cacheReadTokens ?? null, cacheWriteTokens: end.cacheWriteTokens ?? null, reasoningTokens: end.reasoningTokens ?? null });
    }
    calls.push({ modelRequestId: request.modelRequestId, modelCall: request.modelCall, model: "gpt-6-luna", transports });
  }
  need(events.some(row => row.stage === "provider_first_text") && events.some(row => row.stage === "model_first_text"), "timing:first_answer_missing");
  ordered([one(events, "native_ask_started"), received[0]], "monotonicMs", "native_to_gateway");
  const firstAnswer = events.find(row => row.stage === "provider_first_text");
  ordered([firstAnswer, events.find(row => row.stage === "model_first_text" && row.modelRequestId === firstAnswer.modelRequestId),
    one(events, "assistant_first_text")], "monotonicMs", "model_answer");

  need(capture.schema === "praxa-frame-capture-v2" && capture.failed === false && !capture.failure && capture.viewportChanged === false, "capture:failed_or_wrong_contract");
  need([capture.navigation, capture.scripts, capture.lifecycle, capture.latency].every(Array.isArray), "capture:essential_collections_missing");
  const started = await json("capture_start", path.join(path.dirname(path.resolve(options.capture)), "started.json"));
  need(JSON.stringify(capture.navigation) === JSON.stringify(started.navigation), "capture:renderer_reload");
  const selection = await json("selection", capture.selectionPath), processBinding = capture.executingProcess;
  need(selection.schema === "praxa-recovered-client-v1" && capture.selectionSha256 === inputs.selection.sha256
    && selection.rendererUrl === capture.rendererUrl && processBinding?.appDirectory === selection.appDirectory, "capture:selection_binding");
  need(started.selectionSha256 === capture.selectionSha256 && started.targetId === capture.targetId
    && started.rendererUrl === capture.rendererUrl && JSON.stringify(started.executingProcess) === JSON.stringify(processBinding), "capture:start_end_process_binding");
  need(positive(processBinding.pid) && typeof processBinding.processStart === "string" && processBinding.processStart
    && typeof processBinding.executable === "string" && positive(processBinding.debugPort), "capture:invalid_process_snapshot");
  const launch = await json("launcher", options.launch ?? capture.launchPath);
  need(launch.schema === "praxa-prepared-client-launch-v1" && launch.selectionSha256 === capture.selectionSha256
    && launch.selectionPath === capture.selectionPath && launch.appDirectory === selection.appDirectory
    && launch.rendererUrl === capture.rendererUrl, "capture:launcher_selection_changed");
  const sameLaunch = ["pid", "processStart", "executable", "appDirectory", "debugPort"].every(key => launch[key] === processBinding[key]);
  if (options.launch) need(sameLaunch, "capture:provided_launcher_process_mismatch");
  else if (!sameLaunch) warnings.push("Mutable launcher ledger was replaced after capture; original process snapshot agrees between started.json and capture.json, whose recorder checked process ownership and pins at both boundaries. No old launcher file was reconstructed.");
  for (const inventory of [selection.appInventory, selection.frontendInventory])
    need(Array.isArray(inventory?.rows) && hash(inventory.sha256) && sha256(JSON.stringify(inventory.rows)) === inventory.sha256, "capture:inventory_checksum");
  const rendererHtml = fileURLToPath(selection.rendererUrl), frontend = path.dirname(rendererHtml);
  async function pin(base, relative, inventory) {
    need(relative && !path.isAbsolute(relative) && !relative.split(/[\\/]/).includes(".."), "capture:invalid_pinned_path");
    const row = inventory.rows.find(row => row.path === relative);
    need(row && !row.symlink && hash(row.sha256), "capture:required_pin_missing");
    const bytes = await readFile(path.join(base, relative));
    need(bytes.length === row.bytes && sha256(bytes) === row.sha256, "capture:artifact_changed");
    return { bytes, sha256: row.sha256 };
  }
  const html = await pin(frontend, "index.html", selection.frontendInventory);
  const entrySource = html.bytes.toString("utf8").match(/<script[^>]+type=["']module["'][^>]+src=["']([^"']+)["']/i)?.[1];
  need(entrySource, "capture:renderer_entry_missing");
  const entryUrl = new URL(entrySource, selection.rendererUrl).href, relativeEntry = path.relative(frontend, fileURLToPath(entryUrl));
  const entry = await pin(frontend, relativeEntry, selection.frontendInventory);
  need(capture.scripts.some(row => row.url === entryUrl && row.protocolHash === entry.sha256), "capture:actual_loaded_entry_unconfirmed");
  const coordinator = await pin(selection.appDirectory, "dist/node-agent-coordinator/main.cjs", selection.appInventory);
  await pin(selection.appDirectory, "dist/electron-main/main.cjs", selection.appInventory);
  need(coordinator.sha256 === selection.coordinator.sha256 && coordinator.bytes.includes(Buffer.from("coordinator-stream-first-text")), "capture:coordinator_spans_unselected");
  need(capture.lifecycle.some(row => row.module === "renderer-transcript-latency" && row.event === "instantiated"
    && row.probeVersion === "transcript-lifecycle-v1"), "capture:actual_renderer_module_missing");

  const rows = capture.latency.filter(row => row.nonceHash === options.nonce);
  need(rows.length > 0 && rows.every(row => (!row.conversationId || row.conversationId === options.conversation)
    && (!row.nativeSubmissionId || row.nativeSubmissionId === options.submission)
    && (!row.nativeAgentId || row.nativeAgentId === (options["parent-agent"] ?? "assistant"))), "capture:nonce_parent_lineage_mismatch");
  const rendererStages = ["renderer-submit", "renderer-admission", "renderer-first-text", "renderer-commit", "renderer-visible-frame",
    "renderer-final-text", "renderer-final-commit", "renderer-final-visible-frame"];
  const renderer = rendererStages.map(stage => one(rows, stage));
  need(renderer.every(row => row.surface === "renderer" && row.elapsedClock === "monotonic"), "capture:renderer_clock_unconfirmed");
  ordered(renderer, "processElapsedMs", "renderer");
  const entryId = renderer[2].entryId;
  need(typeof entryId === "string" && entryId && renderer.slice(2).every(row => row.entryId === entryId
    && row.nativeSubmissionId === options.submission && row.conversationId === options.conversation), "capture:parent_entry_mismatch");
  const committed = [renderer[3], renderer[4], renderer[6], renderer[7]];
  need(committed.every(row => row.viewportId === committed[0].viewportId && row.probeVersion === "transcript-lifecycle-v1")
    && capture.lifecycle.some(row => row.event === "viewport-bound" && row.viewportId === committed[0].viewportId && row.connected === true), "capture:viewport_binding_missing");
  for (const stage of ["coordinator-admission", "coordinator-observe-start", "coordinator-stream-first-text", "coordinator-terminal-event", "coordinator-settled"]) {
    const row = one(rows, stage);
    need(row.surface === "coordinator" && row.conversationId === options.conversation && row.nativeSubmissionId === options.submission, `capture:${stage}:lineage_missing`);
    if (stage === "coordinator-settled") need(row.outcome === "completed", "capture:terminal_not_completed");
  }
  need(Array.isArray(capture.frames) && capture.frameCount === capture.frames.length && capture.frameCount > 0
    && capture.frames.every(row => row.persisted === true && hash(row.sha256) && finite(row.captureMonotonicMs)), "capture:pixel_records_incomplete");
  const candidates = [];
  for (const marker of [renderer[4], renderer[7]]) {
    const before = capture.frames.findLast(row => row.captureMonotonicMs <= marker.captureMonotonicMs);
    const after = capture.frames.find(row => row.captureMonotonicMs >= marker.captureMonotonicMs);
    need(before && after, "capture:frame_inspection_bracket_missing");
    for (const frame of [before, after]) {
      need(/^frames\/[0-9]{6}\.png$/.test(frame.filename), "capture:invalid_frame_path");
      const bytes = await readFile(path.join(path.dirname(options.capture), frame.filename));
      need(bytes.length === frame.encodedBytes && sha256(bytes) === frame.sha256, "capture:frame_changed_or_missing");
    }
    candidates.push({ marker: marker.stage, before: before.filename, after: after.filename,
      intervalMs: after.captureMonotonicMs - before.captureMonotonicMs,
      meaning: "Adjacent captured frames around console receipt; requires pixel inspection, not proof of visible substantive text" });
  }
  return { expected: { ...expected, nonceHash: options.nonce }, nativeProcess: { runtimePid: proof.runtimePid,
    runtimeNamespacePid: proof.runtimeNamespacePid, runtimeStart: proof.runtimeStart, nativeChildPid: native[0].nativeProcessId },
    client: { process: processBinding, selectionSha256: capture.selectionSha256, loadedEntry: entryUrl, loadedEntrySha256: entry.sha256, coordinatorSha256: coordinator.sha256 },
    nativeStageMs: Object.assign({}, ...Object.values(causalChains).map(spans)),
    nativeCausalChains: Object.fromEntries(Object.entries(causalChains).map(([name, chain]) => [name, chain.map(row => row.stage)])),
    rendererElapsedMs: Object.fromEntries(renderer.map(row => [row.stage, row.processElapsedMs])),
    warmHarness: events.find(row => row.stage === "harness_ready")?.warm ?? null,
    memoryContext: memory.map(({ phase, outcome, contextChars, durationMs }) => ({ phase, outcome, contextChars, durationMs })),
    modelCalls: calls, modelCallCount: calls.length, transportAttemptCount: calls.reduce((sum, call) => sum + call.transports.length, 0),
    nativeRetryCount: events.filter(row => row.stage === "native_api_retry").length, frameInspectionCandidates: candidates,
    proofBoundary: "Protected operator HTTP response supplies validated scope/process metadata; this offline helper does not independently authenticate that endpoint, verify a signature, or establish missing canonical provider checkpoint authority",
    limitations: ["Accepted means correlated timing evidence, not task correctness or pixel-verified visibility", "Renderer visible-frame markers are callbacks plus geometry, not independently timed display presentation",
      "Native and renderer stage durations use separate monotonic clocks; no cross-service clock subtraction is performed", "Execution, settlement and publication chains overlap; do not add their intervals",
      "Memory source loading is witnessed; equivalent memory content and recall quality need their separate capability witness",
      "Luna/medium gateway route is checked for every call; effective provider-returned model/tier remain N/A unless separately observed", "Published archive/process binding is owner-attested metadata, not an independent native child executable hash"] };
}

let report;
try { report = { status: "accepted_for_correlated_timing", ...(await qualify()) }; }
catch (error) { report = { status: "rejected", reason: error.reason ?? "input_or_artifact_read_failed", expected: Object.fromEntries(required.filter(key => !["timing", "capture", "output"].includes(key) && options[key]).map(key => [key, options[key]])) }; }
report = { schema: "praxa-turn-measurement-preflight-v1", checkedAt: new Date().toISOString(), ...report, inputs, warnings,
  automaticRetryPerformed: false, applicationAdmissionChanged: false };
const outputIndex = process.argv.indexOf("--output");
const output = options.output ?? (outputIndex >= 0 ? process.argv[outputIndex + 1] : undefined);
if (!output || output.startsWith("--")) { console.error("Required: --output NEW_RESULT_JSON (plus timing, capture and expected turn identity flags)"); process.exitCode = 2; }
else {
  try { await writeFile(output, JSON.stringify(report, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    console.log(JSON.stringify({ status: report.status, output: path.resolve(output), ...(report.reason ? { reason: report.reason } : {}) }));
    if (report.status === "rejected") process.exitCode = 1;
  } catch { console.error("Could not retain result; output must be a new writable file. No input or existing result was changed."); process.exitCode = 2; }
}
