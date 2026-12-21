import assert from "node:assert/strict";
import test from "node:test";

import { capture } from "../scripts/lib/process.mjs";

const MiB = 1024 * 1024;

// A Node child that writes 2 MiB of "a" to `fd` with blocking writes, starts a grandchild
// that inherits only that pipe, and exits at once. The grandchild waits 100 ms, well after
// the child has exited, then writes 2 MiB of "b" to the pipe. Only a capture that waits
// for the pipe to close, not for the child to exit, sees all of it.
function childScript({ fd, exitCode }) {
  const writeAll = `(text) => {
    const data = Buffer.from(text);
    for (let offset = 0; offset < data.length;) offset += require("node:fs").writeSync(${fd}, data, offset);
  }`;
  const grandchild = `setTimeout(() => (${writeAll})("b".repeat(${2 * MiB})), 100);`;
  const stdio = ["ignore", "ignore", "ignore"];
  stdio[fd] = "inherit";
  return `
    (${writeAll})("a".repeat(${2 * MiB}));
    require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(grandchild)}], { stdio: ${JSON.stringify(stdio)} });
    process.exit(${exitCode});
  `;
}

test("capture returns stdout that is still being written after the child exits", { timeout: 30_000 }, async () => {
  const stdout = await capture(process.execPath, ["-e", childScript({ fd: 1, exitCode: 0 })]);

  // Compare lengths first so a short read fails with two numbers, not megabytes of text.
  assert.equal(stdout.length, 4 * MiB);
  assert.equal(stdout, "a".repeat(2 * MiB) + "b".repeat(2 * MiB));
});

test("capture's error includes stderr that is still being written after the child exits", { timeout: 30_000 }, async () => {
  const stderr = "a".repeat(2 * MiB) + "b".repeat(2 * MiB);

  await assert.rejects(capture(process.execPath, ["-e", childScript({ fd: 2, exitCode: 3 })]), (error) => {
    assert.ok(
      error.message.endsWith(stderr),
      `the error has ${error.message.length} characters; it should end with all ${stderr.length} characters of stderr`,
    );
    return true;
  });
});
