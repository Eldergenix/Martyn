// Runs the tests that cover Nullwright: every test file that loads code from the
// Nullwright main process, preload, shared bridge or workspace UI. CI runs this set
// because the rest of the suite needs Praxa SDKs that live outside this repository.
import { spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const marker = /electron-main\/nullwright|electron-preload\/nullwright|shared\/nullwright|frontend\/src\/bounty/;
const files = [];
for (const name of (await readdir(join(root, "tests"))).sort()) {
  if (!name.endsWith(".test.mjs")) continue;
  if (marker.test(await readFile(join(root, "tests", name), "utf8"))) files.push(join("tests", name));
}
if (!files.length) throw new Error("No Nullwright tests found.");
console.log("Running " + files.length + " Nullwright test files.");
spawn(process.execPath, ["--test", ...files], { cwd: root, stdio: "inherit" })
  .once("exit", code => { process.exitCode = code ?? 1; });
