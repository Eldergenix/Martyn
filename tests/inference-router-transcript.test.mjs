import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function assignedIdentity(instructions) {
  const match = /Your assigned bot identity is (\{[^\n]+\})\. Use this identity/.exec(instructions);
  assert.ok(match, "the request declares one trusted bot identity");
  return JSON.parse(match[1]);
}

async function loadModule(entryName = "inference-router") {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-inference-router-transcript-"));
  const output = path.join(temporary, "inference-router.mjs");
  await build({
    entryPoints: [path.join(repoRoot, `source/node-agent-coordinator/${entryName}.ts`)],
    outfile: output,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
  });
  const module = await import(`${pathToFileURL(output).href}?${Date.now()}`);
  return { module, dispose: () => rm(temporary, { recursive: true, force: true }) };
}

test("routed transcript preserves structured MCP mention rich text across reload", async () => {
  const loaded = await loadModule();
  try {
    const richText = JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph", content: [
        { type: "mention", attrs: { id: "mcp:3213107", label: "Gmail" } },
        { type: "text", text: " what's new?" },
      ] }],
    });
    const store = loaded.module.parseInferenceRouterTranscriptStore({
      schemaVersion: 2,
      agents: {
        agent: [{
          provider: "codex",
          role: "user",
          content: "@Gmail what's new?",
          richText,
          id: "t1u",
          clientNonce: "nonce-1",
          timestampMs: 123,
        }],
      },
    });
    const projected = loaded.module.projectInferenceRouterTranscriptEntry(store.agents.agent[0]);
    assert.equal(projected.richText, richText);
    assert.deepEqual(JSON.parse(projected.richText).content[0].content[0], {
      type: "mention",
      attrs: { id: "mcp:3213107", label: "Gmail" },
    });
  } finally {
    await loaded.dispose();
  }
});

test("native citations persist through streamed updates and a reopened conversation without exposing provider replay", async () => {
  const loaded = await loadModule();
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "grok-routed-citations-"));
  const events = [];
  let providerCalls = 0, router;
  const reply = "The approved finding.citeturn0search0";
  const metadata = {
    responseId: "resp-cited",
    sources: [
      { id: "source-web", type: "url", title: "Official reference", url: "https://example.test/reference" },
      { id: "source-file", type: "file", title: "PRIVATE_UNAUTHORIZED_FILENAME", fileId: "file-not-in-this-room", filename: "PRIVATE_UNAUTHORIZED_FILENAME" },
    ],
    citations: [
      { sourceId: "source-web", outputItemId: "message-original", contentIndex: 0, startIndex: 0, endIndex: 20 },
      { sourceId: "source-file", outputItemId: "message-original", contentIndex: 0 },
    ],
    activities: [{ id: "search-1", type: "web_search_call", status: "completed" }],
    encrypted_content: "PRIVATE_ENCRYPTED_REASONING",
  };
  const expectedMetadata = { responseId: metadata.responseId, sources: [metadata.sources[0], { id: "source-file", type: "file", title: "Source unavailable" }], citations: metadata.citations, activities: metadata.activities };
  const options = {
    dataDir,
    postEvent: (family, payload) => events.push({ family, ...payload }),
    dispatchRemote: async method => {
      if (method === "listAgents") return [{ id: "a", name: "Ada" }];
      if (method === "getAgentTranscriptTail") return { entries: [] };
      if (method === "listRoutedMcpTools") return [];
      throw new Error(`Unexpected ${method}`);
    },
    runProvider: async (_provider, _messages, turn) => {
      providerCalls++;
      assert.ok(turn.nativeTools.some(tool => tool.type === "web_search"));
      turn.onTextDelta(reply, reply);
      turn.onResponseMetadata(metadata);
      return reply;
    },
  };
  try {
    await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: "openai" }));
    router = loaded.module.createCoordinatorInferenceRouter(options);
    await router.dispatch("sendPrompt", { agentId: "a", prompt: "Search the web for the official reference.", clientNonce: "cited-message" });
    await waitFor(() => !router.isAgentBusy("a"));
    const streamed = events.find(event => event.family === "transcript" && event.entry?.streaming === true && event.entry.responseMetadata != null);
    assert.deepEqual(streamed.entry.responseMetadata, expectedMetadata);
    assert.equal(streamed.entry.message.content, "The approved finding.");
    const saved = JSON.parse(await readFile(path.join(dataDir, "inference-router-transcript.json"), "utf8"));
    const assistant = saved.agents.a.find(entry => entry.role === "assistant");
    assert.deepEqual(assistant.responseMetadata, expectedMetadata);
    assert.doesNotMatch(JSON.stringify(saved), /PRIVATE_ENCRYPTED_REASONING|PRIVATE_UNAUTHORIZED_FILENAME/);
    router.dispose();
    router = loaded.module.createCoordinatorInferenceRouter(options);
    const tail = (await router.dispatch("getAgentTranscriptTail", { id: "a" })).value.entries;
    const reopened = tail.find(entry => entry.kind === "send-message");
    assert.deepEqual(reopened.responseMetadata, expectedMetadata);
    assert.equal(reopened.message.content, "The approved finding.");
    assert.equal(reopened.responseMetadata.citations[0].outputItemId, "message-original");
    assert.equal(reopened.responseMetadata.citations[0].endIndex, 20, "offsets remain tied to their original output item");
    assert.equal(providerCalls, 1, "opening saved provenance never regenerates the response");
  } finally {
    router?.dispose();
    await rm(dataDir, { recursive: true, force: true });
    await loaded.dispose();
  }
});

test("selected references resolve real skill, app tools, chat history and indexed file context", async () => {
  const loaded = await loadModule("composer-reference-context");
  const calls = [];
  const richText = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [
    { type: "workflowReference", attrs: { id: "summarize", label: "Summarize" } },
    { type: "mention", attrs: { id: "research", label: "Research" } },
    { type: "contextReference", attrs: { kind: "app", id: "praxa:gmail:conn-1", label: "Gmail" } },
    { type: "contextReference", attrs: { kind: "file", id: "research:attachment-1", sourceAgentId: "research", entryId: "attachment-1", label: "notes.md", path: "/private/forged-path" } },
  ] }] });
  try {
    const context = await loaded.module.resolveComposerReferenceContext({
      agentId: "current", richText,
      tools: [{ providerIdentifier: "praxa:gmail:conn-1", name: "GMAIL_FETCH_EMAILS" }, { providerIdentifier: "other", name: "OTHER_TOOL" }],
      localEntries: () => [{ kind: "message", role: "assistant", content: "Local result" }],
      dispatchRemote: async (method, args) => {
        calls.push([method, args]);
        if (method === "listAgents") return [{ id: "research", name: "Research", description: "Research helper" }];
        if (method === "getAgentWorkflows") return [{ id: "summarize", name: "Summarize", body: "Summarize the cited sources.", isEnabledForAgent: true }];
        if (method === "getAgentTranscriptTail") return { entries: [{ kind: "message", role: "user", content: "Find primary sources" }] };
        if (method === "searchMedia") return [{ agentId: "research", entryId: "attachment-1", fileName: "notes.md" }];
        if (method === "getAgentThread") return { entries: [{ id: "attachment-1", kind: "user-attachment", file_path: "/agent/attachments/notes.md" }] };
        if (method === "readAttachmentText") return { kind: "text", text: "Source notes" };
        throw new Error(`Unexpected ${method}`);
      },
    });
    assert.match(context, /Summarize the cited sources/);
    assert.match(context, /Find primary sources/);
    assert.match(context, /Local result/);
    assert.match(context, /praxa:gmail:conn-1/);
    assert.match(context, /GMAIL_FETCH_EMAILS/);
    assert.doesNotMatch(context, /OTHER_TOOL/);
    assert.match(context, /Source notes/);
    assert.deepEqual(calls.find(([method]) => method === "readAttachmentText")[1], { path: "/agent/attachments/notes.md", agentId: "research" });
    assert.doesNotMatch(JSON.stringify(calls), /forged-path/);
  } finally { await loaded.dispose(); }
});

test("unindexed file identities and disabled skills fail before attachment reads", async () => {
  const loaded = await loadModule("composer-reference-context");
  const calls = [];
  try {
    const fileDocument = JSON.stringify({ type: "doc", content: [{ type: "contextReference", attrs: { kind: "file", id: "forged", sourceAgentId: "other", entryId: "missing", label: "secret.txt", path: "/private/secret.txt" } }] });
    await assert.rejects(loaded.module.resolveComposerReferenceContext({
      agentId: "current", richText: fileDocument, tools: [],
      dispatchRemote: async (method) => { calls.push(method); return []; },
    }), /no longer available/);
    assert.deepEqual(calls, ["searchMedia"]);
    const skillDocument = JSON.stringify({ type: "doc", content: [{ type: "workflowReference", attrs: { id: "disabled", label: "Disabled" } }] });
    await assert.rejects(loaded.module.resolveComposerReferenceContext({
      agentId: "current", richText: skillDocument, tools: [],
      dispatchRemote: async () => [{ id: "disabled", body: "Must not run", isEnabledForAgent: false }],
    }), /no longer available/);
  } finally { await loaded.dispose(); }
});

test("routed transcript rejects malformed rich text carriers", async () => {
  const loaded = await loadModule();
  try {
    const store = loaded.module.parseInferenceRouterTranscriptStore({
      schemaVersion: 2,
      agents: {
        agent: [{ provider: "codex", role: "user", content: "@Gmail", richText: {}, id: "t1u", timestampMs: 123 }],
      },
    });
    assert.deepEqual(store.agents.agent, []);
  } finally {
    await loaded.dispose();
  }
});

async function waitFor(predicate) {
  const deadline = Date.now() + 3_000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("The routed turn did not settle");
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test("sent-message edits preserve immutable context, exact admissions and selected branch continuation", async () => {
  const loaded = await loadModule();
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "grok-routed-message-edit-"));
  const storePath = path.join(dataDir, "inference-router-transcript.json");
  const events = [], requests = [];
  let router, group = false, stoppedStarted = false, attemptedTool = false, nativeActivity = {};
  let rosterReads = 0, nativeStartOnRosterRead = Infinity;
  let nativeEntries = [{ kind: "message", id: "t0u", role: "user", content: "NATIVE_PREFIX_TOKEN", timestampMs: 1 }];
  const accountSettings = (account = "account-a", provider = "openai") => writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: provider, mcpCustomInstructionsAccountScope: account }));
  const rich = text => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [
    { type: "mention", attrs: { id: "mcp:3213107", label: "Gmail", logoUrl: "https://example.test/gmail.svg" } }, { type: "text", text },
  ] }] });
  const appTool = { providerIdentifier: "3213107", name: "read_note", toolName: "read_note", inputSchema: { type: "object" } };
  const options = {
    dataDir, postEvent: (family, payload) => events.push({ family, ...payload }),
    dispatchRemote: async method => {
      if (method === "listAgents") {
        rosterReads++;
        return [{ id: "a", name: "Ada", ...nativeActivity, ...(rosterReads >= nativeStartOnRosterRead ? { isRunning: true } : {}), ...(group ? { isGroup: true, memberIds: ["b"] } : {}) }, { id: "b", name: "Ben" }];
      }
      if (["getAgentTranscriptTail", "getAgentTranscriptWindow", "openAgentTail"].includes(method)) return { entries: nativeEntries, threadCounts: {} };
      if (method === "getAgentTranscript") return nativeEntries;
      if (method === "listRoutedMcpTools") return [appTool];
      if (method === "executeRoutedMcpTool") {
        const saved = JSON.parse(await readFile(storePath, "utf8"));
        assert.equal(saved.agents.a.findLast(entry => entry.role === "user").editTurn.hasAction, true, "record the attempt before dispatching an action");
        attemptedTool = true;
        return { result: { case: "success", value: { content: [{ type: "text", text: "actual note" }] } } };
      }
      throw new Error(`Unexpected ${method}`);
    },
    runProvider: async (_provider, messages, turn) => {
      const call = requests.length + 1;
      requests.push({ messages: structuredClone(messages), inputItems: structuredClone(turn.inputItems) });
      if (messages.at(-1).content.includes("stop this turn")) {
        stoppedStarted = true; turn.onTextDelta("Partial", "Partial");
        await new Promise((resolve, reject) => turn.signal.addEventListener("abort", () => reject(new Error("Stopped")), { once: true }));
      }
      const reply = `Reply for call ${call}`;
      const action = messages.at(-1).content.includes("perform a tool action");
      if (action) await turn.executeTool(appTool, {}, "effect-call");
      turn.onTextDelta(reply, reply);
      await turn.onResponseState({ responseId: `response-${call}`, inputItems: [
        ...(turn.inputItems ?? messages.map(message => ({ role: message.role, content: message.content }))),
        ...(action ? [{ type: "function_call", call_id: "effect-call", name: appTool.name, arguments: "{}" }, { type: "function_call_output", call_id: "effect-call", output: "actual note" }] : []),
        { type: "reasoning", id: `reason-${call}`, encrypted_content: `PRIVATE_REASON_${call}` },
        { type: "message", role: "assistant", content: [{ type: "output_text", text: reply }] },
      ] });
      return reply;
    },
  };
  const editRequest = (state, nonce, prompt, richText = null) => ({ agentId: "a", messageId: state.source.messageId,
    expectedHistoryToken: state.historyToken, expectedSourceInputVersion: state.source.inputVersion, clientNonce: nonce, prompt, richText, attachmentPaths: [], attachmentNames: [] });
  const state = async () => (await router.dispatch("getUserMessageEditState", { agentId: "a" })).value;
  const send = async (prompt, nonce, richText) => {
    await router.dispatch("sendPrompt", { agentId: "a", prompt, clientNonce: nonce, ...(richText == null ? {} : { richText }) });
    await waitFor(() => !router.isAgentBusy("a"));
  };
  try {
    await accountSettings(); router = loaded.module.createCoordinatorInferenceRouter(options);
    assert.equal((await state()).supported, false, "legacy or missing snapshots never manufacture an edit capability");
    await send("Keep this earlier context.", "prefix");
    const originalRich = rich(" original request"), editedRich = rich(" revised request");
    await send("@Gmail original request", "source", originalRich);
    const capability = await state();
    assert.equal(capability.supported, true); assert.equal(capability.source.richText, originalRich);
    assert.ok(JSON.stringify(requests[1].inputItems).includes("PRIVATE_REASON_1"), "the source turn actually resumed its preceding private state");
    const before = JSON.parse(await readFile(storePath, "utf8"));
    const original = before.agents.a.find(entry => entry.id === capability.source.messageId);
    const originalReply = before.agents.a.find(entry => entry.id === original.id.replace(/u$/, "s0"));
    const request = editRequest(capability, "edited", "@Gmail revised request", editedRich);
    await assert.rejects(router.dispatch("editUserMessage", { ...request, expectedSourceInputVersion: "0".repeat(64) }), /changed/);
    await assert.rejects(router.dispatch("editUserMessage", { ...request, expectedHistoryToken: "0".repeat(64) }), /changed/);
    await accountSettings("account-b"); assert.equal((await state()).supported, false);
    await assert.rejects(router.dispatch("editUserMessage", request), /account|context|branch/);
    await accountSettings("account-a", "openrouter"); assert.equal((await state()).supported, false);
    await assert.rejects(router.dispatch("editUserMessage", request), /provider/);
    await accountSettings(); group = true; assert.equal((await state()).supported, false);
    await assert.rejects(router.dispatch("editUserMessage", request), /conversation context/); group = false;
    for (const field of ["isRunning", "isComposingMessage", "awaitingUserResponse"]) {
      nativeActivity = { [field]: true }; assert.equal((await state()).supported, false);
      await assert.rejects(router.dispatch("editUserMessage", request), /current work and approvals/);
    }
    nativeActivity = {};
    nativeEntries = [...nativeEntries, { kind: "message", id: "native-new", role: "user", content: "changed native history", timestampMs: 2 }];
    assert.equal((await state()).supported, false);
    await assert.rejects(router.dispatch("editUserMessage", request), /native conversation/); nativeEntries = nativeEntries.slice(0, 1);
    nativeStartOnRosterRead = rosterReads + 2;
    await assert.rejects(router.dispatch("editUserMessage", request), /current work and approvals/, "the owner is checked again at commit after snapshot loading");
    nativeStartOnRosterRead = Infinity;
    assert.equal(JSON.parse(await readFile(storePath, "utf8")).editBranches, undefined, "a newly busy native owner cannot commit a branch");

    const accepted = (await router.dispatch("editUserMessage", request)).value;
    assert.equal(accepted.accepted, true); assert.equal(accepted.originalMessageId, original.id); assert.notEqual(accepted.messageId, original.id);
    const clearIndex = events.findIndex(event => event.type === "cleared");
    assert.ok(clearIndex >= 0); assert.equal(events[clearIndex + 1].type, "snapshot");
    assert.equal(events[clearIndex + 1].branchChanged, true); assert.equal(events[clearIndex + 1].nextBeforeSeq, null);
    assert.ok(events[clearIndex + 1].entries.some(entry => entry.id === "t0u"), "the complete baseline keeps the frozen native prefix");
    assert.ok(events[clearIndex + 1].entries.some(entry => entry.id === accepted.messageId));
    assert.ok(!events[clearIndex + 1].entries.some(entry => entry.id === original.id || entry.id === originalReply.id));
    assert.deepEqual((await router.dispatch("editUserMessage", request)).value, accepted, "an immediate exact retry recovers the one saved admission");
    await waitFor(() => !router.isAgentBusy("a"));
    assert.equal(requests.length, 3);
    assert.ok(JSON.stringify(requests[2]).includes("PRIVATE_REASON_1"));
    assert.doesNotMatch(JSON.stringify(requests[2]), /original request|Reply for call 2|PRIVATE_REASON_2/);
    assert.ok(requests[2].messages.at(-1).content.includes("@Gmail revised request"));
    let saved = JSON.parse(await readFile(storePath, "utf8"));
    assert.deepEqual(saved.agents.a.find(entry => entry.id === original.id), original, "the original user identity, receipts and input remain immutable");
    assert.deepEqual(saved.agents.a.find(entry => entry.id === originalReply.id), originalReply, "the original outcome is retained rather than deleted");
    assert.equal(saved.agents.a.find(entry => entry.id === accepted.messageId).richText, editedRich);
    assert.doesNotMatch(JSON.stringify(saved), /PRIVATE_REASON_/);
    await assert.rejects(router.dispatch("editUserMessage", { ...request, prompt: "different draft" }), /nonce/);
    router.dispose(); router = loaded.module.createCoordinatorInferenceRouter(options);
    assert.deepEqual((await router.dispatch("editUserMessage", request)).value, accepted, "a lost reply recovers the admission after reload without rerunning it");
    assert.equal(requests.length, 3);
    await accountSettings("account-a", "cursor");
    await assert.rejects(router.dispatch("sendPrompt", { agentId: "a", prompt: "wrong provider context", clientNonce: "unsupported-branch" }), /local OpenAI/);
    await accountSettings("account-a", "openrouter");
    await assert.rejects(router.dispatch("sendPrompt", { agentId: "a", prompt: "wrong provider context", clientNonce: "unsupported-branch" }), /local OpenAI/);
    await accountSettings();
    assert.equal(requests.length, 3, "unsupported providers never append or execute against the original native history");

    await send("A later branch request.", "continuation");
    assert.doesNotMatch(JSON.stringify(requests[3]), /original request|Reply for call 2|PRIVATE_REASON_2/);
    assert.match(JSON.stringify(requests[3].messages), /NATIVE_PREFIX_TOKEN|revised request/);
    const later = await state(); assert.equal(later.supported, true); assert.equal(later.branchId, accepted.branchId);
    saved = JSON.parse(await readFile(storePath, "utf8"));
    const laterOriginal = saved.agents.a.find(entry => entry.id === later.source.messageId);
    const second = (await router.dispatch("editUserMessage", editRequest(later, "second-edit", "A revised later branch request."))).value;
    await waitFor(() => !router.isAgentBusy("a"));
    assert.equal(second.previousBranchId, accepted.branchId); assert.notEqual(second.branchId, accepted.branchId);
    assert.doesNotMatch(JSON.stringify(requests[4]), /original request|Reply for call 2|PRIVATE_REASON_2|PRIVATE_REASON_4/);
    saved = JSON.parse(await readFile(storePath, "utf8"));
    assert.deepEqual(saved.agents.a.find(entry => entry.id === laterOriginal.id), laterOriginal);
    const pages = []; let page = (await router.dispatch("getAgentTranscriptTail", { id: "a", limit: 2 })).value;
    while (true) { pages.unshift(...page.entries); if (page.nextBeforeSeq == null) break; page = (await router.dispatch("getAgentTranscriptTail", { id: "a", limit: 2, beforeSeq: page.nextBeforeSeq })).value; }
    assert.ok(pages.some(entry => entry.id === "t0u") && pages.some(entry => entry.id === accepted.messageId));
    assert.ok(!pages.some(entry => [original.id, originalReply.id, laterOriginal.id].includes(entry.id)));
    assert.doesNotMatch(JSON.stringify(pages), /PRIVATE_REASON_/);

    await send("perform a tool action", "action");
    assert.equal(attemptedTool, true); assert.equal((await state()).supported, false, "action-bearing turns cannot be replayed as edits");
    await router.dispatch("sendPrompt", { agentId: "a", prompt: "stop this turn", clientNonce: "stop" });
    await waitFor(() => stoppedStarted); assert.equal((await state()).supported, false);
    await router.dispatch("cancelPrompt", { agentId: "a", clientNonce: "stop" });
    await waitFor(() => !router.isAgentBusy("a")); assert.equal((await state()).supported, false, "a partial stopped response is not a successful settlement");
  } finally { router?.dispose(); await rm(dataDir, { recursive: true, force: true }); await loaded.dispose(); }
});

test("connector discovery failure allows routed replies and retries discovery on the next turn", async () => {
  const loaded = await loadModule();
  try {
    for (const provider of ["openai", "claude-code"]) {
      const dataDir = await mkdtemp(path.join(os.tmpdir(), "grok-discovery-outage-"));
      const events = [];
      const tools = [{ name: "read_notes", providerIdentifier: "local-notes", toolName: "read_notes", inputSchema: { type: "object" } }];
      let discoveryCalls = 0;
      let executionCalls = 0;
      let providerCalls = 0;
      let settled = 0;
      await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: provider }));
      const router = loaded.module.createCoordinatorInferenceRouter({
        dataDir,
        postEvent: (family, payload) => {
          events.push({ family, ...payload });
          if (family === "agents" && payload.agents.find(agent => agent.id === "a")?.isRunning === false) settled++;
        },
        dispatchRemote: async method => {
          if (method === "listAgents") return [{ id: "a", name: "Ada" }];
          if (method === "getAgentTranscriptTail") return { entries: [] };
          if (method === "listRoutedMcpTools") {
            if (++discoveryCalls === 1) throw new Error("main-execution-failure: fetch failed");
            return tools;
          }
          if (method === "executeRoutedMcpTool") {
            executionCalls++;
            throw new Error("main-execution-failure: action denied");
          }
          throw new Error(`Unexpected ${method}`);
        },
        runProvider: async (_provider, messages, options) => {
          providerCalls++;
          if (providerCalls === 1) {
            assert.match(options.instructions, /Connected app discovery failed for this turn/);
            if (provider === "openai") {
              assert.equal(options.mcpServerUrl, undefined);
              assert.ok(options.tools.some(tool => tool.name === "grok_select_computer_target"));
              assert.ok(options.tools.some(tool => tool.name === "grok_search_conversation"));
              assert.ok(!options.tools.some(tool => tool.name === "read_notes"));
              assert.ok(!options.nativeTools.some(tool => tool.type === "tool_search"));
              assert.equal(typeof options.computer, "function");
              assert.match(messages.at(-1).content, /No authenticated tools for this app are currently available/);
            } else {
              const listed = await (await fetch(options.mcpServerUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "tools/list" }) })).json();
              assert.ok(!listed.result.tools.some(tool => tool.name === "read_notes"));
              assert.ok(listed.result.tools.some(tool => tool.name === "grok_search_conversation"));
            }
          } else if (provider === "openai") {
            assert.ok(!options.tools.some(tool => tool.name === "read_notes"), "connected tools load through authorized discovery");
            assert.doesNotMatch(options.instructions, /Connected app discovery failed for this turn/);
            const matches = await options.toolSearch({ arguments: { query: "read_notes" } });
            const discovered = matches.find(tool => tool.source.name === "read_notes");
            assert.ok(discovered);
            assert.equal(discovered.source.nativeDiscoveredName, discovered.name);
            assert.equal(discovered.source.providerIdentifier, tools[0].providerIdentifier);
            await assert.rejects(options.executeTool(discovered.source, {}, "denied-action"), /main-execution-failure: action denied/);
          } else {
            for (let id = 1; id <= 2; id++) {
              const response = await fetch(options.mcpServerUrl, {
                method: "POST", headers: { "content-type": "application/json" },
                body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list" }),
              });
              const result = await response.json();
              assert.equal(result.result.tools[0].name, tools[0].name);
            }
          }
          const reply = `reply-${providerCalls}`;
          options.onTextDelta(reply, reply);
          return reply;
        },
      });
      try {
        const richText = JSON.stringify({ type: "doc", content: [{ type: "contextReference", attrs: { kind: "app", id: "local-notes", label: "Notes" } }] });
        await router.dispatch("sendPrompt", { agentId: "a", prompt: "Hello", clientNonce: "outage", ...(provider === "openai" ? { richText } : {}) });
        await waitFor(() => settled === 1);
        assert.equal(providerCalls, 1, "optional discovery must not prevent inference");
        await router.dispatch("sendPrompt", { agentId: "a", prompt: "Hello again", clientNonce: "recovered" });
        await waitFor(() => settled === 2);
        assert.equal(providerCalls, 2);
        assert.equal(discoveryCalls, 2, "retry on a new turn, but reuse that turn's inventory in the MCP bridge");
        assert.equal(executionCalls, provider === "openai" ? 1 : 0, "explicit tool failures must remain errors without replay");
        const saved = JSON.parse(await readFile(path.join(dataDir, "inference-router-transcript.json"), "utf8"));
        assert.deepEqual(saved.agents.a.filter(entry => entry.role === "assistant").map(entry => entry.content), ["reply-1", "reply-2"]);
        assert.doesNotMatch(JSON.stringify(events), /Router error|Response failed/);
      } finally {
        await router.dispatch("cancelPrompt", { agentId: "a" });
        await rm(dataDir, { recursive: true, force: true });
      }
    }
  } finally { await loaded.dispose(); }
});

test("cancelling failed connector discovery does not start inference or persist a router error", async () => {
  const loaded = await loadModule();
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "grok-discovery-cancel-"));
  let rejectDiscovery;
  let settled = false;
  let providerCalls = 0;
  const router = loaded.module.createCoordinatorInferenceRouter({
    dataDir,
    postEvent: (family, payload) => {
      if (family === "agents" && payload.agents.find(agent => agent.id === "a")?.isRunning === false) settled = true;
    },
    dispatchRemote: async method => {
      if (method === "listAgents") return [{ id: "a", name: "Ada" }];
      if (method === "getAgentTranscriptTail") return { entries: [] };
      if (method === "listRoutedMcpTools") return new Promise((_resolve, reject) => { rejectDiscovery = reject; });
      throw new Error(`Unexpected ${method}`);
    },
    runProvider: async () => { providerCalls++; return "Must not run"; },
  });
  try {
    await router.dispatch("sendPrompt", { agentId: "a", prompt: "Hello", clientNonce: "cancel-discovery" });
    await waitFor(() => rejectDiscovery != null);
    await router.dispatch("cancelPrompt", { agentId: "a", clientNonce: "cancel-discovery" });
    rejectDiscovery(new Error("main-execution-failure: fetch failed"));
    await waitFor(() => settled);
    assert.equal(providerCalls, 0);
    const saved = JSON.parse(await readFile(path.join(dataDir, "inference-router-transcript.json"), "utf8"));
    assert.equal(saved.agents.a.length, 1);
    assert.equal(saved.agents.a[0].role, "user");
  } finally {
    await router.dispatch("cancelPrompt", { agentId: "a" });
    await rm(dataDir, { recursive: true, force: true });
    await loaded.dispose();
  }
});

test("group turns use live member personas, one user entry, isolated room history and durable nonce replay protection", async () => {
  const loaded = await loadModule();
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "grok-persona-turn-"));
  const roster = [
    { id: "ada", name: "Ada", description: "Check the calculations." },
    { id: "bea", name: "Bea", description: "Review the writing." },
    { id: "room", name: "Review team", description: "Review the proposal.", isGroup: true, memberIds: ["ada", "bea"] },
  ];
  const calls = [];
  const events = [];
  let settled = 0;
  const routerOptions = {
    dataDir,
    postEvent: (family, payload) => {
      events.push({ family, ...payload });
      if (family === "agents" && payload.agents.find(agent => agent.id === payload.activeAgentId)?.isRunning === false) settled += 1;
    },
    dispatchRemote: async method => {
      if (method === "listAgents") return roster;
      if (method === "getAgentTranscriptTail") return { entries: [] };
      if (method === "listRoutedMcpTools") return [];
      throw new Error(`Unexpected ${method}`);
    },
    runProvider: async (provider, messages, options) => {
      calls.push({ provider, messages, instructions: options.instructions });
      const text = options.instructions.includes("This is a follow-up within the same user turn") ? "(pass)" : `reply-${calls.length}`;
      options.onTextDelta(text, text);
      return text;
    },
  };
  try {
    const personalization = { enabled: true, personality: "friendly", preferredName: "Casey", aboutYou: "I work on robotics.", customInstructions: "Use metric units." };
    await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ version: 1, personalization }));
    await writeFile(path.join(dataDir, "inference-router-transcript.json"), JSON.stringify({ schemaVersion: 2, agents: {
      ada: [{ provider: "openai", role: "user", content: "Private DM secret", id: "t0u", timestampMs: 1 }],
    } }));
    let router = loaded.module.createCoordinatorInferenceRouter(routerOptions);
    const first = { agentId: "room", prompt: "Review this proposal", clientNonce: "group-nonce" };
    await Promise.all([router.dispatch("sendPrompt", first), router.dispatch("sendPrompt", first)]);
    await waitFor(() => settled === 1);
    assert.equal(calls.length, 3);
    assert.deepEqual(assignedIdentity(calls[0].instructions), { id: "ada", name: "Ada" });
    assert.doesNotMatch(calls[0].instructions, /Check the calculations/);
    assert.match(calls[0].messages[0].content, /Check the calculations/);
    assert.deepEqual(assignedIdentity(calls[1].instructions), { id: "bea", name: "Bea" });
    assert.doesNotMatch(calls[1].instructions, /Review the writing/);
    assert.match(calls[1].messages[0].content, /Review the writing/);
    assert.equal(calls[0].messages.length, 2);
    assert.equal(JSON.parse(calls[0].messages[0].content).kind, "application_reference_context");
    assert.equal(calls[0].messages.at(-1).content, "Review this proposal");
    assert.match(calls[1].messages.at(-1).content, /Group speaker: Ada; bot id: ada/);
    assert.match(calls[1].messages.at(-1).content, /reply-1/);
    assert.match(calls[2].messages.at(-1).content, /Group speaker: Bea; bot id: bea/);
    assert.match(calls[2].instructions, /This is a follow-up within the same user turn/);
    for (const call of calls) {
      assert.doesNotMatch(call.instructions, /warm, approachable, and conversational|Casey|I work on robotics|Use metric units/);
      const preferences = JSON.parse(call.messages[0].content).savedUserPreferences.userPreferences;
      assert.match(preferences, /warm, approachable, and conversational/);
      assert.match(preferences, /Casey/);
      assert.match(preferences, /I work on robotics/);
      assert.match(preferences, /Use metric units/);
      assert.match(preferences, /preserving your own agent name, profile, and role/);
    }
    assert.doesNotMatch(JSON.stringify(calls), /Private DM secret/);
    assert.equal(events.filter(event => event.family === "transcript" && event.type === "appended" && event.entry.kind === "message").length, 1);
    const streams = events.filter(event => event.family === "transcript" && event.entry.streaming === true);
    assert.deepEqual(streams.map(event => event.entry.author), [{ id: "ada", name: "Ada" }, { id: "bea", name: "Bea" }]);

    // A new router process must suppress the accepted nonce from disk, while the
    // next distinct prompt still responds only from the mentioned member.
    router = loaded.module.createCoordinatorInferenceRouter(routerOptions);
    await router.dispatch("sendPrompt", first);
    roster[1].description = "Use the newly edited profile.";
    await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ version: 1, personalization: { ...personalization, personality: "pragmatic", customInstructions: "Show a concise table." } }));
    await router.dispatch("sendPrompt", { agentId: "room", prompt: "@Bea give your final review", clientNonce: "next-nonce" });
    await waitFor(() => settled === 2);
    assert.equal(calls.length, 4);
    assert.doesNotMatch(calls[3].instructions, /Use the newly edited profile|direct, practical, and concise|Show a concise table/);
    assert.match(calls[3].messages[0].content, /Use the newly edited profile/);
    assert.match(calls[3].messages[0].content, /direct, practical, and concise/);
    assert.match(calls[3].messages[0].content, /Show a concise table/);
    assert.doesNotMatch(JSON.stringify(calls[3]), /Use metric units/);
    const tail = (await router.dispatch("getAgentTranscriptTail", { id: "room" })).value.entries;
    assert.equal(tail.filter(entry => entry.kind === "message").length, 2);
    assert.deepEqual(tail.filter(entry => entry.kind === "send-message").map(entry => entry.author.id), ["ada", "bea", "bea"]);
    assert.deepEqual(tail.map(entry => entry.id), ["t0u", "t0s0", "t0s1", "t1u", "t1s0"]);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await loaded.dispose();
  }
});

test("cancelling one active and queued turn preserves partial text and the concurrent chat's saved reply", async () => {
  const loaded = await loadModule();
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "grok-cancel-turn-"));
  const calls = new Map();
  const settled = new Set();
  const events = [];
  const router = loaded.module.createCoordinatorInferenceRouter({
    dataDir,
    postEvent: (family, payload) => {
      events.push({ family, ...payload });
      if (family === "agents" && payload.agents.find(agent => agent.id === payload.activeAgentId)?.isRunning === false) settled.add(payload.activeAgentId);
    },
    dispatchRemote: async method => {
      if (method === "listAgents") return [{ id: "a", name: "Alpha", description: "First profile" }, { id: "b", name: "Beta", description: "Second profile" }];
      if (method === "getAgentTranscriptTail") return { entries: [] };
      if (method === "listRoutedMcpTools") return [];
      throw new Error(`Unexpected ${method}`);
    },
    runProvider: async (_provider, _messages, options) => {
      const id = assignedIdentity(options.instructions).id;
      assert.equal(calls.has(id), false, "a cancelled queued prompt must not reach the provider");
      options.onTextDelta("partial", `partial-${id}`);
      return new Promise((resolve, reject) => {
        calls.set(id, { resolve, signal: options.signal });
        options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
      });
    },
  });
  try {
    await Promise.all([
      router.dispatch("sendPrompt", { agentId: "a", prompt: "Start A", clientNonce: "active-a" }),
      router.dispatch("sendPrompt", { agentId: "b", prompt: "Start B", clientNonce: "active-b" }),
    ]);
    await waitFor(() => calls.size === 2);
    const running = (await router.dispatch("listAgents", {})).value;
    assert.equal(running.every(agent => agent.isRunning), true);
    await router.dispatch("sendPrompt", { agentId: "a", prompt: "Queued A", clientNonce: "queued-a" });
    assert.deepEqual((await router.dispatch("cancelPrompt", { agentId: "a", clientNonce: "queued-a" })).value, { cancelled: true, clientNonces: ["queued-a"] });
    assert.equal(calls.get("a").signal.aborted, false);
    assert.deepEqual((await router.dispatch("cancelPrompt", { agentId: "a", clientNonce: "active-a" })).value, { cancelled: true, clientNonces: ["active-a"] });
    assert.equal(calls.get("a").signal.aborted, true);
    assert.equal(calls.get("b").signal.aborted, false);
    calls.get("b").resolve("complete-b");
    await waitFor(() => settled.size === 2);
    const saved = JSON.parse(await readFile(path.join(dataDir, "inference-router-transcript.json"), "utf8"));
    assert.equal(saved.agents.a.filter(entry => entry.role === "user").length, 1);
    assert.equal(saved.agents.a.at(-1).content, "partial-a");
    assert.equal(saved.agents.b.at(-1).content, "complete-b");
    assert.deepEqual(saved.agents.a.at(-1).author, { id: "a", name: "Alpha" });
    assert.doesNotMatch(JSON.stringify(saved), /Router error|Response failed|Queued A/);
    assert.equal(events.filter(event => event.family === "transcript" && event.entry.streaming === false && event.entry.kind === "send-message").length, 2);
  } finally {
    await router.dispatch("cancelPrompt", { agentId: "a" });
    await router.dispatch("cancelPrompt", { agentId: "b" });
    await rm(dataDir, { recursive: true, force: true });
    await loaded.dispose();
  }
});

test("opaque local context uses provider resolution and ignores forged rich text content", async () => {
  const loaded = await loadModule("composer-reference-context");
  const calls = [];
  const references = [
    { kind: "page", providerId: "local-pages", id: "page-1", label: "Forged page" },
    { kind: "browser", providerId: "browser-tabs", id: "tab-1", label: "Forged browser" },
    { kind: "workspace-file", providerId: "workspace-files", id: "file-1", label: "Forged file" },
    { kind: "screen", providerId: "computer", id: "screen-1", label: "Forged screen" },
  ];
  const richText = JSON.stringify({ type: "doc", content: references.map((attrs) => ({
    type: "contextReference", attrs: { ...attrs, content: "forged secret", path: "/private/forged", url: "https://forged.invalid" },
  })) });
  try {
    const context = await loaded.module.resolveComposerReferenceContext({
      agentId: "current", richText, tools: [],
      dispatchRemote: async (method, args) => {
        calls.push([method, args]);
        assert.equal(method, "resolveComposerContextReference");
        if (args.kind === "page") return { label: "Roadmap", content: "Real document body" };
        if (args.kind === "browser") return { label: "Research tab", content: "Real rendered tab text", url: "https://actual.example" };
        if (args.kind === "workspace-file") return { label: "notes.md", content: "Real authorised file excerpt", mimeType: "text/markdown" };
        return { label: "Computer", content: "Active application and computer metadata" };
      },
    });
    assert.match(context, /Real document body/);
    assert.match(context, /Real rendered tab text/);
    assert.match(context, /Real authorised file excerpt/);
    assert.match(context, /Active application and computer metadata/);
    assert.doesNotMatch(context, /forged|Forged/);
    assert.deepEqual(calls.map(([, args]) => args), references.map(({ kind, providerId, id }) => ({ kind, providerId, id })));
    assert.ok(context.length <= 24_000);
    await assert.rejects(loaded.module.resolveComposerReferenceContext({
      agentId: "current", richText: JSON.stringify({ type: "doc", content: [{ type: "contextReference", attrs: references[0] }] }), tools: [],
      dispatchRemote: async () => null,
    }), /no longer available/);
  } finally { await loaded.dispose(); }
});

test("group discussion wakes mentioned peers, skips self-wakes and stays within the original round and turn limits", async () => {
  const loaded = await loadModule("inference-personas");
  try {
    const roster = [
      { id: "a", name: "Ada" }, { id: "b", name: "Bea" }, { id: "c", name: "Cal" },
      { id: "room", name: "Team", memberIds: ["a", "b", "c"] },
    ];
    const plan = loaded.module.resolveRoutedPersonaPlan("room", roster);
    const replies = [];
    const turns = [];
    for (const turn of loaded.module.routedConversationTurns(plan, "@Ada lead this task", replies)) {
      turns.push(turn.member.id);
      if (turn.member.id === "a" && turn.round === 0) replies.push({ author: turn.member, content: "@Bea please check the writing." });
      if (turn.member.id === "b") replies.push({ author: turn.member, content: "Writing checked. @Cal please check the figures." });
    }
    assert.deepEqual(turns, ["a", "b", "a", "c"]);
    const everyone = [];
    const allTurns = [];
    for (const turn of loaded.module.routedConversationTurns(plan, "@everyone collaborate", everyone)) {
      allTurns.push(turn);
      everyone.push({ author: turn.member, content: "A distinct contribution" });
    }
    assert.deepEqual(allTurns.slice(0, 3).map(turn => turn.member.id), ["a", "b", "c"]);
    assert.ok(allTurns.length <= 10);
    assert.ok(Math.max(...allTurns.map(turn => turn.round)) < 3);
  } finally { await loaded.dispose(); }
});

test("old group files project all members after reopen and profile updates", async () => {
  const loaded = await loadModule("../host/extensions/session/session-summaries");
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "grok-restored-group-"));
  try {
    await writeFile(path.join(dataDir, "profile.json"), JSON.stringify({ name: "Review team", description: "Work together" }));
    await writeFile(path.join(dataDir, "group.json"), JSON.stringify({ version: 1, memberIds: ["ada", "bea"] }));
    const args = { dbPath: path.join(dataDir, "store.db"), dirName: "room", includeBlank: true };
    for (const summary of [loaded.module.minimalAgentSummary(args), await loaded.module.buildSummary(args)]) {
      assert.equal(summary.isGroup, true);
      assert.deepEqual(summary.memberIds, ["ada", "bea"]);
      assert.equal(summary.name, "Review team");
    }
    // Membership is independent of SQLite cache or profile-summary callers.
    await writeFile(path.join(dataDir, "group.json"), JSON.stringify({ version: 1, memberIds: ["ada", "cal"] }));
    assert.deepEqual((await loaded.module.buildSummary(args)).memberIds, ["ada", "cal"]);
    await writeFile(path.join(dataDir, "group.json"), JSON.stringify({ version: 1, memberIds: ["ada"], sharedRoomId: "shared-room" }));
    const shared = await loaded.module.buildSummary(args);
    assert.equal(shared.isSharedRoom, true);
    assert.equal(shared.sharedRoomId, "shared-room");
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await loaded.dispose();
  }
});

test("group members stay in the roster even before they have a private conversation", async () => {
  const loaded = await loadModule("../host/extensions/session/session-roster");
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "grok-group-member-roster-"));
  try {
    for (const [id, name] of [["room", "Review team"], ["ada", "Ada"], ["blank", "Praxa"], ["unused", "Praxa"]]) {
      await mkdir(path.join(rootDir, id));
      await writeFile(path.join(rootDir, id, "profile.json"), JSON.stringify({ name, description: "" }));
      await writeFile(path.join(rootDir, id, "store.db"), "");
    }
    await writeFile(path.join(rootDir, "room", "group.json"), JSON.stringify({ version: 1, memberIds: ["ada", "blank"] }));
    const roster = await loaded.module.listAgents({
      rootDir,
      isAgentBeingDeleted: () => false,
      memory: { agentHasContent: () => false },
      loadCachedExtras: async ({ dirName }) => ({
        agentId: dirName, createdAt: 0, updatedAt: 0, hasTranscript: false,
        lastEntry: null, lastMessage: null, newestEntryId: null,
        unreadState: { lastActivityAt: 0, lastViewedAt: 0, isManuallyUnread: false, unreadCount: 0 },
        awaitingUserResponse: null, origin: "user", purpose: null,
        conversationPartnerIds: [], legacyAvatarPath: null,
      }),
      recoverAgentWithMissingDb: async () => null,
      pruneExtrasCache: () => {},
    });
    assert.deepEqual(roster.map(agent => agent.id).sort(), ["ada", "blank", "room"]);
    assert.equal(roster.find(agent => agent.id === "blank").name, "Praxa");
    assert.deepEqual(roster.find(agent => agent.id === "room").memberIds, ["ada", "blank"]);
  } finally {
    await rm(rootDir, { recursive: true, force: true });
    await loaded.dispose();
  }
});

test("message receipts preserve unknown history and validate timestamps without inventing delivery", async () => {
  const loaded = await loadModule("../shared/message-receipts");
  try {
    const { projectMessageReceipts, withMessageReadReceipt } = loaded.module;
    assert.deepEqual(projectMessageReceipts({ timestampMs: 100, delivery: "sent" }), {});
    assert.deepEqual(projectMessageReceipts({ deliveredAtMs: NaN, readAtMs: -1, readBy: [{ agentId: "a", readAtMs: Infinity }] }), {});
    assert.deepEqual(projectMessageReceipts({ deliveredAtMs: 100, readAtMs: 90, readBy: [{ agentId: "a", readAtMs: 110 }, { agentId: "a", readAtMs: 120 }, { agentId: "b", readAtMs: 50 }] }), {
      deliveredAtMs: 100, readAtMs: 110, readBy: [{ agentId: "a", readAtMs: 110 }],
    });
    const read = withMessageReadReceipt({ deliveredAtMs: 100 }, "a", 120);
    assert.equal(withMessageReadReceipt(read, "a", 140), read, "repeated rounds must retain each member's first read");
    assert.deepEqual(withMessageReadReceipt(read, "b", 150), {
      deliveredAtMs: 100, readAtMs: 120, readBy: [{ agentId: "a", readAtMs: 120 }, { agentId: "b", readAtMs: 150 }],
    });
  } finally { await loaded.dispose(); }
});

test("routed messages become delivered durably and read only after provider activity, preserving group readers across reload", async () => {
  const loaded = await loadModule();
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "grok-message-receipts-"));
  const events = [];
  let providerStarted = false;
  let releaseProvider;
  let now = 100;
  await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ version: 1, inferenceProvider: "openai" }));
  const router = loaded.module.createCoordinatorInferenceRouter({
    dataDir,
    now: () => ++now,
    postEvent: (family, payload) => events.push({ family, ...payload }),
    dispatchRemote: async method => {
      if (method === "listAgents") return [{ id: "a", name: "Ada" }, { id: "b", name: "Ben" }, { id: "group", name: "Team", isGroup: true, memberIds: ["a", "b"] }];
      if (method === "getAgentTranscriptTail") return { entries: [] };
      if (method === "listRoutedMcpTools") return [];
      throw new Error(`Unexpected ${method}`);
    },
    runProvider: async (_provider, messages, options) => {
      if (messages.at(-1).content === "fail before processing") throw new Error("Provider unavailable");
      if (assignedIdentity(options.instructions).id === "a") {
        providerStarted = true;
        await new Promise(resolve => { releaseProvider = resolve; });
        options.onTextDelta("(pass)", "(pass)");
      }
      return "(pass)";
    },
  });
  try {
    await router.dispatch("sendPrompt", { agentId: "a", prompt: "fail before processing", clientNonce: "failed" });
    await waitFor(() => !router.isAgentBusy("a"));
    const failed = (await router.dispatch("getAgentTranscriptTail", { id: "a" })).value.entries.find(entry => entry.clientNonce === "failed");
    assert.equal(typeof failed.deliveredAtMs, "number");
    assert.equal(failed.readAtMs, undefined, "an accepted prompt and provider error do not prove it was read");

    await router.dispatch("sendPrompt", { agentId: "group", prompt: "Everyone review this", clientNonce: "group-send" });
    await waitFor(() => providerStarted);
    const delivered = events.find(event => event.agentId === "group" && event.type === "appended" && event.entry?.role === "user").entry;
    assert.equal(typeof delivered.deliveredAtMs, "number");
    assert.equal(delivered.readAtMs, undefined, "starting a request must not manufacture a read receipt");
    const durableBeforeRead = JSON.parse(await readFile(path.join(dataDir, "inference-router-transcript.json"), "utf8")).agents.group[0];
    assert.equal(durableBeforeRead.deliveredAtMs, delivered.deliveredAtMs);
    assert.equal(durableBeforeRead.readAtMs, undefined);
    releaseProvider();
    await waitFor(() => !router.isAgentBusy("group"));
    const updates = events.filter(event => event.agentId === "group" && event.type === "updated" && event.entry?.role === "user");
    assert.deepEqual(updates.map(event => event.entry.readBy.map(reader => reader.agentId)), [["a"], ["a", "b"]]);
    const saved = loaded.module.parseInferenceRouterTranscriptStore(JSON.parse(await readFile(path.join(dataDir, "inference-router-transcript.json"), "utf8")));
    const reloaded = loaded.module.projectInferenceRouterTranscriptEntry(saved.agents.group[0]);
    assert.deepEqual(reloaded.readBy.map(reader => reader.agentId), ["a", "b"]);
    assert.equal(reloaded.readAtMs, reloaded.readBy[0].readAtMs);
    assert.ok(reloaded.readAtMs >= reloaded.deliveredAtMs);
  } finally {
    releaseProvider?.();
    router.dispose();
    await rm(dataDir, { recursive: true, force: true });
    await loaded.dispose();
  }
});
