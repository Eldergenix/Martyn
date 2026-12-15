import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { transform } from "esbuild";

const source = await readFile(new URL("../source/electron-main/content-studio/publishing.ts", import.meta.url), "utf8");
const { code } = await transform(source, { format: "esm", loader: "ts", target: "es2022" });
const { createStudioPublisher, PublicationError } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

const provider = "praxa:twitter:account-one";
const otherProvider = "praxa:twitter:account-two";
const postSlug = "TWITTER_CREATION_OF_A_POST";
const uploadSlug = "TWITTER_UPLOAD_MEDIA";
const postSchema = { type: "object", properties: {
  text: { anyOf: [{ type: "string" }, { type: "null" }] },
  media_media_ids: { type: "array", items: { type: "string" }, maxItems: 4 },
} };
const urlUploadSchema = { type: "object", required: ["media_url"], properties: {
  media_url: { type: "string", format: "uri" }, media_category: { type: "string", enum: ["tweet_image"] },
} };
// Current official Composio schema: raw HTTPS URLs cannot be substituted for s3key.
const fileUploadSchema = { type: "object", required: ["media"], properties: {
  media: { type: "object", required: ["name", "mimetype", "s3key"], properties: {
    name: { type: "string" }, mimetype: { type: "string" }, s3key: { type: "string" },
  } },
} };
function tool(toolName, inputSchema, selectedProvider = provider) {
  return { name: `${selectedProvider}:${toolName}`, providerIdentifier: selectedProvider, toolName, inputSchema,
    description: 'Connection metadata (labels only): {"connector":"Twitter","account":"Brand"}. Action description.' };
}
function envelope(payload) {
  return { result: { case: "success", value: { content: [
    { content: { case: "text", value: { text: "Connector instructions: This is not an execution result." } } },
    { content: { case: "text", value: { text: JSON.stringify(payload) } } },
  ] } } };
}
function success(id) { return envelope({ successful: true, data: { data: { id } }, error: null }); }
function draft(overrides = {}) {
  return { id: "draft-one", projectId: "project-one", caption: "A considered new post", assetIds: [], connectionId: provider,
    revision: 2, approvedRevision: 2, status: "publishing", scheduledAt: null, publication: null,
    error: null, createdAt: 1, updatedAt: 1, ...overrides };
}
function asset(id = "asset-one", overrides = {}) {
  return { id, projectId: "project-one", jobId: "job-one", kind: "image", name: "Frame", url: `https://assets.example.com/${id}.png`, createdAt: 1, ...overrides };
}
function input(overrides = {}) {
  return { draft: draft(), assets: [], agentId: "bot-one", attemptId: "attempt-one", assertCurrent() {}, ...overrides };
}

test("publishes the exact approved caption only on the selected account and records a real post ID", async () => {
  const calls = [];
  const publisher = createStudioPublisher({
    listTools: async () => [tool(postSlug, postSchema, otherProvider), tool(postSlug, postSchema)],
    executeTool: async request => { calls.push(request); return success("1876000000000000001"); },
  });
  const result = await publisher.publish(input());
  assert.deepEqual(result, { id: "1876000000000000001", url: "https://x.com/i/web/status/1876000000000000001" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].providerIdentifier, provider);
  assert.equal(calls[0].agentId, "bot-one");
  assert.equal(calls[0].toolName, postSlug);
  assert.deepEqual(calls[0].args, { text: "A considered new post" });
  assert.match(calls[0].toolCallId, /^studio:[a-f0-9]{40}:post$/);
});

test("discovers allowlisted schemas through the existing connection-scoped meta tools", async () => {
  const search = tool("COMPOSIO_SEARCH_TOOLS", { type: "object", required: ["query"], properties: { query: { type: "string" } } });
  const execute = tool("COMPOSIO_EXECUTE_TOOL", { type: "object", required: ["toolSlug", "arguments"], properties: {
    toolSlug: { type: "string" }, arguments: { type: "object" },
  } });
  const calls = [];
  const publisher = createStudioPublisher({ listTools: async () => [search, execute], executeTool: async request => {
    calls.push(request);
    if (request.toolName === search.toolName) return envelope({ tools: [
      { toolSlug: postSlug, inputSchema: postSchema }, { toolSlug: uploadSlug, inputSchema: fileUploadSchema },
      { toolSlug: "TWITTER_DELETE_POST", inputSchema: postSchema },
    ] });
    return success("1876000000000000002");
  } });
  assert.deepEqual(await publisher.listConnections(), [{ id: provider, label: "X · Brand", platform: "x", supportsImages: false }]);
  await publisher.publish(input({ agentId: null }));
  assert(calls.every(call => call.providerIdentifier === provider));
  const published = calls.at(-1);
  assert.equal(published.toolName, "COMPOSIO_EXECUTE_TOOL");
  assert.deepEqual(published.args, { toolSlug: postSlug, arguments: { text: "A considered new post" } });
  assert.equal(Object.hasOwn(published, "agentId"), false);
});

test("FileUploadable-only accounts fail image approval without fabricating a file or sending a post", async () => {
  let writes = 0;
  const publisher = createStudioPublisher({ listTools: async () => [tool(postSlug, postSchema), tool(uploadSlug, fileUploadSchema)],
    executeTool: async () => { writes++; return success("123"); } });
  const saved = draft({ status: "draft", approvedRevision: null, assetIds: ["asset-one"] });
  await assert.rejects(publisher.assertDraft(saved, [asset()]), /requires a file upload bridge/);
  assert.equal(saved.status, "draft");
  assert.equal(writes, 0);
});

test("URL-capable schemas upload each selected image on the same account before posting media IDs", async () => {
  const calls = [];
  const assets = [asset("one"), asset("two")];
  const publisher = createStudioPublisher({ listTools: async () => [tool(postSlug, postSchema), tool(uploadSlug, urlUploadSchema), tool(uploadSlug, urlUploadSchema, otherProvider)],
    executeTool: async request => {
      calls.push(request);
      return success(request.toolName === uploadSlug ? String(100 + calls.length) : "999");
    } });
  assert.equal((await publisher.listConnections())[0].supportsImages, true);
  await publisher.publish(input({ assets, draft: draft({ assetIds: ["one", "two"] }) }));
  assert.equal(calls.length, 3);
  assert(calls.every(call => call.providerIdentifier === provider));
  assert.deepEqual(calls[0].args, { media_url: assets[0].url, media_category: "tweet_image" });
  assert.deepEqual(calls[1].args, { media_url: assets[1].url, media_category: "tweet_image" });
  assert.deepEqual(calls[2].args, { text: "A considered new post", media_media_ids: ["101", "102"] });
});

test("rejects wrong-project, non-image, duplicate and private-URL assets before any connector call", async () => {
  let calls = 0;
  const publisher = createStudioPublisher({ listTools: async () => [tool(postSlug, postSchema), tool(uploadSlug, urlUploadSchema)],
    executeTool: async () => { calls++; return success("123"); } });
  for (const changed of [asset("asset-one", { projectId: "different" }), asset("asset-one", { kind: "video" }),
    asset("asset-one", { url: "https://127.1/picture.png" }), asset("asset-one", { url: "https://host.local/picture.png" }),
    asset("asset-one", { url: "https://user:password@example.com/picture.png" })]) {
    await assert.rejects(publisher.publish(input({ draft: draft({ assetIds: ["asset-one"] }), assets: [changed] })), PublicationError);
  }
  await assert.rejects(publisher.publish(input({ draft: draft({ assetIds: ["asset-one", "asset-one"] }), assets: [asset()] })), /different images/);
  assert.equal(calls, 0);
});

test("outer connector success cannot hide action rejection or an unknown/missing post result", async () => {
  for (const [payload, unknown] of [
    [{ successful: false, error: "Invalid text", data: {} }, false],
    [{ successful: true, data: { errors: [{ detail: "Rejected" }], data: { id: "123" } } }, false],
    [{ ok: false, status: "outcome_unknown", outcomeUnknown: true }, true],
    [{ successful: false, error: "Request timed out" }, true],
    [{ successful: true, data: {} }, true],
    [{ successful: true, data: { data: { id: 1876000000000000000 } } }, true],
    [{ data: { data: { id: "123" } } }, true],
  ]) {
    const publisher = createStudioPublisher({ listTools: async () => [tool(postSlug, postSchema)], executeTool: async () => envelope(payload) });
    await assert.rejects(publisher.publish(input()), error => error instanceof PublicationError && error.outcomeUnknown === unknown);
  }
});

test("native approval denial is definite while transport failure after post dispatch is uncertain", async () => {
  const denied = createStudioPublisher({ listTools: async () => [tool(postSlug, postSchema)], executeTool: async () => (
    { result: { case: "error", value: { error: "The user declined this connector action." } } }
  ) });
  await assert.rejects(denied.publish(input()), error => !error.outcomeUnknown && /declined/.test(error.message));
  const broken = createStudioPublisher({ listTools: async () => [tool(postSlug, postSchema)], executeTool: async () => { throw new Error("connection closed"); } });
  await assert.rejects(broken.publish(input()), error => error.outcomeUnknown === true);
});

test("a changed account or revoked draft between upload and publication stops the post", async () => {
  const calls = [];
  let current = true;
  const publisher = createStudioPublisher({ listTools: async () => [tool(postSlug, postSchema), tool(uploadSlug, urlUploadSchema)], executeTool: async request => {
    calls.push(request); current = false; return success("123");
  } });
  await assert.rejects(publisher.publish(input({ draft: draft({ assetIds: ["asset-one"] }), assets: [asset()],
    async assertCurrent() { await Promise.resolve(); if (!current) throw new Error("account changed"); } })), /account changed/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].toolName, uploadSlug);
});

test("account change after post dispatch preserves uncertainty instead of confirming publication", async () => {
  let current = true;
  const publisher = createStudioPublisher({ listTools: async () => [tool(postSlug, postSchema)], executeTool: async () => { current = false; return success("123"); } });
  await assert.rejects(publisher.publish(input({ async assertCurrent() { await Promise.resolve(); if (!current) throw new Error("account changed"); } })),
    error => error instanceof PublicationError && error.outcomeUnknown);
});

test("rejects stale approvals and future schedules before dispatch, and unsupported required fields during discovery", async () => {
  let calls = 0;
  const publisher = createStudioPublisher({ listTools: async () => [tool(postSlug, postSchema)], executeTool: async () => { calls++; return success("123"); } });
  for (const changed of [draft({ approvedRevision: 1 }), draft({ status: "published" }), draft({ scheduledAt: Date.now() + 60_000 })]) {
    await assert.rejects(publisher.publish(input({ draft: changed })), PublicationError);
  }
  const unsupported = createStudioPublisher({ listTools: async () => [tool(postSlug, { ...postSchema, required: ["custom_audience"] })],
    executeTool: async () => { calls++; return success("123"); } });
  assert.deepEqual(await unsupported.listConnections(), []);
  await assert.rejects(unsupported.publish(input()), /no supported create-post action/);
  assert.equal(calls, 0);
});

test("incomplete image processing cannot be mistaken for a media ID ready to publish", async () => {
  let calls = 0;
  const publisher = createStudioPublisher({ listTools: async () => [tool(postSlug, postSchema), tool(uploadSlug, urlUploadSchema)], executeTool: async () => {
    calls++; return envelope({ successful: true, data: { processing_info: { state: "pending" }, data: { id: "123" } } });
  } });
  await assert.rejects(publisher.publish(input({ draft: draft({ assetIds: ["asset-one"] }), assets: [asset()] })), /not finished processing/);
  assert.equal(calls, 1);
});
