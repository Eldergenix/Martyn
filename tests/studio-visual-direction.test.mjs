import assert from "node:assert/strict";
import test from "node:test";
import { composeVisualDirection, readVisualDirection, selectionForFamily } from "../frontend/src/production/codex-workspace/studio-visual-direction.ts";

test("visual direction replaces only its own suffix, preserves prose, and reports budget without cutting text", () => {
  const original = "A cobalt bottle on a stone plinth.\nKeep the label legible.  \n";
  const first = composeVisualDirection(original, { framing: "close", movement: "dolly", lighting: "window" }, 2000);
  assert.equal(first.withinLimit, true);
  assert.equal(readVisualDirection(first.prompt).basePrompt, original);
  assert.deepEqual(readVisualDirection(first.prompt).selection, { framing: "close", movement: "dolly", lighting: "window" });

  const second = composeVisualDirection(first.prompt, { framing: "wide", lighting: "soft" }, 2000);
  assert.equal((second.prompt.match(/Visual direction:/g) ?? []).length, 1);
  assert.equal(second.prompt.includes("dolly-in"), false);
  assert.equal(readVisualDirection(second.prompt).basePrompt, original);
  assert.equal(composeVisualDirection(second.prompt, {}, 2000).prompt, original);

  const edited = `${first.prompt}\nAlso preserve the bottle’s silhouette.`;
  assert.equal(readVisualDirection(edited).basePrompt, edited);
  const custom = "Visual direction:\nUse a strange, impossible angle.";
  assert.equal(readVisualDirection(custom).basePrompt, custom);
  assert.equal(composeVisualDirection(custom, { look: "mono" }, 2000).prompt.startsWith(`${custom}\n\n`), true);

  const overBudget = composeVisualDirection(original, { framing: "close", movement: "dolly", lighting: "window" }, first.length - 1);
  assert.equal(overBudget.withinLimit, false);
  assert.equal(overBudget.remaining, -1);
  assert.equal(overBudget.prompt, first.prompt);
  assert.equal(composeVisualDirection(original, { framing: "close", movement: "dolly", lighting: "window" }, first.length).withinLimit, true);
  assert.deepEqual(selectionForFamily({ framing: "close", movement: "dolly", focus: "rack" }, "image"), { framing: "close" });
});
