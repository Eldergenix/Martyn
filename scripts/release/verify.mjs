import assert from "node:assert/strict";
import { _electron as electron } from "playwright-core";

// Exercise the signed/packaged app and its actual preload, without credentials or live model calls.
export async function verify(executablePath, version) {
  const client = await electron.launch({ executablePath, chromiumSandbox: true, timeout: 60000 });
  try {
    const page = await client.firstWindow();
    page.setDefaultTimeout(20000);
    const meta = await client.evaluate(({ app }) => [app.isPackaged, app.getVersion(), process.platform, process.arch]);
    assert.deepEqual(meta, [true, version, process.platform, process.arch]);
    await page.locator('[data-slot="chat-input"]').waitFor();
    assert.equal((await page.locator("aside .identity").first().innerText()).trim(), "Martyn");
    const bridge = await page.evaluate(() => Object.keys(window.nullwright));
    for (const key of ["checkUpdate", "downloadUpdate", "onUpdateProgress", "chat", "connections", "importVault", "exportMarkdown", "sandboxKeys", "sandboxSample",
      "approvalGrants", "revokeApproval", "chatFolder", "branchFiles", "pullRequest", "pullChanges"]) assert(bridge.includes(key), key);
    // Every download includes the full workspace: ARTEX pentests, OBLITERATUS and resumable agent tool runs.
    for (const key of ["artexStatus", "artexSetup", "artexCreateTask", "artexFindings", "artexRetest", "obliterations", "obliterate",
      "toolProgress"]) assert(bridge.includes(key), key);
    await page.locator("aside").getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings", exact: true });
    await settings.locator(".settingsPage h1").first().waitFor();
    await page.getByRole("button", { name: "Sandboxes", exact: true }).click();
    await page.getByRole("button", { name: "Add key for E2B" }).click();
    await page.locator('.settings input[name="secret"][type="password"]').waitFor();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "Permissions", exact: true }).click();
    await page.locator(".settings .grantRow, .settings .group .row").first().waitFor();
    await settings.getByRole("button", { name: "Close", exact: true }).click();
    await settings.waitFor({ state: "hidden" });
    await page.locator('[data-slot="chat-input"]').waitFor();
    console.log("Verified Martyn", meta, "composer, workspace bridge and Settings round trip");
  } finally {
    await client.close();
  }
}
