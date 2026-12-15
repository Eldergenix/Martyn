import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

test("personalization persists, can be disabled without deleting preferences, and clears on account departure", async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-personalization-"));
  try {
    const output = path.join(temporary, "personalization.mjs");
    await build({ stdin: { contents: `export * from './source/shared/personalization.ts'; export { SandSettingsStore } from './source/shared/node/settings/sand-settings-store.ts'; export { createCoordinatorResyncChain } from './source/electron-main/coordinator/coordinator-resync.ts'; export { createSystemPromptAssembly } from './source/host/runner/system-prompt-assembly.ts'; export { routedPersonaInstructions } from './source/node-agent-coordinator/inference-personas.ts';`, resolveDir: root }, bundle: true, outfile: output, format: "esm", platform: "node", target: "node22" });
    const { SandSettingsStore, personalizationInstructions, normalizePersonalizationSettings, DEFAULT_PERSONALIZATION_SETTINGS, PERSONALIZATION_LIMITS, createCoordinatorResyncChain, createSystemPromptAssembly, routedPersonaInstructions } = await import(pathToFileURL(output).href);
    const store = new SandSettingsStore(path.join(temporary, "settings.json"));
    store.scopeToAccount("account-a");
    store.setPersonalization({ enabled: true, personality: "pragmatic", preferredName: " Casey ", aboutYou: "Robotics", customInstructions: "Use metric units." });
    const reopened = new SandSettingsStore(store.settingsPath);
    assert.equal(reopened.getPersonalization().preferredName, "Casey");
    assert.match(personalizationInstructions(reopened.getPersonalization()), /Use metric units/);
    const dependencies = {
      basePrompt: "Base prompt", isSubagentRunner: false, isSharedRoomRunner: false, isSystemPromptOverridden: false,
      agentProfileProvider: () => ({ name: "Ada", description: "Check calculations.", filePath: "", settingsFilePath: "" }),
      agentStore: () => null, compactionEpoch: () => 0, memoryStore: () => null, memorySnapshots: () => null,
      userMemory: () => null, projectMemory: () => null, isBoxScopedSubagent: () => false,
      requestContext: { resolve: () => ({ timeZone: "UTC" }) }, automationStore: () => null, workflowStore: () => null,
      channelStore: () => null, connectorManifests: [], isSpotlightEnabled: () => false, mcpManagement: () => null,
      mcpCustomInstructionsSection: () => null, mcpDiscoveryStatusSection: () => null, remoteBoxSection: () => "", computerSection: () => null,
      personalization: () => store.getPersonalization(),
    };
    const nativePrompt = createSystemPromptAssembly(dependencies);
    assert.match(nativePrompt.getSystemPrompt(), /Check calculations/);
    assert.match(nativePrompt.getSystemPrompt(), /Use metric units/);
    assert.doesNotMatch(createSystemPromptAssembly({ ...dependencies, isSharedRoomRunner: true }).getSystemPrompt(), /Casey|Use metric units/);

    // An older record receives neutral defaults; new controls persist through the same account-scoped store.
    assert.equal(reopened.getPersonalization().responseDetail, "default");
    assert.equal(reopened.getPersonalization().responseFormat, "auto");
    store.setPersonalization({
      ...store.getPersonalization(), personality: "professional", responseDetail: "detailed", responseFormat: "bullets",
      git: { enabled: true, branchPrefix: "feature/", commitStyle: "conventional", commitInstructions: "Reference the issue number.", pullRequestInstructions: "Explain the change and checks.", draftPullRequests: true },
      memory: { enabled: true, items: [{ id: "role", text: "I design robotics controllers.", enabled: true }, { id: "paused", text: "I use a paused workshop.", enabled: false }] },
    });
    const withAdditions = reopened.getPersonalization();
    assert.equal(withAdditions.personality, "professional");
    assert.deepEqual(withAdditions.memory.items.map(item => item.id), ["role", "paused"]);
    const expandedPrompt = nativePrompt.getSystemPrompt();
    assert.match(expandedPrompt, /Response detail: be detailed/);
    assert.match(expandedPrompt, /prefer clear bullet points/);
    assert.match(expandedPrompt, /I design robotics controllers/);
    assert.doesNotMatch(expandedPrompt, /paused workshop/);
    assert.match(expandedPrompt, /feature\//);
    assert.match(expandedPrompt, /Conventional Commits/);
    assert.match(expandedPrompt, /Reference the issue number/);
    assert.match(expandedPrompt, /Explain the change and checks/);
    assert.match(expandedPrompt, /prefer creating it as a draft/);
    assert.match(expandedPrompt, /never authorize creating branches, commits, pull requests, pushes, merges, or releases/);
    assert.match(expandedPrompt, /specific request in the current conversation takes precedence/);
    const member = { id: "ada", name: "Ada", description: "Check calculations." };
    const groupPrompt = routedPersonaInstructions({ conversation: { id: "room", name: "Project", description: "" }, isGroup: true, members: [member] }, member, 0, withAdditions);
    assert.match(groupPrompt, /Your name is Ada/);
    assert.match(groupPrompt, /I design robotics controllers/);
    assert.match(groupPrompt, /Response detail: be detailed/);
    assert.doesNotMatch(groupPrompt, /Give one concise response/);
    assert.doesNotMatch(createSystemPromptAssembly({ ...dependencies, isSharedRoomRunner: true }).getSystemPrompt(), /robotics controllers|Reference the issue number/);

    store.setPersonalization({ ...withAdditions, memory: { ...withAdditions.memory, enabled: false }, git: { ...withAdditions.git, enabled: false } });
    assert.doesNotMatch(nativePrompt.getSystemPrompt(), /robotics controllers|Conventional Commits/);
    assert.equal(reopened.getPersonalization().memory.items.length, 2, "disabling memory retains editable facts");
    store.setPersonalization({ ...withAdditions, memory: { ...withAdditions.memory, items: [{ ...withAdditions.memory.items[0], text: "I now design sensors." }] } });
    assert.equal(reopened.getPersonalization().memory.items[0].id, "role", "editing preserves the fact id");
    assert.match(nativePrompt.getSystemPrompt(), /I now design sensors/);
    assert.doesNotMatch(nativePrompt.getSystemPrompt(), /robotics controllers/);
    store.setPersonalization({ ...store.getPersonalization(), memory: { enabled: true, items: [] } });
    assert.doesNotMatch(nativePrompt.getSystemPrompt(), /I now design sensors/);
    assert.deepEqual(reopened.getPersonalization().memory.items, [], "deletion persists");

    reopened.setPersonalization({ ...reopened.getPersonalization(), enabled: false });
    assert.equal(personalizationInstructions(store.getPersonalization()), "");
    assert.doesNotMatch(nativePrompt.getSystemPrompt(), /Use metric units/);
    assert.equal(store.getPersonalization().customInstructions, "Use metric units.");
    store.scopeToAccount("account-b");
    assert.deepEqual(store.getPersonalization(), DEFAULT_PERSONALIZATION_SETTINGS);
    store.setPersonalization({ customInstructions: "Private account preference" });
    store.clearAccountScope();
    assert.deepEqual(store.getPersonalization(), DEFAULT_PERSONALIZATION_SETTINGS);
    assert.equal(normalizePersonalizationSettings({ personality: "invented", preferredName: "x".repeat(110) }).personality, "default");
    assert.equal(normalizePersonalizationSettings({ preferredName: "x".repeat(110) }).preferredName.length, 100);
    const malformed = normalizePersonalizationSettings({ responseDetail: "invented", responseFormat: "invented", git: { commitStyle: "invented", branchPrefix: "x".repeat(100) }, memory: { items: [{ id: "same", text: " a\u0000b " }, { id: "same", text: "c" }, { text: " " }, ...Array.from({ length: 40 }, (_, index) => ({ id: `fact-${index}`, text: "x".repeat(600) }))] } });
    assert.equal(malformed.responseDetail, "default");
    assert.equal(malformed.responseFormat, "auto");
    assert.equal(malformed.git.commitStyle, "default");
    assert.equal(malformed.git.branchPrefix.length, PERSONALIZATION_LIMITS.branchPrefix);
    assert.equal(malformed.memory.items.length, PERSONALIZATION_LIMITS.memoryItems);
    assert.equal(new Set(malformed.memory.items.map(item => item.id)).size, malformed.memory.items.length);
    assert.equal(malformed.memory.items[0].text, "ab");
    assert.equal(malformed.memory.items.at(-1).text.length, PERSONALIZATION_LIMITS.memoryText);
    assert.deepEqual(normalizePersonalizationSettings(malformed), malformed, "normalized memory ids stay stable after reloading");
    assert.equal(personalizationInstructions(DEFAULT_PERSONALIZATION_SETTINGS), "", "neutral defaults do not add instructions");

    let account = "account-a", release;
    const calls = [];
    const resync = createCoordinatorResyncChain({
      legs: { setHostSettings: async value => { calls.push(value); if (value.wait) await new Promise(resolve => { release = resolve; }); return value; } },
      getMcpCustomInstructionsAccountScope: () => account,
    });
    const first = resync.pushHostSettings({ wait: true });
    await new Promise(resolve => setImmediate(resolve));
    const stale = resync.pushHostSettings({ personalization: { preferredName: "Account A private name" } });
    account = "account-b";
    release();
    await first;
    assert.equal(await stale, null);
    assert.equal(calls.length, 1, "a queued personalization write must not cross account boundaries");
  } finally { await rm(temporary, { recursive: true, force: true }); }
});
