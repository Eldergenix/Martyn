import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const built = await build({ entryPoints: [fileURLToPath(new URL("../source/electron-main/content-studio/muapi-publishing.ts", import.meta.url))],
  bundle: true, platform: "node", format: "esm", target: "es2022", write: false });
const { createMuapiStudioPublisher, createCombinedStudioPublisher } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`);

const key = "muapi-secret-test-key";
const owner = "praxa-user-one";
const external = `praxa-desktop:${createHash("sha256").update(owner).digest("hex")}`;
function account(overrides = {}) { return { id: 57, platform_name: "instagram", account_name: "Brand account", external_user_id: external, connected: true, ...overrides }; }
function response(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } }); }
function asset(overrides = {}) { return { id: "image-one", projectId: "project-one", kind: "image", name: "Brand photo", jobId: "generation-one", createdAt: 1, url: "https://cdn.muapi.ai/generated-photo.jpg", ...overrides }; }
function draft(overrides = {}) { return { id: "draft-one", projectId: "project-one", caption: "The approved caption", assetIds: ["image-one"], connectionId: "muapi:instagram:57",
  revision: 3, approvedRevision: 3, scheduledAt: null, status: "publishing", publication: null, publicationRequestId: null,
  error: null, createdAt: 1, updatedAt: 1, ...overrides }; }
function input(overrides = {}) { return { draft: draft(), assets: [asset()], agentId: "bot-one", attemptId: "attempt-one", async assertCurrent() {}, ...overrides }; }
function setup(handler) {
  const state = { owner, key }, calls = [];
  const publisher = createMuapiStudioPublisher({ getAccountKey: () => state.owner, getApiKey: async () => state.key,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return handler?.(url, init, state) ?? response([account()]);
    } });
  return { publisher, state, calls };
}

test("lists only the signed-in Praxa user's connected Instagram accounts", async () => {
  const { publisher, calls } = setup(() => response([
    account(), account({ id: 58, external_user_id: "another-user" }), account({ id: 59, connected: false }),
    account({ id: 60, platform_name: "youtube" }), account({ id: "61" }),
  ]));
  assert.deepEqual(await publisher.listConnections(), [{ id: "muapi:instagram:57", label: "Brand account", platform: "instagram", supportsImages: true, supportsVideo: true }]);
  const query = new URL(calls[0].url);
  assert.equal(query.origin, "https://api.muapi.ai");
  assert.equal(query.pathname, "/api/v1/social/ext/accounts");
  assert.equal(query.searchParams.get("external_user_id"), external);
  assert.equal(calls[0].init.headers["x-api-key"], key);
  assert.equal(calls[0].init.redirect, "error");
});

test("connect URL uses a derived external identity and accepts only trusted HTTPS OAuth origins", async () => {
  const { publisher, calls } = setup(() => response({ url: "https://www.facebook.com/v23.0/dialog/oauth?state=opaque&client_id=123" }));
  const linked = await publisher.connectSocial({ platform: "instagram", external_user_id: "attacker-selected" });
  assert.match(linked.url, /^https:\/\/www\.facebook\.com\//);
  assert.equal(calls[0].url, "https://api.muapi.ai/api/v1/social/instagram/connect-url");
  assert.deepEqual(JSON.parse(calls[0].init.body), { external_user_id: external });
  for (const url of ["http://www.facebook.com/oauth", "https://facebook.com.attacker.example/oauth", "https://user:pass@www.facebook.com/oauth",
    `https://www.facebook.com/oauth?api_key=${key}`, "https://127.0.0.1/oauth"]) {
    const unsafe = setup(() => response({ url })).publisher;
    await assert.rejects(unsafe.connectSocial({ platform: "instagram" }), /sign-in link/);
  }
});

test("image feeds and video reels submit exact approved payloads and return only a durable request handle", async () => {
  for (const kind of ["image", "video"]) {
    const { publisher, calls } = setup(url => new URL(url).pathname === "/api/v1/instagram-publish"
      ? response({ request_id: "publish-request-one", status: "processing" }) : response([account()]));
    const selected = asset({ kind, url: kind === "video" ? "https://cdn.muapi.ai/generated-video.mp4" : asset().url });
    assert.deepEqual(await publisher.publish(input({ assets: [selected] })), { requestId: "publish-request-one" });
    assert.equal(calls.length, 2);
    assert(calls.every(call => !call.url.includes("/predictions/")));
    assert.deepEqual(JSON.parse(calls[1].init.body), { account_id: 57, media_url: selected.url, caption: "The approved caption",
      media_type: kind === "image" ? "IMAGE" : "VIDEO", placement: kind === "image" ? "timeline" : "reels" });
  }
});

test("rejects stale approvals, existing handles, unsafe media and wrong-project assets before submission", async () => {
  const { publisher, calls } = setup();
  for (const changed of [draft({ approvedRevision: 2 }), draft({ publicationRequestId: "already-submitted" }),
    draft({ scheduledAt: Date.now() + 60_000 }), draft({ assetIds: [] }), draft({ caption: "x".repeat(2201) })]) {
    await assert.rejects(publisher.publish(input({ draft: changed })));
  }
  for (const changed of [asset({ projectId: "other-project" }), asset({ kind: "audio" }), asset({ url: "https://127.1/media.png" }),
    asset({ url: "https://host.local/media.png" }), asset({ url: "https://user:pass@example.com/media.png" })]) {
    await assert.rejects(publisher.publish(input({ assets: [changed] })));
  }
  assert.equal(calls.length, 0);
});

test("a foreign or disconnected Instagram account cannot be published through the developer API key", async () => {
  const { publisher, calls } = setup(() => response([account({ external_user_id: "another-user" })]));
  await assert.rejects(publisher.publish(input()), /not connected for the signed-in/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, "GET");
});

test("account/credential changes and asynchronous revocation are fenced before a post", async () => {
  for (const mutation of [state => { state.owner = "other-user"; }, state => { state.key = "other-provider-key"; }]) {
    const { publisher, calls } = setup((_url, _init, state) => { mutation(state); return response([account()]); });
    await assert.rejects(publisher.publish(input()), /changed/);
    assert.equal(calls.length, 1);
  }
  let allowed = true;
  const { publisher, calls } = setup(() => { allowed = false; return response([account()]); });
  await assert.rejects(publisher.publish(input({ async assertCurrent() { await Promise.resolve(); if (!allowed) throw new Error("revoked"); } })), /context changed/);
  assert.equal(calls.length, 1);
});

test("ambiguous POST failures never retry or become published", async () => {
  for (const publishResponse of [() => { throw new Error(`transport error ${key}`); }, () => response({ status: "processing" }),
    () => response({ request_id: "../another-job" }), () => response({ error: key }, 503),
    () => new Response("x".repeat(600_000), { status: 200 })]) {
    const { publisher, calls } = setup(url => new URL(url).pathname === "/api/v1/instagram-publish" ? publishResponse() : response([account()]));
    await assert.rejects(publisher.publish(input()), error => error.outcomeUnknown === true && !error.message.includes(key));
    assert.equal(calls.filter(call => call.init.method === "POST").length, 1);
  }
  const rejected = setup(url => new URL(url).pathname === "/api/v1/instagram-publish" ? response({ error: key }, 401) : response([account()])).publisher;
  await assert.rejects(rejected.publish(input()), error => error.outcomeUnknown === false && !error.message.includes(key));
});

test("an account change after dispatch marks publication uncertain", async () => {
  const { publisher, calls } = setup((url, _init, state) => {
    if (new URL(url).pathname === "/api/v1/instagram-publish") { state.owner = "other-user"; return response({ request_id: "request-one" }); }
    return response([account()]);
  });
  await assert.rejects(publisher.publish(input()), error => error.outcomeUnknown === true);
  assert.equal(calls.length, 2);
});

test("refresh reconciles an already-submitted revoked draft by GET and records only a real Instagram media ID", async () => {
  const { publisher, calls } = setup(() => response({ id: "request-one", status: "completed", output: { platform: "instagram", media_id: "18000000000000001" } }));
  assert.deepEqual(await publisher.refreshPublication(input({ draft: draft({ status: "draft", approvedRevision: null, publicationRequestId: "request-one" }) })),
    { id: "18000000000000001", url: null });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].url, "https://api.muapi.ai/api/v1/predictions/request-one/result");
});

test("known jobs remain pending during polling outages and incomplete results never claim publication", async () => {
  for (const result of [() => { throw new Error("offline"); }, () => response({}, 503), () => response({ id: "request-one", status: "processing" })]) {
    const { publisher, calls } = setup(result);
    assert.deepEqual(await publisher.refreshPublication(input({ draft: draft({ publicationRequestId: "request-one" }) })), { pending: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.method, "GET");
  }
  for (const payload of [{ id: "other-request", status: "completed", output: { platform: "instagram", media_id: "123" } },
    { id: "request-one", status: "completed", output: { platform: "youtube", media_id: "123" } },
    { id: "request-one", status: "completed", output: { platform: "instagram" } }]) {
    const { publisher } = setup(() => response(payload));
    await assert.rejects(publisher.refreshPublication(input({ draft: draft({ publicationRequestId: "request-one" }) })),
      error => error.outcomeUnknown === true && error.terminal !== true);
  }
  const terminal = setup(() => response({ id: "request-one", status: "failed", error: key })).publisher;
  await assert.rejects(terminal.refreshPublication(input({ draft: draft({ publicationRequestId: "request-one" }) })),
    error => error.terminal === true && !error.message.includes(key));
});

test("unavailable X inventory does not hide Instagram, and the combined publisher routes only its selected platform", async () => {
  const { publisher: instagram } = setup();
  const x = { async listConnections() { throw new Error("X unavailable"); }, async assertDraft() { throw new Error("wrong publisher"); }, async publish() { throw new Error("wrong publisher"); } };
  const combined = createCombinedStudioPublisher(x, instagram);
  assert.equal((await combined.listConnections())[0].platform, "instagram");
  await combined.assertDraft(draft({ status: "draft", approvedRevision: null }), [asset()]);
  await assert.rejects(combined.assertDraft(draft({ connectionId: "unrelated:57" }), [asset()]), /available social account/);
  const noX = { ...x, async listConnections() { return []; } };
  const invalidInstagram = setup(() => response({}, 401)).publisher;
  await assert.rejects(createCombinedStudioPublisher(noX, invalidInstagram).listConnections(), /HTTP 401/);
  const missingKey = setup();
  missingKey.state.key = null;
  assert.deepEqual(await createCombinedStudioPublisher(noX, missingKey.publisher).listConnections(), []);
  assert.equal(missingKey.calls.length, 0);
});
