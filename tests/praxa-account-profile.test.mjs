import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-account-profile-"));
const output = path.join(temporary, "module.mjs");
await build({ entryPoints: [path.join(root, "source/electron-main/account/praxa-account.ts")], outfile: output,
  bundle: true, format: "esm", platform: "node", target: "node22", logLevel: "silent" });
const { createPraxaAccountService } = await import(pathToFileURL(output).href);
test.after(() => rm(temporary, { recursive: true, force: true }));

const userId = "00000000-0000-4000-8000-000000000001";
const timestamp = "2026-10-07T00:00:00.000Z";
const profile = { userId, productId: "praxa-ios", revision: 4, displayName: "Ada", username: "ada_example", bio: "Builds things", updatedAt: timestamp };
const activity = { coverage: "recorded_provider_receipts", periodStart: timestamp, periodEnd: "2026-10-08T00:00:00.000Z", timezone: "UTC", lifetimeTokens: 17,
  peakTokens: 17, currentStreak: 1, longestStreak: 1, dailyTokens: [{ date: "2026-10-07", tokens: 17 }], totalChats: 1, settledCalls: 1, pendingCalls: 0,
  insights: { topPlugins: [] } };
function harness({ assertCurrent = async () => {}, override = {}, openExternal = async () => {} } = {}) {
  const client = { profile: { get: async () => profile, update: async input => ({ ...profile, ...input, revision: 5 }),
      activity: { get: async () => activity }, sharing: { get: async () => ({ revision: 0, visibility: "private", updatedAt: timestamp }), update: async input => input } },
    billing: { get: async () => ({ plan: "pro", status: "active", provider: "app_store", manageUrl: "https://apps.apple.com/account/subscriptions" }) },
    usage: { get: async () => ({ periodStart: timestamp, periodEnd: "2026-10-08T00:00:00.000Z", modelTokens: 17 }) },
    referrals: { get: async () => ({ available: true, inviteUrl: "https://agent.example.test/v1/referral/opaque", invitees: 2 }),
      list: async () => ({ invitations: [], remainingSendCapacity: 3, emailAvailable: true }), invite: async () => {}, resend: async () => {} },
    artifacts: { get: async () => {}, download: async () => {}, upload: async () => {} }, ...override };
  const service = createPraxaAccountService({ resolveContext: async () => ({ userId, email: "ada@example.test", client, assertCurrent }),
    openExternal, fetchReferrals: context => context.client.referrals.get() });
  return { service, client };
}

test("account overview preserves real data when another canonical resource is unavailable", async () => {
  const { service } = harness({ override: { billing: { get: async () => { throw new Error("Subscription records unavailable"); } } } });
  const result = await service.getOverview();
  assert.equal(result.profile.displayName, "Ada");
  assert.equal(result.profile.email, "ada@example.test");
  assert.equal(result.usage.modelTokens, 17);
  assert.equal(result.usage.usedCredits, undefined, "missing counters must not become fake zero usage");
  assert.equal(result.activity.lifetimeTokens, 17);
  assert.equal(result.billing, null);
  assert.equal(result.errors.billing, "Subscription records unavailable");
  assert.equal(result.capabilities.manageSubscription, false);
  assert.equal(result.referral.invitees, 2);
});

test("account changes during retrieval discard the whole overview", async () => {
  let changed = false;
  const { service } = harness({ assertCurrent: async () => { if (changed) throw new Error("Account changed"); },
    override: { usage: { get: async () => { changed = true; return {}; } } } });
  await assert.rejects(service.getOverview(), /Account changed/);
});

test("another user's profile is never projected", async () => {
  const { service } = harness({ override: { profile: { get: async () => ({ ...profile, userId: "someone-else" }),
    activity: { get: async () => activity }, sharing: { get: async () => ({}) } } } });
  await assert.rejects(service.getOverview(), /belongs to another user/);
});

test("photo save detects stale revisions before creating a canonical upload", async () => {
  const { service, client } = harness();
  let uploaded = false;
  client.artifacts.upload = async () => { uploaded = true; return {}; };
  const dataUrl = `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`;
  await assert.rejects(service.updateProfile({ revision: 3, avatarDataUrl: dataUrl }), /profile changed/);
  assert.equal(uploaded, false);
});

test("photo save uploads an account-owned artifact and persists its ID with profile revision", async () => {
  const { service, client } = harness();
  let upload, update;
  client.artifacts.upload = async input => { upload = input; return { id: "avatar-artifact", state: "available" }; };
  client.profile.update = async input => { update = input; return { ...profile, ...input, revision: 5 }; };
  const dataUrl = `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`;
  const result = await service.updateProfile({ revision: 4, displayName: "Ada Lovelace", avatarDataUrl: dataUrl });
  assert.equal(upload.purpose, "profile_avatar");
  assert.match(upload.idempotencyKey, /^profile-photo\.[a-f0-9]{64}$/);
  assert.equal(update.revision, 4);
  assert.equal(update.avatarArtifactId, "avatar-artifact");
  assert.equal(result.avatarUrl, dataUrl);
  assert.equal(result.revision, 5);
});

test("subscription management opens only the canonical provider's authenticated result", async () => {
  let opened;
  const { service, client } = harness({ openExternal: async url => { opened = url; } });
  await service.manageSubscription();
  assert.equal(opened, "https://apps.apple.com/account/subscriptions");
  opened = undefined;
  client.billing.get = async () => ({ plan: "pro", status: "active", provider: "stripe" });
  await assert.rejects(service.manageSubscription(), /authenticated billing portal/);
  assert.equal(opened, undefined);
});

test("email invitations require explicit consent and durable idempotency before dispatch", async () => {
  const { service, client } = harness();
  let sent;
  client.referrals.invite = async input => { sent = input; return { invitations: [], remainingSendCapacity: 2, emailAvailable: true }; };
  await assert.rejects(service.sendReferralInvitations({ emails: ["friend@example.test"], consent: false, idempotencyKey: "invitation-001" }));
  assert.equal(sent, undefined);
  const result = await service.sendReferralInvitations({ emails: ["friend@example.test"], consent: true, idempotencyKey: "invitation-001" });
  assert.equal(sent.idempotencyKey, "invitation-001");
  assert.equal(result.remainingSendCapacity, 2);
});
