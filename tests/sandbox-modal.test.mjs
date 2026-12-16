import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm" });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}

const { modal } = await load("source/electron-main/nullwright/sandboxes/modal.ts");

test("modal create explains that the SDK is missing", async () => {
  await assert.rejects(modal.create({ tokenId: "ak-1", secret: "as-1" }, { internet: false, minutes: 5 }, new AbortController().signal),
    /Modal sandboxes need Modal's SDK, which Nullwright does not include yet\./);
  await modal.destroy({ tokenId: "ak-1", secret: "as-1" }, "x");
});
