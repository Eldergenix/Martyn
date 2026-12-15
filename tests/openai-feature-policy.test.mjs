import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const built = await build({ entryPoints: [path.join(repoRoot, "source/shared/openai-feature-policy.ts")], bundle: true, write: false, platform: "node", format: "esm", target: "es2022" });
const { assertManagedOpenAIToolCapabilities, MANAGED_OPENAI_TOOL_CAPABILITIES } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`);

test("managed Luna capability policy rejects async and programmatic activation at every declaration entry", () => {
  for (const request of [
    { asyncTasks: {} },
    { tools: [{ name: "lookup", async: true }] },
    { nativeTools: [{ type: "namespace", tools: [{ type: "function", async: true }] }] },
  ]) assert.throws(() => assertManagedOpenAIToolCapabilities(request), /Native async.*gpt-6-luna.*not been confirmed/);
  for (const request of [
    { nativeTools: [{ type: "programmatic_tool_calling" }] },
    { tools: [{ allowedCallers: ["direct", "programmatic"] }] },
    { nativeTools: [{ type: "mcp", allowed_callers: ["programmatic"] }] },
  ]) assert.throws(() => assertManagedOpenAIToolCapabilities(request), /Programmatic.*gpt-6-luna.*not been confirmed/);
});

test("managed capabilities are immutable and ordinary supported tool declarations remain usable", () => {
  assert.equal(MANAGED_OPENAI_TOOL_CAPABILITIES.model, "gpt-6-luna");
  assert.throws(() => { MANAGED_OPENAI_TOOL_CAPABILITIES.nativeAsync.enabled = true; }, TypeError);
  assert.throws(() => { MANAGED_OPENAI_TOOL_CAPABILITIES.programmaticCalling = { enabled: true }; }, TypeError);
  assert.doesNotThrow(() => assertManagedOpenAIToolCapabilities({ tools: [{ name: "lookup", allowedCallers: ["direct"], parameters: { async: true } }], nativeTools: [{ type: "web_search" }, { type: "file_search" }, { type: "tool_search" }, { type: "mcp" }] }));
});
