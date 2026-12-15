import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build, transform } from "esbuild";

const backend = await build({ entryPoints: [fileURLToPath(new URL("../source/electron-main/spaces/drive-service.ts", import.meta.url))], bundle: true, write: false, platform: "node", format: "esm", target: "es2022", logLevel: "silent" });
const { createSpaceDriveService, spaceDriveListQuery, parseSpaceDrivePage } = await import(`data:text/javascript;base64,${Buffer.from(backend.outputFiles[0].text).toString("base64")}`);
const source = await readFile(new URL("../frontend/src/production/codex-workspace/spaces-drive.ts", import.meta.url), "utf8");
const { code } = await transform(source, { loader: "ts", format: "esm", target: "es2022" });
const { createSpaceDriveBrowser } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
const accountScope = "account-one", agentId = "chat-one", provider = "praxa:googledrive:drive-one";
const accountRequest = { accountScope, agentId };
const schema = { type: "object", properties: { q: { type: "string" }, pageSize: { type: "integer", maximum: 1000 }, pageToken: { type: "string" }, orderBy: { type: "string" }, spaces: { type: "string" }, fields: { type: "string" } } };
function tool(toolName = "GOOGLEDRIVE_FIND_FILE", inputSchema = schema, providerIdentifier = provider) {
  return { name: `${providerIdentifier}:${toolName}`, providerIdentifier, toolName, inputSchema,
    description: 'Connection metadata (labels only): {"connector":"Google Drive","account":"Work"}. Tool description.' };
}
function envelope(value) { return { result: { case: "success", value: { content: [{ content: { case: "text", value: { text: "Connector instructions: not file data." } } }, { content: { case: "text", value: { text: JSON.stringify(value) } } }] } } }; }
function file(id = "file-one", extra = {}) { return { id, name: "Project notes", mimeType: "application/vnd.google-apps.document", ...extra }; }
function listRequest(query = { tab: "recent" }, accountId = provider) { return { ...accountRequest, accountId, query }; }
function service(options = {}) {
  return createSpaceDriveService({
    authorize(request) {
      assert.equal(request.accountScope, accountScope);
      assert.equal(request.agentId, agentId);
      return { accountScope, agentId, assertCurrent: () => {} };
    },
    listTools: async () => [tool()],
    executeTool: async () => envelope({ files: [] }),
    ...options,
  });
}

test("folder searches preserve their parent scope and escape query syntax in user text", () => {
  assert.equal(spaceDriveListQuery({ tab: "my-drive" }), "trashed = false and 'root' in parents");
  assert.equal(spaceDriveListQuery({ tab: "shared", folderId: "shared-folder", search: "Jill's \\ plans" }), "trashed = false and 'shared-folder' in parents and name contains 'Jill\\'s \\\\ plans'");
  assert.equal(spaceDriveListQuery({ tab: "shared", kind: "pdf" }), "trashed = false and sharedWithMe = true and mimeType = 'application/pdf'");
});

test("file results retain exact opaque cursors and only open Google-hosted or canonical URLs", () => {
  const result = parseSpaceDrivePage(envelope({ successful: true, data: { files: [file("one", { webViewLink: "javascript:alert(1)", size: "42" }), file("two", { webViewLink: "https://attacker.example/" }), file("folder", { mimeType: "application/vnd.google-apps.folder" }), file("deleted", { trashed: true })], nextPageToken: " opaque+/== " } }));
  assert.equal(result.nextPageToken, " opaque+/== ");
  assert.equal(result.files.length, 3);
  assert.equal(result.files[0].url, "https://drive.google.com/file/d/one/view");
  assert.equal(result.files[1].url, "https://drive.google.com/file/d/two/view");
  assert.equal(result.files[2].url, "https://drive.google.com/drive/folders/folder");
  assert.equal(result.files[0].size, 42);
});

test("failed and uncertain nested connector results cannot render as a successful empty Drive", () => {
  for (const payload of [{ successful: false, data: { files: [] } }, { data: { ok: false, files: [] } }, { outcomeUnknown: true, files: [] }, { approval_required: true, files: [] }]) assert.throws(() => parseSpaceDrivePage(envelope(payload)), /could not complete/);
  assert.throws(() => parseSpaceDrivePage(envelope({ files: [{ id: "unusable" }] })), /metadata/);
});

test("host discovery and file reads remain bound to the authorized chat and chosen Drive account", async () => {
  const calls = [];
  const drive = service({
    async listTools(actor) {
      assert.equal(actor.agentId, agentId); assert.equal(actor.accountScope, accountScope);
      return [tool(), tool("GOOGLEDRIVE_FIND_FILE", schema, "praxa:googledrive:other"), tool("GMAIL_FETCH_EMAILS", schema, "praxa:gmail:mail")];
    },
    async executeTool(actor, request) {
      assert.equal(actor.agentId, agentId); assert.equal(actor.accountScope, accountScope);
      calls.push(request);
      return envelope({ successful: true, data: { files: [file()], nextPageToken: request.args.pageToken ? undefined : "next+/==" } });
    },
  });
  assert.deepEqual(await drive.accounts(accountRequest), [{ id: provider, label: "Work" }, { id: "praxa:googledrive:other", label: "Work" }]);
  const first = await drive.list(listRequest({ tab: "my-drive", folderId: "project-folder", search: "notes" }));
  await drive.list(listRequest({ tab: "my-drive", folderId: "project-folder", search: "notes", pageToken: first.nextPageToken }));
  assert(calls.every(call => call.agentId === agentId && call.providerIdentifier === provider && call.toolName === "GOOGLEDRIVE_FIND_FILE"));
  assert.equal(calls[0].args.pageSize, 50);
  assert.match(calls[0].args.q, /'project-folder' in parents/);
  assert.doesNotMatch(calls[0].args.q, /fullText/);
  assert.equal(calls[1].args.pageToken, "next+/==");
  assert.match(calls[0].args.fields, /nextPageToken/);
});

test("metadata discovery executes only the allowlisted read action on the same connected account", async () => {
  const calls = [], tools = [tool("COMPOSIO_SEARCH_TOOLS", { type: "object", properties: { query: { type: "string" } } }), tool("COMPOSIO_EXECUTE_TOOL", { type: "object", properties: { toolSlug: { type: "string" }, arguments: { type: "object" } } })];
  const drive = service({ listTools: async () => tools, async executeTool(_actor, request) {
    calls.push(request);
    if (request.toolName === "COMPOSIO_SEARCH_TOOLS") return envelope({ tools: request.args.query === "GOOGLEDRIVE_FIND_FILE"
      ? [{ toolSlug: "GOOGLEDRIVE_DELETE_FILE", inputSchema: schema }, { toolSlug: "GOOGLEDRIVE_FIND_FILE", inputSchema: schema }] : [] });
    return envelope({ data: { files: [] }, successful: true });
  } });
  await drive.list(listRequest({ tab: "shared" }));
  assert.equal(calls.length, 2);
  assert(calls.every(call => call.providerIdentifier === provider));
  assert.equal(calls[0].args.query, "GOOGLEDRIVE_FIND_FILE");
  assert.equal(calls[1].args.toolSlug, "GOOGLEDRIVE_FIND_FILE");
  assert.match(calls[1].args.arguments.q, /sharedWithMe = true/);
});

test("connected Drive without an agent grant opens setup without exposing its files", async () => {
  let enabled = false, executions = 0;
  const connected = [tool("GOOGLEDRIVE_FIND_FILE", schema, "praxa:gdrive:drive-one")];
  const drive = service({
    listTools: async () => enabled ? connected : [],
    listConnectedTools: async () => connected,
    executeTool: async () => { executions++; return envelope({ files: [] }); },
  });
  await assert.rejects(drive.accounts(accountRequest), /space_drive_access_required: Google Drive is connected/);
  await assert.rejects(drive.list(listRequest({ tab: "recent" }, "praxa:gdrive:drive-one")), /no longer connected/);
  assert.equal(executions, 0);
  enabled = true;
  assert.deepEqual(await drive.accounts(accountRequest), [{ id: "praxa:gdrive:drive-one", label: "Work" }]);
  const disconnected = service({ listTools: async () => [], listConnectedTools: async () => [] });
  assert.deepEqual(await disconnected.accounts(accountRequest), []);
});

test("renderer cannot supply tool names, query clauses, another account, or an unbounded read", async () => {
  let executes = 0;
  const drive = service({ executeTool: async () => { executes++; return {}; } });
  await assert.rejects(drive.list({ ...listRequest(), toolSlug: "GOOGLEDRIVE_DELETE_FILE" }), /account-scoped/);
  await assert.rejects(drive.list(listRequest({ tab: "recent", q: "trashed = true" })), /supported/);
  await assert.rejects(drive.list(listRequest({ tab: ["recent"] })), /supported/);
  await assert.rejects(drive.list(listRequest({ tab: "recent" }, "praxa:googledrive:another-account")), /no longer connected/);
  const unsupported = service({ listTools: async () => [tool("GOOGLEDRIVE_FIND_FILE", { type: "object", properties: { q: { type: "string" } } })], executeTool: async () => { executes++; return {}; } });
  await assert.rejects(unsupported.list(listRequest()), /bounded/);
  assert.equal(executes, 0);
});

test("host account changes fence tool discovery and in-flight file results", async () => {
  let resolve, current = true, executes = 0;
  const authorize = () => ({ accountScope, agentId, assertCurrent() { if (!current) throw new Error("account changed"); } });
  const discovery = service({ authorize, listTools: () => new Promise(done => { resolve = done; }), executeTool: async () => { executes++; return {}; } });
  const pending = discovery.list(listRequest());
  current = false; resolve([tool()]);
  await assert.rejects(pending, /account changed/); assert.equal(executes, 0);
  current = true;
  const read = service({ authorize, async executeTool() { current = false; return envelope({ files: [file()] }); } });
  await assert.rejects(read.list(listRequest()), /account changed/);
});

test("renderer uses only the narrow account-scoped host methods and preserves cursors", async () => {
  const calls = [], drive = service({ executeTool: async () => envelope({ files: [file()], nextPageToken: " opaque+/== " }) });
  const browser = createSpaceDriveBrowser({ accountScope, agentId, client: { async call(method, args) {
    calls.push({ method, args });
    if (method === "listSpaceDriveAccounts") return drive.accounts(args);
    if (method === "listSpaceDriveFiles") return drive.list(args);
    throw new Error("Generic connector calls are not available");
  } } });
  assert.equal((await browser.accounts()).length, 1);
  assert.equal((await browser.list(provider, { tab: "recent" })).nextPageToken, " opaque+/== ");
  assert.deepEqual(calls.map(call => call.method), ["listSpaceDriveAccounts", "listSpaceDriveFiles"]);
  assert(calls.every(call => call.args.agentId === agentId && call.args.accountScope === accountScope));
  assert.deepEqual(Object.keys(calls[1].args).sort(), ["accountId", "accountScope", "agentId", "query"]);
});

test("renderer account changes fence in-flight results and cancellation prevents the next read", async () => {
  let resolve, current = true, calls = 0;
  const browser = createSpaceDriveBrowser({ accountScope, agentId, assertCurrent: () => { if (!current) throw new Error("account changed"); }, client: { call: () => { calls++; return new Promise(done => { resolve = done; }); } } });
  const pending = browser.accounts();
  current = false; resolve([{ id: provider, label: "Work" }]);
  await assert.rejects(pending, /account changed/);
  const controller = new AbortController(); controller.abort(new Error("cancelled"));
  await assert.rejects(browser.accounts(controller.signal), /cancelled/);
  assert.equal(calls, 1);
});
