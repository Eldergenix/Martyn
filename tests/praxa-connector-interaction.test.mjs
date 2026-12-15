import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { transform } from "esbuild";

const source = await readFile(new URL("../source/electron-main/mcp/praxa-connector-interaction.ts", import.meta.url), "utf8");
const { code } = await transform(source, { format: "esm", loader: "ts", target: "es2022" });
const { startPraxaConnectorCallback, confirmPraxaConnectorAction } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

test("connector callback only accepts its private path and remains a verification wakeup", async () => {
  const callback = await startPraxaConnectorCallback(5000);
  try {
    assert.equal((await fetch(new URL("/composio/callback/wrong", callback.redirectUri))).status, 404);
    const response = await fetch(callback.redirectUri, { headers: { cookie: `unrelated=${"x".repeat(24 * 1024)}` } });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /being verified/);
    await callback.completed;
  } finally { callback.close(); }
});

test("connector callback cancellation and provider errors do not complete authorization", async () => {
  const cancelled = await startPraxaConnectorCallback(5000);
  cancelled.close();
  await assert.rejects(cancelled.completed, /cancelled/);
  const failed = await startPraxaConnectorCallback(5000);
  try {
    assert.equal((await fetch(`${failed.redirectUri}?error=access_denied`)).status, 400);
    await assert.rejects(failed.completed, /declined/);
  } finally { failed.close(); }
});

test("write approval is explicit, defaults to cancel and displays the exact action", async () => {
  const action = { summary: "Send this email", toolName: "GMAIL_SEND_EMAIL", scope: "Personal Gmail", executionEnvelope: "signed-envelope", args: { to: "recipient@example.test", subject: "Example", body: "The exact message", token: "secret" } };
  let options;
  const dialog = { showMessageBox: async value => { options = value; return { response: 0 }; } };
  assert.equal(await confirmPraxaConnectorAction(action, dialog), false);
  assert.equal(options.defaultId, 0);
  assert.match(options.detail, /recipient@example.test/);
  assert.match(options.detail, /The exact message/);
  assert.doesNotMatch(options.detail, /signed-envelope|secret/);
  assert.equal(await confirmPraxaConnectorAction(action, { showMessageBox: async () => ({ response: 1 }) }), true);
  assert.equal(await confirmPraxaConnectorAction({ ...action, executionEnvelope: undefined }, dialog), false);
});
