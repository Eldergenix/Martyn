import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = path.join(repoRoot, "source/packages/agent/tools/mcp/mcp.ts");
const jsoncParserEntry = createRequire(import.meta.url).resolve("jsonc-parser");
const tick = () => new Promise(resolve => setImmediate(resolve));

async function loadPreflight() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-mcp-shadow-contract-"));
  const output = path.join(directory, "preflight.mjs");
  try {
    const source = await readFile(sourcePath, "utf8");
    await build({
      stdin: {
        contents: `
          export { runSmartModeMcpPreflight } from "./mcp.ts";
          export { createContext } from "../../../context/core.js";
          export { loggerKey } from "../../../context/logger.js";
          export { smartModeClassifierExecutorResource } from "../../../agent-exec/smart-mode-classifier.js";
          export { smartModeClassifierModeKey, smartModeClassifierWorkspacePathsKey } from "../../utils/smart-mode-classifier-measurement.js";
          export { conversationIdKey } from "../../utils/request-id.js";
          export { SmartModeClassifierDecision, SmartModeClassifierResult, SmartModeClassifierConversationMessage } from "../../../proto/generated/agent/v1/smart_mode_classifier_exec_pb.js";
          export { ToolCallRejectedError } from "../common.js";
          export { computeSmartModeMcpApprovalTargetFingerprint } from "./smart-mode-approval.js";
        `,
        resolveDir: path.dirname(sourcePath),
        loader: "ts",
      },
      plugins: [{
        name: "expose-actual-mcp-preflight",
        setup(builder) {
          // Node must load the real UMD entry with its own relative require owner.
          builder.onResolve({ filter: /^jsonc-parser$/ }, () => ({ path: jsoncParserEntry, external: true }));
          builder.onLoad({ filter: /[/\\]mcp\.ts$/ }, args => args.path === sourcePath
            // Expose the actual private owner only inside this test bundle.
            ? { contents: `${source}\nexport { runSmartModeMcpPreflight };`, loader: "ts", resolveDir: path.dirname(sourcePath) }
            : undefined);
        },
      }],
      outfile: output,
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node22",
      logLevel: "silent",
      banner: { js: 'import { createRequire as createContractRequire } from "node:module"; const require = createContractRequire(import.meta.url);' },
    });
    return { module: await import(pathToFileURL(output).href), dispose: () => rm(directory, { recursive: true, force: true }) };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

function createFixture(module, execute, requestApproval = async () => ({ approved: true })) {
  const calls = [], approvals = [], measurements = [], resources = [];
  const [baseContext, cancel] = module.createContext().withCancel();
  const ctx = baseContext
    .with(module.conversationIdKey, "conversation-exact")
    .with(module.loggerKey, { log: (_ctx, entry) => measurements.push(entry) });
  const stateHandler = {};
  const conversationContext = [new module.SmartModeClassifierConversationMessage({ role: "user", content: "Read the requested record only." })];
  const options = {
    resourceAccessor: {
      get(resource) {
        resources.push(resource);
        assert.equal(resource, module.smartModeClassifierExecutorResource, "shadow must never request an approval store or MCP execution resource");
        return {
          execute: async (attemptContext, args) => {
            calls.push({ mode: attemptContext.get(module.smartModeClassifierModeKey), workspacePaths: attemptContext.get(module.smartModeClassifierWorkspacePathsKey), args });
            return execute(attemptContext, args);
          },
        };
      },
    },
    extractSmartModeClassifierConversationContext: async (extractionContext, state) => {
      assert.equal(extractionContext, ctx);
      assert.equal(state, stateHandler);
      return conversationContext;
    },
    mcpFileSystemOptions: { workspaceProjectDir: "/fixture-only/workspace" },
    mcpMetaToolOptions: { enabled: true },
    userAutoRunInstructions: { allowInstructions: ["User allow."], blockInstructions: ["User block."] },
    // Explicit project rules avoid reading any real workspace permissions file.
    projectAutoRunInstructions: { allowInstructions: ["Project allow."], blockInstructions: ["Project block."] },
    smartModeClassifierMaxAttempts: 1,
    smartModeApprovalProvider: {
      requestApproval: async request => {
        approvals.push(request);
        return requestApproval(request);
      },
    },
  };
  const args = {
    enabled: false, shadowEnabled: true, toolCallId: "call-exact", stateHandler,
    serverIdentifier: "User-Server/exact", serverName: "Original server", toolName: "read_record",
    mcpArguments: { recordId: "record-exact", nested: { limit: 0, enabled: false, values: ["exact", null] } },
    description: "Read one record.", requestSmartModeApproval: true, smartModeBlockReason: "Parent requested review.",
  };
  return { ctx, cancel, options, args, calls, approvals, measurements, resources, conversationContext };
}

function success(module, decision) {
  return new module.SmartModeClassifierResult({ result: { case: "success", value: { decision, blockReason: "Review this exact action." } } });
}

test("MCP shadow preflight observes without changing approval authority", async t => {
  const loaded = await loadPreflight();
  const module = loaded.module;
  try {
    await t.test("shadow does not wait, preserves classifier context and leaves forced enforcement intact", async () => {
      let release;
      const pending = new Promise(resolve => { release = resolve; });
      const fixture = createFixture(module, () => pending);
      let consumed = 0, settled = false, receipt, failure;
      fixture.options.devSmartModeClassifierBlockState = { consume: () => { consumed++; return true; } };
      try {
        assert.equal(await module.runSmartModeMcpPreflight(fixture.ctx, fixture.options, { ...fixture.args, shadowEnabled: false }), undefined);
        assert.equal(fixture.calls.length, 0);
        assert.equal(fixture.resources.length, 0);
        const preflight = module.runSmartModeMcpPreflight(fixture.ctx, fixture.options, fixture.args);
        void preflight.then(value => { settled = true; receipt = value; }, error => { settled = true; failure = error; });
        await tick();
        assert.equal(settled, true, "a pending shadow classifier must not hold tool preflight");
        assert.equal(receipt, undefined);
        assert.equal(failure, undefined);
        assert.equal(consumed, 0, "shadow observation must not consume the next forced enforced block");
        assert.equal(fixture.calls.length, 1);
        const call = fixture.calls[0];
        assert.equal(call.mode, "shadow");
        assert.deepEqual(call.workspacePaths, ["/fixture-only/workspace"]);
        assert.equal(call.args.toolCallId, fixture.args.toolCallId);
        assert.equal(call.args.parentConversationId, "conversation-exact");
        assert.deepEqual(call.args.conversationContext.map(message => message.toJson()), fixture.conversationContext.map(message => message.toJson()));
        assert.equal(call.args.target.action, "mcp");
        assert.deepEqual(call.args.target.arguments.toJson(), {
          server: { identifier: fixture.args.serverIdentifier, name: fixture.args.serverName },
          tool_name: fixture.args.toolName, mcp_mode: "meta_tool", arguments: fixture.args.mcpArguments,
          tool_definition: { description: fixture.args.description },
          project_permissions: { auto_run: { allow_instructions: ["Project allow.", "User allow."], block_instructions: ["Project block.", "User block."] }, truncated: false },
        });
        release(success(module, module.SmartModeClassifierDecision.BLOCK));
        await tick();
        assert.equal(fixture.approvals.length, 0);
        assert.deepEqual(fixture.resources, [module.smartModeClassifierExecutorResource]);
        assert.equal(fixture.measurements.find(entry => entry.message === "smart_mode.classifier_call").metadata.outcome, "block");
        await assert.rejects(module.runSmartModeMcpPreflight(fixture.ctx, fixture.options, { ...fixture.args, enabled: true }), error => error instanceof module.ToolCallRejectedError && error.message === "Blocked by Auto-review");
        assert.equal(consumed, 1);
        assert.equal(fixture.calls.length, 1);
      } finally {
        release(success(module, module.SmartModeClassifierDecision.BLOCK));
        await tick();
        fixture.cancel();
      }
    });

    await t.test("shadow allow, unknown, error and exception never become an approval decision", async () => {
      const outcomes = [
        { outcome: "allow", execute: () => success(module, module.SmartModeClassifierDecision.ALLOW) },
        { outcome: "missing", execute: () => success(module, module.SmartModeClassifierDecision.UNSPECIFIED) },
        { outcome: "error", execute: () => new module.SmartModeClassifierResult({ result: { case: "error", value: { error: "Controlled classifier failure." } } }) },
        { outcome: "exception", execute: () => { throw new Error("Controlled executor exception."); } },
      ];
      for (const { outcome, execute } of outcomes) {
        const fixture = createFixture(module, execute);
        try {
          assert.equal(await module.runSmartModeMcpPreflight(fixture.ctx, fixture.options, fixture.args), undefined);
          await tick();
          assert.equal(fixture.calls.length, 1);
          assert.equal(fixture.calls[0].mode, "shadow");
          assert.equal(fixture.approvals.length, 0);
          assert.deepEqual(fixture.resources, [module.smartModeClassifierExecutorResource]);
          const measurement = fixture.measurements.find(entry => entry.message === "smart_mode.classifier_call");
          assert.equal(measurement.metadata.mode, "shadow");
          assert.equal(measurement.metadata.outcome, outcome);
        } finally { fixture.cancel(); }
      }
      const fixture = createFixture(module, () => { assert.fail("failed shadow preparation cannot dispatch classification"); });
      fixture.options.extractSmartModeClassifierConversationContext = async () => { throw new Error("Controlled context failure."); };
      try {
        assert.equal(await module.runSmartModeMcpPreflight(fixture.ctx, fixture.options, fixture.args), undefined);
        await tick();
        assert.equal(fixture.calls.length, 0);
        assert.equal(fixture.approvals.length, 0);
        assert.deepEqual(fixture.resources, [module.smartModeClassifierExecutorResource]);
      } finally { fixture.cancel(); }
    });

    await t.test("enforced review still waits for exact manual approval and fails closed", async () => {
      let release;
      const pending = new Promise(resolve => { release = resolve; });
      const fixture = createFixture(module, () => success(module, module.SmartModeClassifierDecision.BLOCK), () => pending);
      let settled = false;
      try {
        const preflight = module.runSmartModeMcpPreflight(fixture.ctx, fixture.options, { ...fixture.args, enabled: true });
        void preflight.then(() => { settled = true; }, () => { settled = true; });
        await tick();
        assert.equal(settled, false, "enforced review must wait for the human decision");
        assert.equal(fixture.calls.length, 1);
        assert.equal(fixture.calls[0].mode, "enforce");
        assert.equal(fixture.approvals.length, 1);
        const request = fixture.approvals[0];
        assert.equal(request.kind, "mcp");
        assert.equal(request.toolCallId, fixture.args.toolCallId);
        assert.equal(request.conversationId, "conversation-exact");
        assert.equal(request.signal, fixture.ctx.signal);
        assert.deepEqual(request.target, {
          serverIdentifier: fixture.args.serverIdentifier, serverName: fixture.args.serverName, toolName: fixture.args.toolName,
          mcpMode: "meta_tool", mcpArguments: fixture.args.mcpArguments, blockReason: "Review this exact action.", description: fixture.args.description,
        });
        assert.equal(request.fingerprint, module.computeSmartModeMcpApprovalTargetFingerprint(request.target));
        release({ approved: true });
        assert.equal(await preflight, undefined);
        fixture.options.smartModeApprovalProvider.requestApproval = async () => ({ approved: false, reason: "Human denied this action." });
        await assert.rejects(module.runSmartModeMcpPreflight(fixture.ctx, fixture.options, { ...fixture.args, enabled: true }), error => error instanceof module.ToolCallRejectedError && error.message === "Human denied this action.");
        fixture.options.resourceAccessor.get = resource => {
          assert.equal(resource, module.smartModeClassifierExecutorResource);
          return { execute: async () => success(module, module.SmartModeClassifierDecision.UNSPECIFIED) };
        };
        fixture.options.smartModeApprovalProvider.requestApproval = async () => { assert.fail("an unknown enforced classification cannot grant access or request approval"); };
        await assert.rejects(module.runSmartModeMcpPreflight(fixture.ctx, fixture.options, { ...fixture.args, enabled: true }), error => error instanceof module.ToolCallRejectedError && error.message.includes("Please review manually."));
      } finally {
        release({ approved: false });
        await tick();
        fixture.cancel();
      }
    });
  } finally { await loaded.dispose(); }
});
