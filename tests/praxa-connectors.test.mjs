import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { transform } from "esbuild";

const source = await readFile(new URL("../source/shared/node/praxa-connectors.ts", import.meta.url), "utf8");
const { code } = await transform(source, { format: "esm", loader: "ts", target: "es2022" });
const { PraxaConnectorAdapter, praxaConnectorId, praxaConnectorProvider } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
const apiOrigin = "http://127.0.0.1:8791";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const token = (sub) => `header.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.signature`;
const connection = { id: "connection-one", slug: "notion", toolkit: "NOTION", name: "Work", status: "connected", isDefault: true };
const tool = { name: "COMPOSIO_EXECUTE_TOOL", description: "Execute an action", inputSchema: { type: "object", properties: { toolSlug: { type: "string" }, arguments: { type: "object" } } } };
const catalog = [{ slug: "notion", name: "Notion", description: "Workspace", logoUrl: "https://assets.example/notion.svg", toolkit: "NOTION" }];
function fixture(options = {}) {
  const state = { owner: "user-one", connections: [connection], calls: [], confirmations: 0 };
  const adapter = new PraxaConnectorAdapter({
    apiOrigin,
    getAccessToken: async (args) => { assert.deepEqual(args, { backendUrl: apiOrigin }); return token(state.owner); },
    fetch: async (url, init) => {
      assert.equal(url, `${apiOrigin}/api/composio/desktop`);
      assert.equal(init.redirect, "error");
      assert.equal(init.headers.Authorization, `Bearer ${token(state.owner)}`);
      const body = init.body ? JSON.parse(init.body) : { action: "snapshot" };
      state.calls.push(body);
      const custom = await options.respond?.(body, state);
      if (custom !== undefined) return custom;
      switch (body.action) {
        case "snapshot": return json({ userId: state.owner, catalog, connections: state.connections });
        case "session": return json({ conversationId: `${state.owner}-conversation` });
        case "tools": return json({ tools: [tool] });
        case "call": return json({ result: { data: "done" } });
        case "approve": return json({ ok: true });
        case "rename": state.connections = state.connections.map((item) => item.id === body.connectionId ? { ...item, name: body.name } : item); return json({ ok: true });
        case "disconnect": state.connections = state.connections.filter((item) => item.id !== body.connectionId); return json({ ok: true });
        default: throw new Error(`Unexpected action ${body.action}`);
      }
    },
    ...(options.confirm == null ? {} : { confirmAction: async (action) => { state.confirmations++; return options.confirm(action); } }),
    ...(options.startAuthCallback == null ? {} : { startAuthCallback: options.startAuthCallback }),
    authPollIntervalMs: 1,
  });
  return { adapter, state };
}
function call(overrides = {}) {
  return { providerIdentifier: praxaConnectorProvider(connection), toolName: tool.name, args: { toolSlug: "NOTION_CREATE_PAGE", arguments: { title: "Test" } }, toolCallId: "call-one", agentId: "local-chat-one", ...overrides };
}

test("catalog, accounts, tools and pending installations retain existing MCP UI shapes", async () => {
  const { adapter, state } = fixture();
  const [catalogView, plugins, servers] = await Promise.all([adapter.getCatalog(), adapter.listEffectivePlugins(), adapter.listServers()]);
  assert.equal(catalogView[0].id, "praxa:notion");
  assert.equal(plugins[0].pluginId, "praxa:notion");
  assert.equal(servers.servers[0].accountKey, "Work");
  assert.equal(servers.servers[0].toolCount, 1);
  const inventory = await adapter.listRoutedTools();
  assert.ok(inventory[0].name.length <= 64);
  assert.equal(inventory[0].providerIdentifier, praxaConnectorProvider(connection));
  await adapter.toggleMcpToolDisabled({ serverId: "praxa:notion", toolName: tool.name });
  assert.equal((await adapter.listRoutedTools()).length, 0);
  assert.equal((await adapter.executeRoutedTool(call())).result.case, "error");
  assert.equal(state.calls.filter(({ action }) => action === "call").length, 0);
  await adapter.renameAccount({ serverId: "praxa:notion", accountKey: "Work", newAccountKey: "Personal" });
  assert.equal((await adapter.listServers()).servers[0].accountKey, "Personal");
  await adapter.removeAccount({ serverId: "praxa:notion", accountKey: "Personal" });
  await adapter.installEntry({ entryId: "praxa:notion" });
  assert.equal((await adapter.listServers()).servers[0].status, "needsAuth");
  assert.equal((await adapter.listEffectivePlugins())[0].pluginId, "praxa:notion");
  assert.equal((await adapter.uninstallPlugin("praxa:notion")).removed, true);
  adapter.dispose();
});

test("account changes invalidate connector sessions and local tool settings", async () => {
  const { adapter, state } = fixture();
  await adapter.toggleMcpToolDisabled({ serverId: "praxa:notion", toolName: tool.name });
  state.owner = "user-two";
  const inventory = await adapter.listRoutedTools();
  assert.equal(inventory.length, 1);
  const sessions = state.calls.filter(({ action }) => action === "session");
  assert.equal(sessions.length, 2);
  assert.equal((await adapter.executeTool({}, { ...call(), name: tool.name, toolName: inventory[0].name }, { agentId: "local-chat-one" })).result.case, "success");
  assert.equal(state.calls.findLast(({ action }) => action === "call").conversationId, "user-two-conversation");
  adapter.dispose();
});

test("model descriptions distinguish connected accounts and refresh labels without changing tool authority", async () => {
  const { adapter, state } = fixture({ respond: async (body) => body.action === "tools" ? json({ tools: [
    { ...tool, name: "COMPOSIO_SEARCH_TOOLS", description: "Find available actions and input schemas." }, tool,
  ] }) : undefined });
  const personal = { ...connection, id: "connection-two", name: "Personal", isDefault: false };
  state.connections = [connection, personal];
  const before = await adapter.listRoutedTools();
  const workSearch = before.find((item) => item.providerIdentifier === praxaConnectorProvider(connection) && item.toolName === "COMPOSIO_SEARCH_TOOLS");
  const personalSearch = before.find((item) => item.providerIdentifier === praxaConnectorProvider(personal) && item.toolName === "COMPOSIO_SEARCH_TOOLS");
  assert.match(workSearch.description, /"connector":"Notion","toolkit":"NOTION","account":"Work"/);
  assert.match(personalSearch.description, /"account":"Personal"/);
  assert.notEqual(workSearch.description, personalSearch.description);
  assert.match(workSearch.description, /concise action keywords/);
  assert.match(workSearch.description, /Discovery returns action schemas, not live account data/);
  const workExecute = before.find((item) => item.providerIdentifier === praxaConnectorProvider(connection) && item.toolName === tool.name);
  assert.match(workExecute.description, /"account":"Work"/);
  assert.match(workExecute.description, /only in successful concrete action execution results/);

  await adapter.renameAccount({ serverId: "praxa:notion", accountKey: "Personal", newAccountKey: "Personal \"quoted\"\nlabel" });
  const renamed = (await adapter.listRoutedTools()).find((item) => item.name === personalSearch.name);
  assert.match(renamed.description, /Personal \\\"quoted\\\"\\nlabel/);
  assert.equal(renamed.providerIdentifier, personalSearch.providerIdentifier);
  assert.deepEqual(renamed.inputSchema, personalSearch.inputSchema);
  assert.equal(state.calls.filter(({ action }) => action === "tools").length, 2, "metadata updates reuse the account's authoritative tool inventory");
  adapter.dispose();
});

test("server approval envelope requires explicit confirmation and preserves the exact generic call", async () => {
  const action = { toolName: "NOTION_CREATE_PAGE", executionEnvelope: "signed-envelope", arguments: { title: "Test" } };
  const { adapter, state } = fixture({
    respond: async (body) => body.action === "call" && !body.executionEnvelope ? json({ result: { approval_required: true, connector_action: action } }) : undefined,
    confirm: async (displayed) => { assert.equal(displayed.toolName, action.toolName); displayed.executionEnvelope = "tampered-ui-copy"; return true; },
  });
  assert.equal((await adapter.executeRoutedTool(call())).result.case, "success");
  const calls = state.calls.filter(({ action }) => action === "call");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], { ...calls[0], executionEnvelope: "signed-envelope" });
  assert.equal(state.calls.find(({ action }) => action === "approve").connectorAction.executionEnvelope, "signed-envelope");
  assert.equal(state.confirmations, 1);
  adapter.dispose();
});

test("headless or declined approvals never dispatch another action", async () => {
  for (const confirm of [undefined, async () => false]) {
    const { adapter, state } = fixture({ confirm, respond: async (body) => body.action === "call" ? json({ result: { approval_required: true,
      connector_action: { toolName: "NOTION_CREATE_PAGE", executionEnvelope: "signed-envelope" } } }) : undefined });
    const result = await adapter.executeRoutedTool(call());
    assert.equal(result.result.case, "error");
    assert.equal(state.calls.filter(({ action }) => action === "call").length, 1);
    assert.equal(state.calls.filter(({ action }) => action === "approve").length, 0);
    adapter.dispose();
  }
});

test("execution transport failure reports uncertain outcome without retry or provider error leakage", async () => {
  const { adapter, state } = fixture({ respond: async (body) => body.action === "call" ? json({ error: "private provider details" }, 502) : undefined });
  const result = await adapter.executeRoutedTool(call());
  assert.equal(result.result.case, "error");
  assert.match(result.result.value.error, /may have completed/);
  assert.doesNotMatch(result.result.value.error, /private provider/);
  assert.equal(state.calls.filter(({ action }) => action === "call").length, 1);
  adapter.dispose();
});

test("OAuth completion tolerates the explicit pending response and closes its callback", async () => {
  let closed = 0, poll = 0;
  let finish;
  const completed = new Promise((resolve) => { finish = resolve; });
  const { adapter, state } = fixture({
    startAuthCallback: async () => ({ redirectUri: "http://127.0.0.1:45678/composio/callback/random-callback-path-123456", completed, close: () => { closed++; } }),
    respond: async (body, data) => {
      if (body.action === "connect") return json({ supported: true, authorizationUrl: "https://connect.composio.dev/link", connectionRequestId: "request-one" });
      if (body.action === "status") {
        if (++poll === 1) return json({ ok: false, pending: true }, 409);
        data.connections = [connection]; return json({ ok: true, connectionId: connection.id });
      }
    },
  });
  state.connections = [];
  const notified = new Promise((resolve) => adapter.setAuthCompletionObserver(resolve));
  const started = await adapter.authenticateServer(praxaConnectorId("notion"), "New account");
  assert.equal(started.status, "started");
  finish();
  const event = await notified;
  assert.equal(event.status, "authenticated");
  assert.equal(poll, 2);
  assert.equal(state.connections[0].name, "New account");
  assert.equal(closed, 1);
  adapter.dispose();
});

test("connector limit rejection explains the policy without starting OAuth or exposing provider errors", async () => {
  for (const reason of ["connector_limit_reached", "unknown_provider_error"]) {
    let closed = 0;
    const { adapter, state } = fixture({
      startAuthCallback: async () => ({ redirectUri: "http://127.0.0.1:45678/composio/callback/random-callback-path-123456", completed: new Promise(() => {}), close: () => { closed++; } }),
      respond: async (body) => body.action === "connect"
        ? json({ reason, error: "private provider credentials", authorizationUrl: "https://connect.composio.dev/must-not-open" }, 402) : undefined,
    });
    state.connections = [];
    await assert.rejects(adapter.authenticateServer("praxa:notion"), (error) => {
      assert.equal(error.message, reason === "connector_limit_reached"
        ? "Connector limit reached for your plan — upgrade to connect more apps."
        : "Praxa connectors request failed (402).");
      assert.doesNotMatch(error.message, /private provider|must-not-open/);
      return true;
    });
    assert.equal(state.calls.filter(({ action }) => action === "connect").length, 1);
    assert.equal(state.calls.some(({ action }) => action === "status"), false);
    assert.equal(closed, 1);
    adapter.dispose();
  }
});

test("missing connector backend leaves model tool discovery usable and rejects connector UI clearly", async () => {
  const adapter = new PraxaConnectorAdapter({ getAccessToken: async () => { throw new Error("must not request a token"); } });
  assert.deepEqual(await adapter.listRoutedTools(), []);
  await assert.rejects(adapter.getCatalog(), /PRAXA_API_ORIGIN/);
  adapter.dispose();
});
