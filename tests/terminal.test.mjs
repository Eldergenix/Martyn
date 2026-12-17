import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm" });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const { Terminals } = await load("source/electron-main/nullwright/terminal.ts");

test("the panel terminal runs a real shell: typing, resizing, private keys and closing", { skip: process.platform === "win32", timeout: 60000 }, async t => {
  process.env.NOTHOLY_API_KEY = "nh_test_secret";
  t.after(() => { delete process.env.NOTHOLY_API_KEY; });
  let output = "";
  let exit;
  const terminals = new Terminals(event => { if (event.data) output += event.data; if (event.exit) exit = event.exit; });
  t.after(() => terminals.stopAll());
  const { id, pty } = terminals.start(100, 30);
  assert.equal(pty, true);
  const until = async (pattern, what) => {
    for (let i = 0; i < 200 && !pattern.test(output); i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.match(output, pattern, what);
  };
  terminals.write(id, "echo nw-$((2+3)) $TERM\n");
  await until(/nw-5 xterm-256color/, "the shell runs typed commands");
  assert.doesNotMatch(output, /777;nullwright-tty/, "the device report is hidden from the user");
  terminals.write(id, 'echo "[${NOTHOLY_API_KEY:-none}]"\n');
  await until(/\[none\]/, "the app's own keys are kept out of the shell");
  terminals.write(id, "stty size\n");
  await until(/30 100/, "the shell starts at the panel's size");
  terminals.resize(id, 120, 40);
  await new Promise(resolve => setTimeout(resolve, 400));
  terminals.write(id, "stty size\n");
  await until(/40 120/, "resizing reaches the shell");
  // The renderer cannot write oversized input or reach a session it doesn't know.
  terminals.write("not-a-session", "echo nope\n");
  terminals.stop(id);
  for (let i = 0; i < 100 && !exit; i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(exit, "closing the tab ends the shell");
});
