import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { build } from "esbuild";

const compiled = await build({ entryPoints: ["frontend/src/production/codex-workspace/spaces-site-service.ts"], bundle: true, write: false, platform: "node", format: "esm", target: "node22" });
const { createSpacesSiteService, readSpacesSite, serializeSpacesSite } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
const html = '<!doctype html><html><body><h1>Saved site</h1><script>const label = "```html";</script></body></html>';

function fixture() {
  const state = { pages: [], calls: [], submits: [], reads: [], writes: 0, current: true, lookup: () => ({ outcome: "unknown-durability" }), artifacts: [], onSubmit: null };
  const workspace = {
    pagesFor: () => state.pages,
    async createPage(draft) { const page = { ...draft, id: `page-${state.pages.length}`, createdAt: 1, updatedAt: 1 }; state.pages.push(page); return page; },
    async updatePage(id, patch) { state.writes++; const page = { ...state.pages.find(item => item.id === id), ...patch, updatedAt: state.writes + 1 }; state.pages = state.pages.map(item => item.id === id ? page : item); return page; },
  };
  const provider = {
    scopeKey: "account:chat-one", label: "Files",
    async listArtifacts() { return { items: state.artifacts }; },
    async readText(path) { state.reads.push(path); return { kind: "text", text: html, truncated: false, bytes: html.length }; },
  };
  const service = createSpacesSiteService({ accountKey: "account-one", hostingAccountScope: "native-account-one", workspace,
    client: { async call(method, args) { state.calls.push({ method, args }); return state.lookup(method, args); } },
    assertCurrent() { if (!state.current) throw new Error("account changed"); },
    artifactProviderFor(agentId) { assert.equal(agentId, "chat-one"); return provider; },
    async submitSite(input) {
      state.submits.push(input);
      assert.equal(readSpacesSite(state.pages[0]).requestKey, input.requestKey, "request identity must be saved before the journal is invoked");
      await input.onChatCreated("chat-one");
      assert.equal(readSpacesSite(state.pages[0]).agentId, "chat-one", "chat identity must be saved before dispatch");
      if (state.onSubmit) await state.onSubmit(input);
      return { agentId: "chat-one", nonce: input.requestKey };
    },
  });
  return { service, state, provider };
}
function artifact(overrides = {}) { return { id: "html-one", path: "praxa-artifact:html-one", agentId: "chat-one", entryId: "submission-one", name: "index.html", kind: "file", mimeType: "text/html", timestampMs: 2, size: html.length, ...overrides }; }
function accept(state, overrides = {}) { state.lookup = (_method, args) => ({ outcome: "found", record: { accountSlot: "account-one", agentId: "chat-one", clientNonce: args.clientNonce, status: "accepted", acceptedAtMs: 1, submissionId: "submission-one", ...overrides } }); }

test("versioned site metadata and fenced HTML round-trip without allowing comment or code-fence injection", () => {
  const document = { version: 1, status: "ready", prompt: '<!-- --> → \\ "'.repeat(400), requestKey: "request-one", createdAt: 1, html };
  const markdown = serializeSpacesSite(document);
  assert.deepEqual(readSpacesSite({ kind: "site", markdown }), document);
  assert.equal(readSpacesSite({ kind: "page", markdown }), null);
  assert.equal(readSpacesSite({ kind: "site", markdown: markdown.replace('"version":1', '"version":2') }), null);
  assert.equal(readSpacesSite({ kind: "site", markdown: `${markdown}\nextra` }), null);
});

test("uncertain submissions retain one nonce and reconcile only the original chat and artifact", async () => {
  const { service, state } = fixture();
  state.onSubmit = async () => { throw new Error("send reply lost"); };
  let page = await service.create("A useful site", "Build an interactive calculator");
  const requestKey = readSpacesSite(page).requestKey;
  assert.equal(readSpacesSite(page).status, "outcome_unknown");
  assert.equal(readSpacesSite(page).agentId, "chat-one");
  page = await service.check(page);
  assert.equal(readSpacesSite(page).status, "outcome_unknown");
  assert.equal(state.submits.length, 1);
  accept(state);
  state.artifacts = [artifact({ id: "wrong-chat", path: "praxa-artifact:wrong-chat", agentId: "other-chat" }), artifact({ id: "wrong-request", path: "praxa-artifact:wrong-request", entryId: "other-submission" }), artifact()];
  page = await service.check(page);
  assert.equal(readSpacesSite(page).status, "ready");
  assert.equal(readSpacesSite(page).html, html);
  assert.deepEqual(state.reads, ["praxa-artifact:html-one"]);
  assert(state.calls.every(call => call.method === "promptAcceptanceStatus" && call.args.agentId === "chat-one" && call.args.clientNonce === requestKey));
  assert.equal(state.submits.length, 1, "read-only recovery must never create another generation");
  const edited = html.replace("Saved site", "Edited site");
  page = await service.saveSource(page, edited);
  page = await service.check(page);
  assert.equal(readSpacesSite(page).html, edited, "status checks cannot replace saved edits with old generated HTML");
  assert.equal(state.reads.length, 1);
});

test("a mismatched acceptance receipt cannot select or read any artifact", async () => {
  const { service, state } = fixture();
  let page = await service.create("A useful site", "A calendar");
  accept(state, { agentId: "other-chat" }); state.artifacts = [artifact()];
  page = await service.check(page);
  assert.match(readSpacesSite(page).error, /does not match/);
  assert.deepEqual(state.reads, []);
  assert.equal(state.submits.length, 1);
});

test("complete HTML saved as text is adopted after ordinary text candidates without crossing submission ownership", async () => {
  const { service, state, provider } = fixture();
  let page = await service.create("A useful site", "A calendar");
  accept(state);
  const note = artifact({ id: "notes", path: "praxa-artifact:notes", name: "notes.txt", mimeType: "text/plain", timestampMs: 3 });
  const output = artifact({ name: "index.txt", mimeType: "text/plain" });
  provider.readText = async path => {
    state.reads.push(path);
    const text = path === output.path ? html : 'The site uses <div> elements. Example: <html><body>Example only</body></html>';
    return { kind: "text", text, truncated: false, bytes: text.length };
  };
  state.artifacts = [note];
  page = await service.check(page);
  assert.equal(readSpacesSite(page).status, "generating");
  assert.equal(readSpacesSite(page).html, "");
  assert.equal(readSpacesSite(page).error, undefined, "ordinary text must not fail or complete the pending site");
  state.reads = [];
  state.artifacts = [note, artifact({ id: "other-request", path: "praxa-artifact:other-request", name: "index.txt", mimeType: "text/plain", entryId: "other-submission" }), output];
  page = await service.check(page);
  assert.equal(readSpacesSite(page).status, "ready");
  assert.equal(readSpacesSite(page).html, html);
  assert.equal(readSpacesSite(page).artifactId, output.id);
  assert.deepEqual(state.reads, [note.path, output.path]);
  assert.equal(state.submits.length, 1);
});

test("account changes fence a pending submission before it can mutate a different account", async () => {
  const { service, state } = fixture();
  state.onSubmit = async () => { state.current = false; };
  await assert.rejects(service.create("A useful site", "A calendar"), /account changed/);
  assert.equal(state.writes, 1, "only the old account's pre-dispatch chat binding was saved");
  assert.equal(state.submits.length, 1);
  assert.equal(state.calls.length, 0);
});

async function hostingFixture() {
  const result = fixture();
  let page = await result.service.create("A useful site", "An interactive counter");
  accept(result.state); result.state.artifacts = [artifact()];
  page = await result.service.check(page);
  const host = { remote: null, artifacts: new Map(), operations: new Map(), approvalRequired: false, loseUpload: false, loseAction: false, lookupUpload: true };
  const complete = operation => {
    const remote = host.remote;
    if (operation.action === "update") {
      const source = host.artifacts.get(operation.replacementArtifactId);
      remote.artifactId = source.artifactId; remote.artifactSha256 = source.sha256;
    }
    if (operation.action === "publish") remote.state = "published";
    if (operation.action === "unpublish") { remote.state = "unpublished"; delete remote.url; delete remote.hostingVerifiedAt; }
    if (remote.state === "published") { remote.url = `https://${remote.slug}.sites.praxa.test/`; remote.hostingVerifiedAt = new Date().toISOString(); }
    remote.revision += 1; operation.state = "completed";
  };
  result.state.calls = [];
  result.state.lookup = (method, args) => {
    assert.equal(method, "spacesSiteHosting");
    assert.equal(args.accountScope, "native-account-one");
    const saved = readSpacesSite(result.state.pages[0]).hosting;
    const attempt = saved?.attempt;
    if (["upload", "register", "act"].includes(args.kind)) assert.equal(attempt.sent, true, "each effect phase must be journaled before dispatch");
    if (args.kind === "upload") {
      const uploaded = { artifactId: `uploaded-${host.artifacts.size}`, filename: args.filename, sha256: createHash("sha256").update(args.html).digest("hex"), size: Buffer.byteLength(args.html) };
      host.artifacts.set(uploaded.artifactId, uploaded);
      if (host.loseUpload) { host.loseUpload = false; throw new Error("upload response lost"); }
      return uploaded;
    }
    if (args.kind === "findUpload") return host.lookupUpload ? [...host.artifacts.values()].find(item => item.filename === args.filename && item.sha256 === args.sha256 && item.size === args.size) ?? null : null;
    if (args.kind === "register") {
      assert.equal(host.remote, null);
      const source = host.artifacts.get(args.artifactId);
      host.remote = { id: "public-site-one", revision: 1, title: args.title, slug: args.slug, state: "draft", artifactId: source.artifactId, artifactSha256: source.sha256 };
      return { ...host.remote };
    }
    if (args.kind === "find") return host.remote && host.remote.slug === args.slug && host.remote.artifactId === args.artifactId ? { ...host.remote } : null;
    if (args.kind === "get") return { ...host.remote };
    if (args.kind === "act") {
      assert.equal(host.operations.has(args.idempotencyKey), false, "an effect must not be resent");
      const operation = { id: `operation-${host.operations.size}`, capability: "sites", action: args.action, state: host.approvalRequired ? "waiting_for_approval" : "completed", revision: 1,
        resource: { kind: "site", id: args.siteId, revision: args.expectedRevision }, idempotencyKey: args.idempotencyKey,
        actionFingerprint: "exact-action", snapshotFingerprint: "exact-snapshot", replacementArtifactId: args.replacementArtifactId };
      if (host.approvalRequired) operation.approvalId = `approval-${host.operations.size}`;
      else complete(operation);
      host.operations.set(args.idempotencyKey, operation);
      if (host.loseAction) { host.loseAction = false; throw new Error("publish response lost"); }
      return { ...operation };
    }
    const operation = args.kind === "decide" ? [...host.operations.values()].find(item => item.id === args.operationId) : host.operations.get(args.idempotencyKey);
    if (args.kind === "decide") {
      assert.equal(args.approvalId, operation.approvalId);
      assert.equal(args.actionFingerprint, operation.actionFingerprint);
      assert.equal(args.snapshotFingerprint, operation.snapshotFingerprint);
      if (args.decision === "approve") complete(operation); else operation.state = "cancelled";
    }
    const approval = operation?.state === "waiting_for_approval" ? { id: operation.approvalId, operationId: operation.id, revision: 1,
      actionFingerprint: operation.actionFingerprint, snapshotFingerprint: operation.snapshotFingerprint,
      summary: "Publish this exact saved HTML publicly.", expiresAt: new Date(Date.now() + 60_000).toISOString() } : undefined;
    return { site: { ...host.remote }, operation: operation ? { ...operation } : null, ...(approval ? { approval } : {}) };
  };
  return { ...result, page, host };
}

test("publication binds approval and saved HTML through update and unpublish at one durable address", async () => {
  const { service, state, host, page: original } = await hostingFixture();
  host.approvalRequired = true;
  let page = await service.publish(original, "spaces-counter");
  assert.equal(readSpacesSite(page).hosting.attempt.status, "waiting_for_approval");
  assert.equal(page.url, "");
  assert(!state.calls.some(call => call.args.kind === "decide"), "the user must decide the actual publication approval");
  page = await service.decideHosting(page, "approve");
  const publicUrl = page.url;
  assert.equal(readSpacesSite(page).hosting.attempt.status, "completed");
  assert.equal(publicUrl, "https://spaces-counter.sites.praxa.test/");
  host.approvalRequired = false;
  const edited = html.replace("Saved site", "Updated counter");
  page = await service.saveSource(page, edited);
  page = await service.updatePublished(page);
  assert.equal(page.url, publicUrl);
  assert.equal(readSpacesSite(page).hosting.remote.id, "public-site-one");
  assert.equal(readSpacesSite(page).hosting.remote.artifactSha256, createHash("sha256").update(edited).digest("hex"));
  page = await service.unpublish(page);
  assert.equal(readSpacesSite(page).hosting.remote.state, "unpublished");
  assert.equal(page.url, "");
});

test("a lost publication reply reconciles its exact operation without resending or accepting new source", async () => {
  const { service, state, host, page: original } = await hostingFixture();
  host.loseAction = true;
  let page = await service.publish(original, "spaces-counter");
  const attempt = readSpacesSite(page).hosting.attempt;
  assert.equal(attempt.status, "outcome_unknown");
  await assert.rejects(service.saveSource(page, html.replace("Saved site", "Another version")), /original publication/);
  const before = state.calls.length;
  page = await service.refreshHosting(page);
  assert.deepEqual(state.calls.slice(before).map(call => call.args.kind), ["observe"]);
  assert.equal(state.calls.at(-1).args.idempotencyKey, `${attempt.key}:publish`);
  assert.equal(readSpacesSite(page).hosting.attempt.status, "completed");
  assert.equal(state.calls.filter(call => call.args.kind === "act").length, 1);
});

test("lost HTML upload recovery is read-only and continues only the next unsent phase", async () => {
  const { service, state, host, page: original } = await hostingFixture();
  host.loseUpload = true; host.lookupUpload = false;
  let page = await service.publish(original, "spaces-counter");
  page = await service.refreshHosting(page);
  assert.equal(readSpacesSite(page).hosting.attempt.status, "outcome_unknown");
  assert.equal(host.remote, null);
  host.lookupUpload = true;
  page = await service.refreshHosting(page);
  assert.equal(readSpacesSite(page).hosting.attempt.status, "continue");
  assert.equal(readSpacesSite(page).hosting.attempt.phase, "register");
  assert.equal(host.remote, null, "observing an upload cannot publish a new public site");
  page = await service.continueHosting(page);
  assert.equal(readSpacesSite(page).hosting.attempt.status, "completed");
  assert.equal(state.calls.filter(call => call.args.kind === "upload").length, 1);
  assert.equal(state.calls.filter(call => call.args.kind === "register").length, 1);
});
