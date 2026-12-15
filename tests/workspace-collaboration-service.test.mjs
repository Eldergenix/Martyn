import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const output = await build({ entryPoints: [fileURLToPath(new URL("../source/electron-main/spaces/workspace-collaboration-service.ts", import.meta.url))],
  bundle: true, write: false, platform: "node", format: "esm", target: "es2022" });
const { createWorkspaceCollaborationService } = await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString("base64")}`);
const drive = "praxa:googledrive:drive-one", docs = "praxa:googledocs:docs-one", accountId = JSON.stringify([drive, docs]);
const str = { type: "string" }, bool = { type: "boolean" }, obj = properties => ({ type: "object", properties });
const schema = (properties, required = []) => ({ type: "object", properties, required });
const definitions = {
  GOOGLEDOCS_GET_DOCUMENT_BY_ID: schema({ id: str, includeTabsContent: bool }, ["id"]),
  GOOGLEDOCS_GET_DOCS_DRIVE_FILE_METADATA: schema({ fileId: str, fields: str }, ["fileId"]),
  GOOGLEDOCS_CREATE_DRIVE_FILE: schema({ name: str, mime_type: str, app_properties: { type: "object", additionalProperties: str }, fields: str }),
  GOOGLEDOCS_SEARCH_DOCUMENTS: schema({ query: str, max_results: { type: "integer", maximum: 100 }, response_detail: { type: "string", enum: ["minimal", "full"] }, page_token: str }),
  GOOGLEDOCS_UPDATE_DOCUMENT_BATCH: schema({ document_id: str, requests: { type: "array", items: { type: "object", additionalProperties: true } },
    write_control: obj({ requiredRevisionId: str, targetRevisionId: str }) }, ["document_id", "requests"]),
  GOOGLEDRIVE_GET_FILE_METADATA: schema({ fileId: str, fields: str }, ["fileId"]),
  GOOGLEDRIVE_LIST_PERMISSIONS: schema({ fileId: str, fields: str, pageSize: { type: "integer" }, pageToken: str }, ["fileId"]),
  GOOGLEDRIVE_CREATE_PERMISSION: schema({ file_id: str, type: str, role: str, email_address: str, send_notification_email: bool, allow_file_discovery: bool }, ["file_id", "type", "role"]),
  GOOGLEDRIVE_UPDATE_PERMISSION: schema({ fileId: str, permissionId: str, permission: obj({ role: str }) }, ["fileId", "permissionId", "permission"]),
  GOOGLEDRIVE_DELETE_PERMISSION: schema({ file_id: str, permission_id: str }, ["file_id", "permission_id"]),
  GOOGLEDRIVE_LIST_COMMENTS: schema({ fileId: str, pageSize: { type: "integer" }, fields: str, pageToken: str }, ["fileId"]),
  GOOGLEDRIVE_CREATE_COMMENT: schema({ file_id: str, content: str }, ["file_id", "content"]),
  GOOGLEDRIVE_DELETE_COMMENT: schema({ file_id: str, comment_id: str }, ["file_id", "comment_id"]),
};
function tool(slug, inputSchema = definitions[slug]) {
  const providerIdentifier = slug.startsWith("GOOGLEDOCS_") ? docs : drive;
  return { name: `${providerIdentifier}:${slug}`, providerIdentifier, toolName: slug, inputSchema,
    description: `Connection metadata (labels only): ${JSON.stringify({ account: providerIdentifier === docs ? "Docs work" : "Drive work" })}. Action.` };
}
function envelope(data) { return { result: { case: "success", value: { content: [{ type: "text", text: JSON.stringify({ successful: true, data }) }] } } }; }
function googleDocument(state) {
  const text = `${state.markdown}\n`, paragraph = { elements: [{ startIndex: 1, endIndex: text.length + 1, textRun: { content: text, textStyle: {} } }], paragraphStyle: { namedStyleType: "NORMAL_TEXT", direction: "LEFT_TO_RIGHT" } };
  return { documentId: "doc-one", title: state.title, ...(state.revision ? { revisionId: state.revision } : {}), tabs: [{ tabProperties: { tabId: "tab-one" },
    documentTab: { body: { content: [{ endIndex: 1, sectionBreak: {} }, { startIndex: 1, endIndex: text.length + 1, paragraph }] } } }] };
}
function file(state) { return { id: "doc-one", name: state.title, mimeType: "application/vnd.google-apps.document", ownedByMe: state.owned,
  capabilities: { canEdit: state.canEdit, canComment: state.canComment, canShare: state.canShare }, appProperties: state.marker,
  modifiedTime: "2026-10-11T01:00:00Z" }; }
async function fixture(t, changes = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), "praxa-collaboration-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const state = { title: "Shared page", markdown: "Original\n", revision: "r1", owned: true, canEdit: true, canComment: true, canShare: true,
    marker: { praxaSpaces: "v1", praxaPageId: "local-one" }, exists: true,
    permissions: [{ id: "owner", type: "user", role: "owner", emailAddress: "owner@example.com" }],
    comments: [{ id: "comment-mine", content: "Mine", createdTime: "2026-10-11T01:00:00Z", author: { displayName: "Owner", me: true } },
      { id: "comment-other", content: "Theirs", createdTime: "2026-10-11T01:01:00Z", author: { displayName: "Other", me: false } }], ...changes };
  const calls = [], handlers = {}, tools = Object.keys(definitions).map(slug => tool(slug));
  let current = true;
  const options = { dataDir, authorize(value) {
    if (value.accountScope !== "account-one" || value.agentId !== "chat-one") throw new Error("account denied");
    return { accountScope: "account-one", agentId: "chat-one", assertCurrent() { if (!current) throw new Error("account changed"); } };
  }, async listTools() { return tools; }, async executeTool(_actor, request) {
    calls.push(request);
    if (handlers[request.toolName]) return handlers[request.toolName](request.args);
    switch (request.toolName) {
      case "GOOGLEDOCS_GET_DOCS_DRIVE_FILE_METADATA": case "GOOGLEDRIVE_GET_FILE_METADATA": return envelope(file(state));
      case "GOOGLEDOCS_GET_DOCUMENT_BY_ID": return envelope(googleDocument(state));
      case "GOOGLEDOCS_SEARCH_DOCUMENTS": return envelope({ documents: state.exists ? [file(state)] : [] });
      case "GOOGLEDOCS_CREATE_DRIVE_FILE": state.exists = true; state.markdown = ""; state.marker = request.args.app_properties; state.title = request.args.name; return envelope(file(state));
      case "GOOGLEDOCS_UPDATE_DOCUMENT_BATCH": {
        assert.equal(request.args.write_control.requiredRevisionId, state.revision);
        for (const change of request.args.requests) {
          if (change.deleteContentRange) state.markdown = "";
          if (change.insertText) state.markdown = change.insertText.text;
        }
        state.revision = `${state.revision}-next`;
        return envelope({ documentId: "doc-one", writeControl: { requiredRevisionId: state.revision } });
      }
      case "GOOGLEDRIVE_LIST_PERMISSIONS": return envelope({ permissions: state.permissions });
      case "GOOGLEDRIVE_CREATE_PERMISSION": return envelope({ id: "new-permission", type: request.args.type, role: request.args.role, emailAddress: request.args.email_address });
      case "GOOGLEDRIVE_UPDATE_PERMISSION": return envelope({ id: request.args.permissionId, ...request.args.permission });
      case "GOOGLEDRIVE_DELETE_PERMISSION": return envelope({});
      case "GOOGLEDRIVE_LIST_COMMENTS": return envelope({ comments: state.comments });
      case "GOOGLEDRIVE_CREATE_COMMENT": return envelope({ id: "new-comment", content: request.args.content, createdTime: "2026-10-11T01:02:00Z", author: { displayName: "Owner", me: true } });
      case "GOOGLEDRIVE_DELETE_COMMENT": return envelope({});
      default: throw new Error(`Unexpected action ${request.toolName}`);
    }
  } };
  const service = createWorkspaceCollaborationService(options);
  return { state, calls, handlers, tools, options, service, changeAccount: () => { current = false; },
    request: (action, args = {}) => service.dispatch({ accountScope: "account-one", agentId: "chat-one", action, ...(action === "accounts" ? {} : { accountId }), ...args }),
    writes: () => calls.filter(call => /CREATE_DRIVE_FILE|UPDATE_DOCUMENT_BATCH|CREATE_PERMISSION|UPDATE_PERMISSION|DELETE_PERMISSION|CREATE_COMMENT|DELETE_COMMENT/.test(call.toolName)) };
}

test("accounts explicitly pair Docs and Drive connections; requests reject foreign or injected scope", async t => {
  const f = await fixture(t);
  assert.deepEqual(await f.request("accounts"), { accounts: [{ id: accountId, label: "Google Docs: Docs work · Google Drive: Drive work" }] });
  await assert.rejects(f.request("read", { accountId: JSON.stringify([drive, "praxa:googledocs:other"]), documentId: "doc-one" }), /no longer connected/);
  await assert.rejects(f.request("read", { documentId: "doc-one", toolSlug: "GOOGLEDRIVE_DELETE_FILE" }), /unsupported/);
  await assert.rejects(f.request("invite", { documentId: "doc-one", email: "person@example.com", role: "owner" }), /Ownership/);
  assert.equal(f.calls.length, 0);
});

test("Docs metadata discovery uses exact schemas on its connected account before reading", async t => {
  const f = await fixture(t), execute = f.options.executeTool, discovery = [];
  f.tools.splice(0, f.tools.length, ...[drive, docs].flatMap(providerIdentifier => [
    { providerIdentifier, name: `${providerIdentifier}:COMPOSIO_SEARCH_TOOLS`, toolName: "COMPOSIO_SEARCH_TOOLS",
      inputSchema: schema({ query: str }, ["query"]) },
    { providerIdentifier, name: `${providerIdentifier}:COMPOSIO_EXECUTE_TOOL`, toolName: "COMPOSIO_EXECUTE_TOOL",
      inputSchema: schema({ toolSlug: str, arguments: { type: "object" } }, ["toolSlug", "arguments"]) },
  ]));
  f.options.executeTool = async (actor, request) => {
    if (request.toolName === "COMPOSIO_SEARCH_TOOLS") {
      discovery.push(request);
      const inputSchema = definitions[request.args.query];
      if (inputSchema) assert.equal(request.providerIdentifier, tool(request.args.query).providerIdentifier);
      return envelope({ tools: inputSchema ? [{ toolSlug: request.args.query, inputSchema }] : [] });
    }
    assert.equal(request.toolName, "COMPOSIO_EXECUTE_TOOL");
    assert.equal(request.providerIdentifier, tool(request.args.toolSlug).providerIdentifier);
    return execute(actor, { ...request, toolName: request.args.toolSlug, args: request.args.arguments });
  };
  assert.equal((await f.request("read", { documentId: "doc-one" })).document.markdown, "Original\n");
  assert.deepEqual(discovery.map(call => call.args.query).sort(), ["GOOGLEDOCS_GET_DOCS_DRIVE_FILE_METADATA", "GOOGLEDOCS_GET_DOCUMENT_BY_ID"].sort());
  assert.equal(f.writes().length, 0);
});

test("save preserves trailing Markdown newline and binds exact revision, document, tab, and Docs account", async t => {
  const f = await fixture(t);
  assert.equal((await f.request("read", { documentId: "doc-one" })).document.markdown, "Original\n");
  const result = await f.request("save", { documentId: "doc-one", revisionId: "r1", title: "Shared page", markdown: "Updated 😀\n" });
  const [write] = f.writes();
  assert.equal(write.providerIdentifier, docs); assert.equal(write.agentId, "chat-one");
  assert.deepEqual(write.args.write_control, { requiredRevisionId: "r1" });
  assert.deepEqual(write.args.requests[0], { deleteContentRange: { range: { startIndex: 1, endIndex: "Original\n".length + 1, tabId: "tab-one" } } });
  assert.equal(write.args.requests[1].insertText.text, "Updated 😀\n");
  assert.equal(result.document.markdown, "Updated 😀\n"); assert.equal(result.document.revisionId, "r1-next");
  assert.equal(f.calls.filter(call => call.toolName === "GOOGLEDOCS_GET_DOCUMENT_BY_ID").length, 2, "an acknowledged revision needs no retryable readback");
});

test("expected revision mismatch returns current remote content without writing", async t => {
  const f = await fixture(t, { revision: "r2", markdown: "Remote edit" });
  const result = await f.request("save", { documentId: "doc-one", revisionId: "r1", title: "Shared page", markdown: "Local edit" });
  assert.equal(result.conflict, true); assert.equal(result.document.markdown, "Remote edit"); assert.equal(f.writes().length, 0);
});

test("server-side required revision rejection returns a conflict and never retries the update", async t => {
  const f = await fixture(t);
  f.handlers.GOOGLEDOCS_UPDATE_DOCUMENT_BATCH = () => { f.state.revision = "r2"; f.state.markdown = "Collaborator"; return { successful: false, error: "The revision ID provided is not the latest revision ID." }; };
  const result = await f.request("save", { documentId: "doc-one", revisionId: "r1", title: "Shared page", markdown: "Local edit" });
  assert.equal(result.conflict, true); assert.equal(result.document.markdown, "Collaborator"); assert.equal(f.writes().length, 1);
});

test("unknown write errors stay errors; title changes never issue unguarded Drive updates", async t => {
  const f = await fixture(t);
  await assert.rejects(f.request("save", { documentId: "doc-one", revisionId: "r1", title: "Renamed", markdown: "Edit" }), /Rename this shared page in Google Docs/);
  assert.equal(f.writes().length, 0);
  f.handlers.GOOGLEDOCS_UPDATE_DOCUMENT_BATCH = () => ({ outcomeUnknown: true, error: "Network interrupted" });
  await assert.rejects(f.request("save", { documentId: "doc-one", revisionId: "r1", title: "Shared page", markdown: "Edit" }), /Network interrupted/);
  assert.equal(f.writes().length, 1);
});

test("view-only revision absence, multiple tabs, and styled bodies cannot be destructively replaced", async t => {
  const f = await fixture(t, { revision: "", owned: false, canEdit: false, canComment: false });
  assert.equal((await f.request("read", { documentId: "doc-one" })).document.canEdit, false);
  f.state.revision = "r1"; f.state.owned = true; f.state.canEdit = true;
  f.handlers.GOOGLEDOCS_GET_DOCUMENT_BY_ID = () => { const document = googleDocument(f.state); document.tabs.push({ ...document.tabs[0], tabProperties: { tabId: "tab-two" } }); return envelope(document); };
  assert.equal((await f.request("read", { documentId: "doc-one" })).document.canEdit, false);
  await assert.rejects(f.request("save", { documentId: "doc-one", revisionId: "r1", title: "Shared page", markdown: "Edit" }), /read-only|formatting, tabs/);
  f.handlers.GOOGLEDOCS_GET_DOCUMENT_BY_ID = () => { const document = googleDocument(f.state); document.tabs[0].documentTab.body.content[1].paragraph.elements[0].textRun.textStyle = { bold: true }; return envelope(document); };
  assert.equal((await f.request("read", { documentId: "doc-one" })).document.canEdit, false);
  assert.equal(f.writes().length, 0);
});

test("publish preflights exact nested revision control before creating anything", async t => {
  const f = await fixture(t, { exists: false });
  f.tools.find(item => item.toolName === "GOOGLEDOCS_UPDATE_DOCUMENT_BATCH").inputSchema = schema({ document_id: str, requests: { type: "array" }, write_control: obj({ targetRevisionId: str }) });
  await assert.rejects(f.request("publish", { localPageId: "local-one", title: "Shared page", markdown: "Draft" }), /required revision/);
  assert.equal(f.writes().length, 0);
});

test("publish creates marker atomically on Docs account and reuses an identical original", async t => {
  const f = await fixture(t, { exists: false });
  const first = await f.request("publish", { localPageId: "local-one", title: "Shared page", markdown: "Draft\n" });
  assert.equal(first.document.markdown, "Draft\n");
  const creation = f.calls.find(call => call.toolName === "GOOGLEDOCS_CREATE_DRIVE_FILE");
  assert.equal(creation.providerIdentifier, docs);
  assert.deepEqual(creation.args.app_properties, { praxaSpaces: "v1", praxaPageId: "local-one" });
  assert.match(creation.args.fields, /appProperties/);
  await f.request("publish", { localPageId: "local-one", title: "Shared page", markdown: "Draft\n" });
  assert.equal(f.calls.filter(call => call.toolName === "GOOGLEDOCS_CREATE_DRIVE_FILE").length, 1);
  await assert.rejects(f.request("publish", { localPageId: "local-one", title: "Shared page", markdown: "Different" }), /already has a different shared document/);
  assert.equal(f.writes().length, 2);
});

test("unconfirmed creation is not repeated after service recreation without the original marker", async t => {
  const f = await fixture(t, { exists: false });
  f.handlers.GOOGLEDOCS_CREATE_DRIVE_FILE = () => ({ outcomeUnknown: true, error: "Create timed out" });
  const request = { accountScope: "account-one", agentId: "chat-one", action: "publish", accountId, localPageId: "local-one", title: "Shared page", markdown: "Draft" };
  await assert.rejects(f.service.dispatch(request), /Create timed out/);
  const restored = createWorkspaceCollaborationService(f.options);
  await assert.rejects(restored.dispatch(request), /unconfirmed/);
  assert.equal(f.writes().length, 1);
});

test("invite checks current sharing authority and suppresses provider notification emails", async t => {
  const f = await fixture(t, { canShare: false });
  await assert.rejects(f.request("invite", { documentId: "doc-one", email: "person@example.com", role: "writer" }), /does not allow sharing/);
  assert.equal(f.writes().length, 0);
  f.state.canShare = true;
  const result = await f.request("invite", { documentId: "doc-one", email: "person@example.com", role: "writer" });
  const [write] = f.writes();
  assert.equal(write.providerIdentifier, drive); assert.equal(write.args.send_notification_email, false);
  assert.equal(result.sharing.members.find(member => member.email === "person@example.com").role, "writer");
  await assert.rejects(f.request("removeMember", { documentId: "doc-one", permissionId: "owner" }), /Owner, inherited/);
  assert.equal(f.writes().length, 1);
});

test("link permissions use actual anyone ACLs without enabling discovery or ownership transfer", async t => {
  const f = await fixture(t);
  const result = await f.request("setLinkAccess", { documentId: "doc-one", linkAccess: "reader" });
  assert.equal(result.sharing.linkAccess, "reader");
  assert.deepEqual(f.writes()[0].args, { file_id: "doc-one", type: "anyone", role: "reader", allow_file_discovery: false });
  f.state.permissions.push({ id: "public-link", type: "anyone", role: "reader", permissionDetails: [{ inherited: true }] });
  await assert.rejects(f.request("setLinkAccess", { documentId: "doc-one", linkAccess: "restricted" }), /inherited/);
  assert.equal(f.writes().length, 1);
});

test("comments derive deletion authority from author.me and acknowledged changes need no followup list", async t => {
  const f = await fixture(t);
  const initial = await f.request("comments", { documentId: "doc-one" });
  assert.equal(initial.comments[0].canDelete, true); assert.equal(initial.comments[1].canDelete, false);
  await assert.rejects(f.request("removeComment", { documentId: "doc-one", commentId: "comment-other" }), /Only your own/);
  const added = await f.request("addComment", { documentId: "doc-one", text: "Review this" });
  assert.equal(added.comments.at(-1).text, "Review this"); assert.equal(added.comments.at(-1).isMine, true);
  const removed = await f.request("removeComment", { documentId: "doc-one", commentId: "comment-mine" });
  assert.equal(removed.comments.some(comment => comment.id === "comment-mine"), false);
  assert.equal(f.calls.filter(call => call.toolName === "GOOGLEDRIVE_LIST_COMMENTS").length, 4);
  assert.equal(f.writes().length, 2);
  assert.equal(Object.hasOwn(f.writes()[0].args, "fields"), false, "older comment actions omit unsupported optional fields");
  f.tools.splice(f.tools.findIndex(item => item.toolName === "GOOGLEDRIVE_CREATE_COMMENT"), 1,
    tool("GOOGLEDRIVE_CREATE_COMMENT", schema({ file_id: str, content: str, fields: str }, ["file_id", "content"])));
  f.handlers.GOOGLEDRIVE_CREATE_COMMENT = () => envelope({ id: "accepted-comment" });
  const accepted = await f.request("addComment", { documentId: "doc-one", text: "Already submitted" });
  assert.match(accepted.warning, /Google accepted the comment/);
  assert.equal(accepted.comments.length, 2);
  assert.equal(f.writes().at(-1).args.fields, "id,content,createdTime,author(displayName,me),resolved");
  assert.equal(f.writes().length, 3, "an incomplete acknowledged response is never repeated");
});

test("in-flight account changes discard results before another connected action", async t => {
  const f = await fixture(t);
  f.handlers.GOOGLEDOCS_GET_DOCS_DRIVE_FILE_METADATA = () => { f.changeAccount(); return envelope(file(f.state)); };
  await assert.rejects(f.request("read", { documentId: "doc-one" }), /account changed/);
  assert.equal(f.calls.length, 1);
});

test("permission mutations on the same document are serialized and recheck capabilities", async t => {
  const f = await fixture(t);
  f.state.permissions.push({ id: "member", type: "user", role: "reader", emailAddress: "person@example.com" });
  let finish, entered;
  const started = new Promise(resolve => { entered = resolve; });
  f.handlers.GOOGLEDRIVE_UPDATE_PERMISSION = () => { entered(); return new Promise(resolve => { finish = () => { f.state.canShare = false; resolve(envelope({ id: "member", role: "writer" })); }; }); };
  const first = f.request("setRole", { documentId: "doc-one", permissionId: "member", role: "writer" });
  await started;
  const second = f.request("removeMember", { documentId: "doc-one", permissionId: "member" });
  finish();
  await first;
  await assert.rejects(second, /does not allow sharing/);
  assert.equal(f.writes().length, 1);
});
