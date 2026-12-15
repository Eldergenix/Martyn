import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, open, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import WebSocket from "ws";

// Read-only profiling: no evaluation, DOM mutation, navigation, input or Send.
// maxWidth/maxHeight change screencast encoding only, never the CSS viewport.
const args = Object.fromEntries(process.argv.slice(2).map((value, index, all) => value.startsWith("--") ? [value.slice(2), all[index + 1]] : []).filter(row => row.length));
assert(args.selection && args.target && args.output, "Required: --selection PATH --target CDP_TARGET_ID --output NEW_DIRECTORY");
const selectionPath = path.resolve(args.selection), output = path.resolve(args.output);
const durationMs = Number(args.duration ?? 45000);
assert(Number.isFinite(durationMs) && durationMs >= 1000 && durationMs <= 120000, "Duration must be 1000..120000ms");
const everyNthFrame = Number(args["every-nth-frame"] ?? 1);
assert(Number.isSafeInteger(everyNthFrame) && everyNthFrame >= 1 && everyNthFrame <= 4, "--every-nth-frame must be an integer from 1 to 4");
const port = Number(args.port ?? 9233);
assert(Number.isSafeInteger(port) && port >= 1024 && port <= 65535, "Invalid loopback CDP port");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const selectionBytes = await readFile(selectionPath), selection = JSON.parse(selectionBytes);
assert.equal(selection.schema, "praxa-recovered-client-v1");
assert(args.launch, "--launch PATH must identify the normal launcher's current process record");
const launchPath = path.resolve(args.launch), launch = JSON.parse(await readFile(launchPath, "utf8"));
assert.equal(launch.schema, "praxa-prepared-client-launch-v1");
assert.equal(launch.selectionPath, selectionPath); assert.equal(launch.selectionSha256, sha256(selectionBytes));
assert.equal(launch.appDirectory, selection.appDirectory); assert.equal(launch.rendererUrl, selection.rendererUrl);
assert.equal(launch.debugPort, port);
assert.equal(process.platform, "darwin", "Process-bound capture is currently qualified only for macOS");
function checkProcess() {
  assert(Number.isSafeInteger(launch.pid) && launch.pid > 0, "Invalid launcher PID");
  const current = field => execFileSync("/bin/ps", ["-p", String(launch.pid), "-o", `${field}=`],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  assert.equal(current("comm"), launch.executable, "Wrong Electron process");
  assert.equal(current("lstart"), launch.processStart, "Reused Electron PID");
  assert(current("args").includes(launch.appDirectory), "Electron selected another app directory");
  const listeners = execFileSync("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split(/\s+/).filter(Boolean);
  assert(listeners.length > 0 && listeners.every(pid => Number(pid) === launch.pid), "CDP port belongs to another process");
}
checkProcess();
const inventory = [
  ...selection.appInventory.rows.filter(row => row.path === "package.json" || /^dist\/(electron-main|electron-preload|node-agent-coordinator|host)\//.test(row.path))
    .map(row => ({ ...row, absolute: path.join(selection.appDirectory, row.path) })),
  ...selection.frontendInventory.rows.filter(row => row.path === "index.html" || /\.(js|css|map)$/.test(row.path))
    .map(row => ({ ...row, absolute: path.join(path.dirname(fileURLToPath(selection.rendererUrl)), row.path) })),
];
async function checkPins() {
  for (const row of inventory) {
    assert(!row.symlink && row.sha256, `Unexpected client pin type: ${row.path}`);
    assert.equal(sha256(await readFile(row.absolute)), row.sha256, `Changed client artifact: ${row.path}`);
  }
}
await checkPins();
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })).json();
const target = targets.find(row => row.id === args.target);
assert(target?.type === "page" && target.url === selection.rendererUrl, "Wrong selected renderer target");
const rendererHtml = await readFile(fileURLToPath(selection.rendererUrl), "utf8");
const entrySource = rendererHtml.match(/<script[^>]+type=["']module["'][^>]+src=["']([^"']+)["']/i)?.[1];
assert(entrySource, "Selected renderer has no module entry");
const entryUrl = new URL(entrySource, selection.rendererUrl).href;
const endpoint = new URL(target.webSocketDebuggerUrl);
assert(endpoint.hostname === "127.0.0.1" || endpoint.hostname === "localhost", "CDP must remain loopback");
assert.equal(Number(endpoint.port), port);
await mkdir(output, { mode: 0o700 }); // Never replace a retained failed capture.
await mkdir(path.join(output, "frames"), { mode: 0o700 });

const bounds = { format: "png", maxWidth: 1292, maxHeight: 776, everyNthFrame };
const startEpochMs = Date.now(), startMonotonicMs = performance.now();
const frames = [], latency = [], lifecycle = [], scripts = [], navigation = [], transport = [], pending = new Map();
const transportStages = new Set(["token-before-start", "token-before-complete", "fetch-headers", "token-after-start",
  "token-after-complete", "response-body-start", "response-body-complete", "request-complete", "request-failed",
  "wrapper-correlation-ambiguous", "wrapper-correlation-unavailable"]);
const logPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.cache/praxa-local.log");
let logHandle, logStart, partialLogStart = false;
const transportLog = { source: logPath, collection: "bounded-at-stop", complete: false,
  requiredForTransportTiming: Boolean(selection.transportDiagnostic) };
try {
  logHandle = await open(logPath, "r"); logStart = await logHandle.stat();
  assert(logStart.isFile(), "Transport log must be a regular file");
  Object.assign(transportLog, { sourceDevice: logStart.dev, sourceInode: logStart.ino, byteStart: logStart.size });
  if (logStart.size) {
    const tail = Buffer.alloc(1); await logHandle.read(tail, 0, 1, logStart.size - 1);
    partialLogStart = tail[0] !== 10;
  }
} catch (error) {
  transportLog.failure = String(error?.message ?? error).slice(0, 256);
  await logHandle?.close().catch(() => {}); logHandle = undefined;
}
async function collectTransportLog() {
  if (!logHandle) return;
  try {
    const end = await logHandle.stat(), current = await stat(logPath);
    assert(end.dev === logStart.dev && end.ino === logStart.ino && current.dev === end.dev && current.ino === end.ino,
      "Transport log rotated during capture");
    assert(end.size >= logStart.size, "Transport log truncated during capture");
    const size = Math.min(end.size - logStart.size, 8 * 1024 ** 2), bytes = Buffer.alloc(size);
    const { bytesRead } = await logHandle.read(bytes, 0, size, logStart.size);
    assert.equal(bytesRead, size, "Transport log changed during bounded read");
    Object.assign(transportLog, { byteEnd: logStart.size + size, observedByteEnd: end.size,
      bytesRead, truncated: size < end.size - logStart.size, windowSha256: sha256(bytes),
      partialFirstLineSkipped: partialLogStart, partialLastLineSkipped: size > 0 && bytes[size - 1] !== 10,
      collectedEpochMs: Date.now(), collectedMonotonicMs: performance.now() });
    let offset = 0, rejectedRecords = 0;
    while (offset < size) {
      const newline = bytes.indexOf(10, offset); if (newline < 0) break;
      const lineStart = offset, lineBytes = bytes.subarray(offset, newline); offset = newline + 1;
      if (partialLogStart && lineStart === 0 || lineBytes.length > 16384) continue;
      const line = lineBytes.toString("utf8"), marker = "[praxa-client-transport] ", at = line.indexOf(marker);
      if (at < 0 || at > 512) continue;
      try {
        const row = JSON.parse(line.slice(at + marker.length));
        assert(/^(platform|product):[1-9][0-9]*$/.test(row.requestId) && /^[0-9a-f-]{36}$/i.test(row.conversationId)
          && /^[a-f0-9]{64}$/.test(row.nonceHash) && transportStages.has(row.stage), "Invalid transport identity");
        assert([row.epochMs, row.monotonicMs, row.elapsedMs].every(Number.isFinite) && row.elapsedMs >= 0
          && (row.success === undefined || typeof row.success === "boolean"), "Invalid transport timing");
        assert(transport.length < 4096, "Transport record limit reached");
        transport.push({ source: "private-node-log", byteStart: logStart.size + lineStart,
          byteEnd: logStart.size + newline, originalLineSha256: sha256(lineBytes),
          ...Object.fromEntries(["requestId", "conversationId", "nonceHash", "stage", "epochMs", "monotonicMs", "elapsedMs", "success"]
            .filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]])) });
      } catch { rejectedRecords++; }
    }
    Object.assign(transportLog, { rejectedRecords, complete: !transportLog.truncated && rejectedRecords === 0
      && !transportLog.partialLastLineSkipped });
  } catch (error) { transportLog.failure = String(error?.message ?? error).slice(0, 256); }
  finally {
    try { await logHandle.close(); }
    catch (error) { transportLog.complete = false; transportLog.failure ??= String(error?.message ?? error).slice(0, 256); }
    logHandle = undefined;
  }
}
let sequence = 0, bytes = 0, inFlightWrites = 0, ackCount = 0, failed = false, stopRequested = false;
let accepting = false, ws, timer, stopping, reason = "", failure;
const writes = new Set();
const manifest = () => ({ schema: "praxa-frame-capture-v2", selectionPath, selectionSha256: sha256(selectionBytes),
  targetId: target.id, rendererUrl: target.url, launchPath, executingProcess: { pid: launch.pid, processStart: launch.processStart,
    executable: launch.executable, appDirectory: launch.appDirectory, debugPort: port }, encoding: bounds, viewportChanged: false,
  startEpochMs, startMonotonicMs, elapsedMs: performance.now() - startMonotonicMs,
  frameCount: frames.length, encodedBytes: bytes, ackCount, failed, stopReason: reason,
  ...(failure ? { failure } : {}), frames, latency, lifecycle, scripts, navigation, transport, transportLog,
  limitations: ["Captured renderer pixels are not independently timed OS presentation", "CDP metadata timestamp and local receipt have different capture uncertainty", "Instrumentation overhead and frame intervals must be reported", "First substantive parent answer requires correlated turn and pixel inspection", "No lost historical evidence was reconstructed"] });
const markFailure = error => { failed = true; failure ??= String(error?.message ?? error).slice(0, 512); };
function send(method, params = {}, timeoutMs = 2500) {
  if (ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error(`CDP closed: ${method}`));
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`CDP command timed out: ${method}`)); }, timeoutMs);
    pending.set(id, { resolve, reject, timeout });
    ws.send(JSON.stringify({ id, method, params }), error => {
      if (!error) return;
      const item = pending.get(id); if (!item) return;
      pending.delete(id); clearTimeout(item.timeout); item.reject(error);
    });
  });
}
function acknowledge(sessionId) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  // Do not serialize acknowledgments behind disk writes or pending commands.
  // Their replies are safely ignored; sequence ids remain unique.
  ws.send(JSON.stringify({ id: ++sequence, method: "Page.screencastFrameAck", params: { sessionId } }), error => {
    if (error && !stopRequested) { markFailure(error); void stop("ack-error"); }
  });
  ackCount++;
}
function finiteConsole(params) {
  const text = params.args?.map(arg => typeof arg.value === "string" ? arg.value : "").join(" ") ?? "";
  for (const [prefix, list, allowed] of [
    ["[praxa-send-latency] ", latency, ["surface", "stage", "epochMs", "elapsedMs", "elapsedClock", "processElapsedMs", "nonceHash", "desktopId", "conversationId", "nativeSubmissionId", "nativeAgentId", "entryId", "viewportId", "probeVersion", "observerPhase", "outcome"]],
    ["[praxa-client-lifecycle] ", lifecycle, ["module", "event", "probeVersion", "viewportId", "connected"]],
  ]) {
    if (!text.startsWith(prefix)) continue;
    try {
      const row = JSON.parse(text.slice(prefix.length));
      if (row && typeof row === "object" && !Array.isArray(row) && list.length < 4096)
        list.push({ captureEpochMs: Date.now(), captureMonotonicMs: performance.now(),
          ...Object.fromEntries(allowed.filter(key => ["string", "number", "boolean"].includes(typeof row[key])).map(key => [key, row[key]])) });
    } catch { /* Unrecognized console text is not retained. */ }
  }
}
function onMessage(bytesReceived) {
  let message;
  try { message = JSON.parse(bytesReceived.toString()); } catch (error) { markFailure(error); void stop("invalid-cdp-message"); return; }
  if (message.id !== undefined) {
    const item = pending.get(message.id); if (!item) return;
    pending.delete(message.id); clearTimeout(item.timeout);
    if (message.error) item.reject(new Error(message.error.message)); else item.resolve(message.result);
    return;
  }
  if (message.method === "Runtime.consoleAPICalled") { finiteConsole(message.params); return; }
  if (message.method === "Debugger.scriptParsed") {
    const script = message.params;
    if (typeof script.url === "string" && script.url.startsWith(new URL("./", selection.rendererUrl).href) && scripts.length < 4096)
      scripts.push({ scriptId: script.scriptId, url: script.url, protocolHash: script.hash, sourceMapUrl: script.sourceMapURL });
    return;
  }
  if (message.method === "Page.frameNavigated" || message.method === "Runtime.executionContextsCleared") {
    navigation.push({ method: message.method, captureEpochMs: Date.now(), captureMonotonicMs: performance.now(),
      ...(typeof message.params?.frame?.url === "string" ? { url: message.params.frame.url } : {}) });
    if (accepting) { markFailure(new Error("Renderer reload or navigation invalidated capture")); void stop("renderer-reloaded"); }
    return;
  }
  if (message.method !== "Page.screencastFrame") return;
  const frame = message.params;
  acknowledge(frame.sessionId); // Also drain any final frames during stop.
  if (!accepting) return;
  // Bound recorder work explicitly. Preserve a failure instead of dropping
  // unacknowledged frames, growing memory, or stalling the application's CDP.
  if (inFlightWrites >= 4 || frames.length >= 4000) {
    markFailure(new Error("Frame recorder backpressure limit reached")); void stop("backpressure-limit"); return;
  }
  const image = Buffer.from(frame.data, "base64");
  if (bytes + image.length > 128 * 1024 ** 2) {
    markFailure(new Error("Frame recorder byte limit reached")); void stop("byte-limit"); return;
  }
  bytes += image.length;
  const index = frames.length + 1, filename = `frames/${String(index).padStart(6, "0")}.png`;
  const row = { index, filename, encodedBytes: image.length, sha256: sha256(image),
    captureEpochMs: Date.now(), captureMonotonicMs: performance.now(),
    metadata: Object.fromEntries(["offsetTop", "pageScaleFactor", "deviceWidth", "deviceHeight", "scrollOffsetX", "scrollOffsetY", "timestamp"]
      .filter(key => typeof frame.metadata?.[key] === "number" && Number.isFinite(frame.metadata[key])).map(key => [key, frame.metadata[key]])), persisted: false };
  frames.push(row); inFlightWrites++;
  const writing = writeFile(path.join(output, filename), image, { mode: 0o600, flag: "wx" })
    .then(() => { row.persisted = true; })
    .catch(error => { markFailure(error); void stop("frame-write-error"); })
    .finally(() => { inFlightWrites--; writes.delete(writing); });
  writes.add(writing);
}
async function stop(why) {
  if (stopping) return stopping;
  stopRequested = true; accepting = false; reason = why; clearTimeout(timer);
  stopping = (async () => {
    // Stop is sent before draining writes. No disk queue can sit in front of it.
    if (ws?.readyState === WebSocket.OPEN) {
      for (const method of ["Page.stopScreencast", "Page.disable", "Runtime.disable", "Debugger.disable"]) {
        try { await send(method, {}, 2500); } catch (error) { markFailure(error); break; }
      }
    }
    await Promise.allSettled([...writes]);
    if (!frames.length) markFailure(new Error("No pixels captured"));
    try { await checkPins(); } catch (error) { markFailure(error); }
    try { checkProcess(); } catch (error) { markFailure(error); }
    try {
      const current = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2500) })).json();
      assert(current.some(row => row.id === target.id && row.url === target.url), "Selected renderer changed");
    } catch (error) { markFailure(error); }
    await collectTransportLog();
    ws?.terminate();
    for (const item of pending.values()) { clearTimeout(item.timeout); item.reject(new Error("Capture stopped")); }
    pending.clear();
    process.stdin.removeListener("data", onInput); process.stdin.pause();
    process.removeListener("SIGINT", onInterrupt); process.removeListener("SIGTERM", onTerminate);
    await writeFile(path.join(output, "capture.json"), JSON.stringify(manifest(), null, 2) + "\n", { mode: 0o600 });
    console.log(JSON.stringify({ status: "ended", output, reason, failed, frameCount: frames.length, encodedBytes: bytes, failure }));
    if (failed) process.exitCode = 1;
  })();
  return stopping;
}
const onInput = bytesReceived => { if (bytesReceived.toString().includes("stop")) void stop("operator-stop"); };
const onInterrupt = () => { void stop("operator-SIGINT"); }, onTerminate = () => { void stop("operator-SIGTERM"); };
process.stdin.on("data", onInput); process.stdin.resume();
process.on("SIGINT", onInterrupt); process.on("SIGTERM", onTerminate);
try {
  ws = new WebSocket(endpoint);
  ws.on("message", onMessage);
  ws.on("error", error => { markFailure(error); void stop("websocket-error"); });
  ws.on("close", () => { if (!stopRequested) { markFailure(new Error("CDP disconnected")); void stop("websocket-closed"); } });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { ws.terminate(); reject(new Error("CDP connection timed out")); }, 2500);
    ws.once("open", () => { clearTimeout(timeout); resolve(); });
    ws.once("error", error => { clearTimeout(timeout); reject(error); });
  });
  await send("Page.enable"); await send("Runtime.enable"); await send("Debugger.enable");
  assert(scripts.some(script => script.url === entryUrl), "Selected renderer module was not observed in the executing target");
  await send("Debugger.disable"); // Inspect initial loaded scripts before timing; do not leave the debugger active during Send.
  accepting = true;
  await send("Page.startScreencast", bounds);
  await writeFile(path.join(output, "started.json"), JSON.stringify(manifest(), null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ status: "ready", output, targetId: target.id, rendererUrl: target.url, encoding: bounds }));
  timer = setTimeout(() => { void stop("duration-limit"); }, durationMs);
} catch (error) {
  markFailure(error); await stop("startup-failed");
}
