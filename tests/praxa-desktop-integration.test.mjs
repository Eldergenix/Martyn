import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

let temporary, modules, timingClientFactory;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-desktop-integration-"));
  const outfile = path.join(temporary, "integration.mjs");
  await build({ stdin: { contents: `
    export { createAccountBoundPraxaClient } from "./source/shared/node/praxa-agent-client.ts";
    export { importPraxaDesktop } from "./source/node-agent-coordinator/praxa-migration.ts";
    export { projectPraxaDesktopMigration } from "./source/electron-main/account/praxa-desktop-migration-projection.ts";
    export { composePraxaCoordinator } from "./source/node-agent-coordinator/praxa-coordinator.ts";
    export { createPraxaApplication } from "./source/node-agent-coordinator/praxa-application.ts";
    export { SandSettingsStore } from "./source/shared/node/settings/sand-settings-store.ts";
  `, resolveDir: process.cwd(), loader: "ts" }, outfile, bundle: true, format: "esm", platform: "node", target: "node22", logLevel: "silent" });
  modules = await import(pathToFileURL(outfile).href);
});
async function admissionTimingClient() {
  if (timingClientFactory) return timingClientFactory;
  // The diagnostic fixture must exercise the changed SDK source, not its retained dist build.
  const timingOutfile = path.join(temporary, "admission-timing.mjs");
  const sdkSource = path.resolve(path.dirname(fileURLToPath(import.meta.resolve("@praxa/sdk"))), "../src/index.ts");
  await build({ stdin: { contents: 'export { createAccountBoundPraxaClient } from "./source/shared/node/praxa-agent-client.ts";',
    resolveDir: process.cwd(), loader: "ts" }, outfile: timingOutfile, bundle: true, format: "esm", platform: "node",
    target: "node22", logLevel: "silent", alias: { "@praxa/sdk": sdkSource } });
  timingClientFactory = (await import(pathToFileURL(timingOutfile).href)).createAccountBoundPraxaClient;
  return timingClientFactory;
}
after(async () => { await rm(temporary, { recursive: true, force: true }); });

const session = { userId: "owner-one", accountScope: "scope-one", epoch: 7,
  apiUrl: "https://praxa.example", productId: "praxa-ios", accessToken: "test-session-one" };

test("SDK responses and tokens cannot cross an account or session generation", async () => {
  let current = { ...session }, calls = 0;
  const client = modules.createAccountBoundPraxaClient({ session, getSession: async () => current,
    assertCurrent() {}, fetch: async (_url, init) => {
      calls++; assert.equal(init.headers.authorization, `Bearer ${session.accessToken}`);
      assert.equal(init.headers["x-praxa-product-id"], "praxa-ios");
      current = { ...session, epoch: session.epoch + 1 };
      return Response.json({ items: [] });
    } });
  await assert.rejects(client.agents.list(), /account changed/);
  current = { ...session, userId: "owner-two", accessToken: "test-session-two" };
  await assert.rejects(client.agents.list(), /account changed/);
  assert.equal(calls, 1);
});

test("observation timing leaves SSE consumption and account fencing intact when logging throws", async () => {
  const previousTrace = process.env.PRAXA_CLIENT_TRANSPORT_TRACE, originalInfo = console.info;
  const events = [], submissionId = "11111111-1111-4111-8111-111111111111";
  let current = { ...session }, readers = 0, fetches = 0;
  process.env.PRAXA_CLIENT_TRANSPORT_TRACE = "1";
  console.info = line => {
    if (typeof line === "string" && line.startsWith("[praxa-client-observation] ")) {
      events.push(JSON.parse(line.slice("[praxa-client-observation] ".length)));
      throw new Error("fixture logger unavailable");
    }
  };
  try {
    const createTimingClient = await admissionTimingClient();
    const event = { id: "terminal-one", submissionId, type: "submission.completed", data: {}, createdAt: "2026-10-11T00:00:00Z" };
    const client = createTimingClient({ session, getSession: async () => current, assertCurrent() {},
      fetch: async () => {
        fetches++;
        const response = new Response(`id: terminal-one\ndata: ${JSON.stringify(event)}\n\n`, { headers: { "content-type": "text/event-stream" } });
        const reader = response.body.getReader.bind(response.body);
        response.body.getReader = (...args) => { readers++; return reader(...args); };
        response.clone = () => { throw new Error("The observer must not clone or tee the response."); };
        if (fetches === 2) current = { ...session, epoch: session.epoch + 1 };
        return response;
      } });
    const received = [];
    for await (const item of client.platform.submissions.observe(submissionId, { reconnect: { maxAttempts: 0 } })) received.push(item);
    assert.deepEqual(received, [event]);
    assert.equal(readers, 1);
    assert.deepEqual(events.map(item => item.stage), ["fetch-start", "fetch-headers", "token-after-start", "token-after-complete"]);
    assert.ok(events.every(item => item.submissionId === submissionId && item.elapsedClock === "monotonic" && item.elapsedMs >= 0));
    assert.equal(JSON.stringify(events).includes(session.accessToken), false);
    await assert.rejects(async () => {
      for await (const _item of client.platform.submissions.observe(submissionId, { reconnect: { maxAttempts: 0 } })) {}
    }, /account changed/);
    assert.equal(readers, 1);
    assert.equal(events.at(-1).success, false);
    let checks = 0;
    const rejectedClient = createTimingClient({ session, getSession: async () => session,
      assertCurrent() { if (++checks === 3) throw new Error("fixture stale account before fetch"); },
      fetch: async () => { throw new Error("A fenced request must not fetch."); } });
    const markersBefore = events.length;
    await assert.rejects(async () => {
      for await (const _item of rejectedClient.platform.submissions.observe(submissionId, { reconnect: { maxAttempts: 0 } })) {}
    }, /stale account before fetch/);
    assert.equal(events.length, markersBefore);
  } finally {
    console.info = originalInfo;
    if (previousTrace === undefined) delete process.env.PRAXA_CLIENT_TRANSPORT_TRACE;
    else process.env.PRAXA_CLIENT_TRANSPORT_TRACE = previousTrace;
  }
});

test("queued admission timing suppresses wrapper spans for overlapping same-key attempts", { timeout: 3000 }, async () => {
  const previousTrace = process.env.PRAXA_CLIENT_TRANSPORT_TRACE, originalInfo = console.info;
  const events = [], gates = [], bothFetched = Promise.withResolvers();
  const conversationId = "11111111-1111-4111-8111-111111111111", nonce = "same-key-sensitive";
  const receipt = { id: "saved-submission", conversationId, model: "gpt-6-luna", status: "queued",
    createdAt: "2026-10-10T00:00:00Z", idempotencyKey: nonce };
  process.env.PRAXA_CLIENT_TRANSPORT_TRACE = "1";
  console.info = (line, ...args) => {
    if (typeof line === "string" && line.startsWith("[praxa-client-transport] ")) events.push(JSON.parse(line.slice(25)));
    else originalInfo(line, ...args);
  };
  try {
    let fetches = 0;
    const createTimingClient = await admissionTimingClient();
    const client = createTimingClient({ session, getSession: async () => session, assertCurrent() {},
      fetch: async () => {
        fetches++;
        if (fetches > 2) return Response.json(receipt);
        const gate = Promise.withResolvers(); gates.push(gate);
        if (gates.length === 2) bothFetched.resolve();
        return gate.promise;
      } });
    const input = { message: "fixture request", idempotencyKey: nonce };
    const first = client.platform.conversations.enqueue(conversationId, input);
    const second = client.platform.conversations.enqueue(conversationId, input);
    await bothFetched.promise;
    gates[0].resolve(Response.json(receipt)); await first;
    gates[1].resolve(Response.json(receipt)); await second;
    const wrapperStages = ["fetch-headers", "token-after-start", "token-after-complete"];
    assert.equal(events.some(event => wrapperStages.includes(event.stage)), false);
    assert.equal(events.some(event => event.stage === "wrapper-correlation-ambiguous"), true);
    assert.deepEqual(events.filter(event => event.stage === "request-complete").map(event => event.requestId), ["platform:1", "platform:2"]);
    await client.platform.conversations.enqueue(conversationId, input);
    assert.deepEqual(events.filter(event => wrapperStages.includes(event.stage)).map(event => event.requestId),
      ["platform:3", "platform:3", "platform:3"]);
    assert.equal(fetches, 3);
    assert.equal(JSON.stringify(events).includes(nonce), false);
    assert.equal(JSON.stringify(events).includes(session.accessToken), false);
  } finally {
    console.info = originalInfo;
    if (previousTrace === undefined) delete process.env.PRAXA_CLIENT_TRANSPORT_TRACE;
    else process.env.PRAXA_CLIENT_TRANSPORT_TRACE = previousTrace;
  }
});

function retainedCapture() {
  return modules.projectPraxaDesktopMigration({ sourceNamespace: "desktop:test", roster: [
    { id: "helper", name: "Helper", entityKind: "agent", description: "Helps\n\nInstructions:\nRemember the task", avatarShape: "circle" },
    { id: "chat-one", name: "Work", entityKind: "chat", ownerAgentId: "helper" },
  ], nativeTranscripts: new Map([["helper", [{ id: "message-one", kind: "message", role: "user", content: "Old host mirror", timestampMs: 1 }]]]),
  routedTranscripts: new Map([["helper", [{ id: "message-one", role: "user", content: "Retained actual prompt", timestampMs: 1 },
    { id: "reply-one", role: "assistant", content: "Saved reply", timestampMs: 2 },
    { id: "tool-secret", role: "tool", content: "not a historical user message", timestampMs: 3 }]]]) });
}

test("legacy projection retains agent instructions, chat ownership and newer text without importing execution", () => {
  const capture = retainedCapture();
  assert.equal(capture.request.agents.length, 1);
  assert.equal(capture.request.agents[0].instructions, "Remember the task");
  assert.equal(capture.profileConversations.helper, "profile:helper");
  assert.equal(capture.request.conversations.find(row => row.sourceId === "chat-one").sourceAgentId, "helper");
  assert.deepEqual(capture.request.messages.map(row => row.text), ["Retained actual prompt", "Saved reply"]);
  assert.equal(capture.request.agents[0].capabilities, undefined);
});

test("interrupted imports recover stable aliases before completion and retain the source", async () => {
  const dataDir = await mkdtemp(path.join(temporary, "owner-"));
  await writeFile(path.join(dataDir, "praxa-legacy-desktop-owner.json"), JSON.stringify({ version: 1, accountScope: session.accountScope }));
  await writeFile(path.join(dataDir, "inference-router-transcript.json"), "retained local bytes");
  const capture = retainedCapture(), requests = [];
  let interrupt = true;
  const client = { desktop: { import: async input => {
    requests.push(input);
    if (input.messages.length && interrupt) throw new Error("lost network response");
    return { agents: input.agents.map(row => ({ sourceId: row.sourceId, id: `canonical-agent-${row.sourceId}` })),
      conversations: input.conversations.map(row => ({ sourceId: row.sourceId, id: `canonical-chat-${row.sourceId}` })), historyCount: input.messages.length };
  } } };
  const options = { client, session, dataDir, capture: async () => capture, assertCurrent() {} };
  await assert.rejects(modules.importPraxaDesktop(options), /lost network/);
  const journalPath = path.join(dataDir, (await readdir(dataDir)).find(name => name.startsWith("praxa-desktop-import-")));
  assert.equal(JSON.parse(await readFile(journalPath, "utf8")).complete, false);
  interrupt = false;
  const recovered = await modules.importPraxaDesktop(options);
  assert.equal(recovered.aliases.get("helper"), "canonical-agent-helper");
  assert.equal(recovered.aliases.get("chat-one"), "canonical-chat-chat-one");
  assert.equal(recovered.preferredConversations.get("canonical-agent-helper"), "canonical-chat-profile:helper");
  assert.equal(JSON.parse(await readFile(journalPath, "utf8")).complete, true);
  assert.equal(requests.filter(input => input.agents.length).length, 1, "confirmed profiles must not be imported again");
  assert.equal(requests.filter(input => input.conversations.length).length, 1, "confirmed conversations must not be imported again");
  const count = requests.length;
  await modules.importPraxaDesktop({ ...options, capture: async () => { throw new Error("complete import must not reread old VM"); } });
  assert.equal(requests.length, count);
  assert.equal(await readFile(path.join(dataDir, "inference-router-transcript.json"), "utf8"), "retained local bytes");
  await assert.rejects(modules.importPraxaDesktop({ ...options, session: { ...session, accountScope: "another-scope" } }), /different account/);
});

test("E2B coordinator serves canonical agents through the SDK without a legacy gateway or local loop", async () => {
  const dataDir = await mkdtemp(path.join(temporary, "coordinator-"));
  const settings = new modules.SandSettingsStore(path.join(dataDir, "settings.json"));
  settings.scopeToAccount(session.accountScope);
  settings.setBoxRuntime("e2b");
  const originalFetch = globalThis.fetch, controlMethods = [], urls = [], frames = [];
  const connected = Promise.withResolvers(), reply = Promise.withResolvers();
  let handlers, exitCode;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)); urls.push(url.pathname);
    assert.equal(url.origin, session.apiUrl);
    assert.equal(init.headers.authorization, `Bearer ${session.accessToken}`);
    if (url.pathname === "/v1/agents") return Response.json({ items: [{ id: "canonical-profile", name: "Mobile Agent", capabilities: ["model"], revision: 0, editable: true }] });
    if (url.pathname === "/v1/conversations") return Response.json({ items: [] });
    throw new Error(`Unexpected SDK request ${url.pathname}`);
  };
  const post = frame => {
    frames.push(frame);
    if (frame.kind === "event" && frame.family === "coordinator-transport-state" && frame.payload.state === "connected") connected.resolve();
    if (frame.kind === "reply" && frame.requestId === "list") reply.resolve(frame.outcome);
  };
  const carrier = {
    bootstrap: { processConfig: { dataDir } },
    control: { close() {}, post(frame) {
      if (frame.kind !== "request") return;
      controlMethods.push(frame.method);
      const value = frame.method === "getPraxaAgentSession" ? session : frame.method === "readPraxaDesktopMigration"
        ? { request: { sourceNamespace: "desktop:test", agents: [], conversations: [], messages: [] }, profileConversations: {}, sourceIds: {} } : undefined;
      assert.notEqual(value, undefined, `No legacy control command ${frame.method}`);
      queueMicrotask(() => handlers.onControlFrame({ kind: "reply", requestId: frame.requestId, outcome: { status: "ok", value } }));
    } }, data: { post, close() {} }, mainData: { post() {}, close() {} },
    bind(value) { handlers = value; }, exitProcess(value) { exitCode = value; },
  };
  try {
    modules.composePraxaCoordinator(carrier);
    handlers.onDataFrame({ kind: "lifecycle", phase: "hello", protocolVersion: 1 });
    handlers.onDataFrame({ kind: "request", requestId: "list", method: "listAgents", args: {} });
    const result = await Promise.race([reply.promise, new Promise((_, reject) => setTimeout(() => reject(new Error("coordinator did not serve listAgents")), 1500).unref())]);
    assert.equal(result.status, "ok");
    assert.equal(result.value[0].id, "canonical-profile");
    assert.equal(result.value[0].name, "Mobile Agent");
    await connected.promise;
    assert.ok(urls.includes("/v1/agents"));
    assert.ok(controlMethods.every(method => ["getPraxaAgentSession", "readPraxaDesktopMigration"].includes(method)));
    assert.equal(frames.some(frame => frame.kind === "lifecycle" && frame.phase === "shutdown"), false);
  } finally { handlers?.onClosed(); globalThis.fetch = originalFetch; }
  assert.equal(exitCode, 0);
});

test("the composed desktop routes saved chat routines to their native or retained harness", async () => {
  const dataDir = await mkdtemp(path.join(temporary, "harness-routing-"));
  const settings = new modules.SandSettingsStore(path.join(dataDir, "settings.json"));
  settings.scopeToAccount(session.accountScope); settings.setBoxRuntime("e2b");
  settings.setPraxaAgentConfiguration({ apiUrl: session.apiUrl, productId: session.productId });
  const originalFetch = globalThis.fetch, calls = [], lifetime = new AbortController();
  const stamp = new Date().toISOString();
  let app;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)); calls.push(url.pathname);
    assert.equal(url.origin, session.apiUrl);
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${session.accessToken}`);
    if (url.pathname === "/v1/agents") return Response.json({ items: [
      { id: "assistant", name: "Praxa", capabilities: ["model"], revision: 1, editable: false },
      { id: "custom", name: "Retained", capabilities: ["model"], revision: 1, editable: true },
    ] });
    if (url.pathname === "/v1/conversations") return Response.json({ items: [{ id: "old-chat", agentId: "custom",
      productId: session.productId, kind: "direct", title: "Old", archived: false, revision: 1, createdAt: stamp, updatedAt: stamp }] });
    if (url.pathname === "/api/v1/conversations") return Response.json({ items: [{ id: "new-chat", userId: session.userId,
      productId: session.productId, title: "New", revision: 1, createdAt: stamp, updatedAt: stamp,
      metadata: { main: false, starred: false, archived: false } }] });
    if (url.pathname === "/api/v1/routines" || url.pathname === "/v1/routines") return Response.json({ items: [] });
    throw new Error(`Unexpected harness request ${url.pathname}`);
  };
  try {
    app = await modules.createPraxaApplication({ dataDir, signal: lifetime.signal, getSession: async () => session,
      capture: async () => ({ request: { sourceNamespace: "desktop:test", agents: [], conversations: [], messages: [] }, profileConversations: {}, sourceIds: {} }),
      postEvent() {}, onRoster() {} });
    const start = calls.length;
    assert.deepEqual((await app.dispatch("getAgentAutomations", { id: "new-chat" }, lifetime.signal)).value, []);
    assert.deepEqual(calls.slice(start), ["/api/v1/routines"]);
    const legacyStart = calls.length;
    assert.deepEqual((await app.dispatch("getAgentAutomations", { id: "old-chat" }, lifetime.signal)).value, []);
    assert.deepEqual(calls.slice(legacyStart), ["/v1/routines"]);
    const allStart = calls.length;
    assert.deepEqual((await app.dispatch("listAllAutomations", {}, lifetime.signal)).value, []);
    assert.deepEqual(calls.slice(allStart).sort(), ["/api/v1/routines", "/v1/routines"]);
  } finally { app?.dispose(); lifetime.abort(); globalThis.fetch = originalFetch; }
});

test("fresh Praxa startup disables history import and retains every old journal without parsing it", async () => {
  const journal = { version: 1, userId: session.userId, accountScope: session.accountScope, apiUrl: session.apiUrl,
    productId: session.productId, sourceNamespace: "desktop:test", complete: true,
    aliases: { "legacy-chat": "canonical-profile" }, preferredConversations: {} };
  const retained = [null, "{corrupt journal", JSON.stringify(journal), JSON.stringify({ ...journal, complete: false,
    inFlight: { digest: "a".repeat(64), field: "conversations", count: 1 } })];
  const journalName = `praxa-desktop-import-${createHash("sha256").update(JSON.stringify([session.apiUrl, session.productId, session.userId])).digest("hex")}.json`;
  const oldFetch = globalThis.fetch;
  let captureCount = 0, importCount = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/agents") return Response.json({ items: [{ id: "canonical-profile", name: "Mobile Agent", capabilities: ["model"], revision: 0, editable: true }] });
    if (url.pathname === "/v1/conversations" || url.pathname === "/api/v1/conversations") return Response.json({ items: [] });
    if (url.pathname === "/api/v1/runtime/prepare") return Response.json({ error: "unavailable" }, { status: 503 });
    if (url.pathname === "/v1/desktop/import") importCount++;
    throw new Error(`Unexpected remote effect ${url.pathname}`);
  };
  try {
    for (const prior of retained) {
      const dataDir = await mkdtemp(path.join(temporary, "fresh-"));
      const settings = new modules.SandSettingsStore(path.join(dataDir, "settings.json"));
      settings.scopeToAccount(session.accountScope); settings.setBoxRuntime("e2b");
      settings.setPraxaAgentConfiguration({ apiUrl: session.apiUrl, productId: session.productId });
      await writeFile(path.join(dataDir, "retained-local-note.txt"), "saved local data");
      if (prior !== null) await writeFile(path.join(dataDir, journalName), prior);
      const lifetime = new AbortController(), phases = [];
      let app;
      try {
        app = await modules.createPraxaApplication({ dataDir, signal: lifetime.signal,
          getSession: async () => session, onRoster() {}, postEvent(family, value) {
            if (family === "praxa-desktop-import") phases.push(value.phase);
          }, capture: async () => { captureCount++; throw new Error("Fresh startup must not read the retained source"); } });
        const status = (await app.dispatch("getPraxaDesktopImportStatus", undefined, lifetime.signal)).value;
        assert.equal(status.phase, "disabled"); assert.equal(status.retryable, false); assert.equal(status.legacyDataRetained, true);
        assert.equal((await app.dispatch("listAgents", {}, lifetime.signal)).value[0].name, "Mobile Agent");
        const retried = (await app.dispatch("retryPraxaDesktopImport", undefined, lifetime.signal)).value;
        assert.equal(retried.phase, "disabled"); assert.equal(retried.retryable, false);
        assert.deepEqual(phases, ["disabled"]);
        assert.deepEqual((await app.dispatch("getPraxaDesktopImportAliases", undefined, lifetime.signal)).value, { aliases: {} });
        await assert.rejects(app.dispatch("getActiveAgent", { id: "legacy-chat" }, lifetime.signal), /Choose an existing agent or chat/);
        assert.equal(await readFile(path.join(dataDir, "retained-local-note.txt"), "utf8"), "saved local data");
        if (prior === null) await assert.rejects(readFile(path.join(dataDir, journalName)), { code: "ENOENT" });
        else assert.equal(await readFile(path.join(dataDir, journalName), "utf8"), prior);
        settings.scopeToAccount("another-account");
        await assert.rejects(app.dispatch("getPraxaDesktopImportStatus", undefined, lifetime.signal), /account or Computer changed/);
      } finally { app?.dispose(); lifetime.abort(); }
    }
    assert.equal(captureCount, 0); assert.equal(importCount, 0);
  } finally { globalThis.fetch = oldFetch; }
});
