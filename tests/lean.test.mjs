import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

// Covers source/electron-main/nullwright/lean/* and recording Lean checks on findings. Docker and Lean are faked:
// the fake feed answers with the JSON lines `lean --json` prints.
async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm", external: ["electron"] });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const { testFile, proofFile, parseMessages, readTest, readProof } = await load("source/electron-main/nullwright/lean/check.ts");
const { LeanRunner, leanDockerfile, leanEntry, leanImage } = await load("source/electron-main/nullwright/lean/runner.ts");
const { leanTools } = await load("source/electron-main/nullwright/lean/tools.ts");
const { SecurityCenter } = await load("source/electron-main/nullwright/security/center.ts");

const msg = (severity, line, data) => JSON.stringify({ severity, pos: { line, column: 0 }, endPos: { line, column: 5 }, keepFullRange: false,
  isSilent: false, fileName: "/tmp/Check.lean", caption: "", data });
const counterexample = "\n===================\nFound a counter-example!\nbal := 3\namt := 5\n(4 shrinks)\n-------------------";

test("A property test reads its verdict only from the line Nullwright appended", () => {
  const file = testFile("def withdraw (bal amt : Nat) : Nat := bal - amt", "∀ (bal amt : Nat), withdraw bal amt + amt = bal", 500);
  assert.match(file.source, /^import Plausible\n/);
  assert.match(file.source, /#eval Plausible\.Testable\.check \(∀ \(bal amt : Nat\), withdraw bal amt \+ amt = bal\) \{ numInst := 500, maxSize := 100, randomSeed := some 7 \}\n$/);
  assert.equal(file.source.split("\n")[file.checkLine - 1].startsWith("#eval Plausible.Testable.check"), true);
  assert.equal(file.source.split("\n")[file.firstLine - 1], "def withdraw (bal amt : Nat) : Nat := bal - amt");

  const found = readTest(parseMessages(msg("error", file.checkLine, counterexample)), file.checkLine);
  assert.equal(found.verdict, "counterexample");
  assert.deepEqual(found.counterexample, ["bal := 3", "amt := 5"]);
  assert.equal(readTest(parseMessages(msg("information", file.checkLine, "Unable to find a counter-example")), file.checkLine).verdict, "no_counterexample");
  assert.equal(readTest(parseMessages(msg("warning", file.checkLine, "Gave up after failing to generate values that fulfill the preconditions 10 times.")), file.checkLine).verdict, "gave_up");

  // The model's own code printing the words earlier in the file is not a verdict, and errors in the definitions make the test fail.
  assert.equal(readTest(parseMessages([msg("information", 4, "Found a counter-example!"), msg("information", file.checkLine, "Unable to find a counter-example")].join("\n")), file.checkLine).verdict, "no_counterexample");
  assert.equal(readTest(parseMessages([msg("error", 4, "unknown identifier 'x'"), msg("error", file.checkLine, counterexample)].join("\n")), file.checkLine).verdict, "error");
  assert.equal(readTest(parseMessages(msg("error", file.checkLine, "failed to synthesize Testable")), file.checkLine).verdict, "error");
  assert.equal(readTest(parseMessages("Segmentation fault"), file.checkLine).verdict, "error");
});

test("A proof counts only with Lean's standard axioms", () => {
  const file = proofFile("theorem t : 1 + 1 = 2 := rfl", "t");
  assert.match(file.source, /\n#print axioms t\n$/);
  const read = text => readProof(parseMessages(msg("information", file.checkLine, text)), file.checkLine, "t");
  assert.deepEqual(read("'t' does not depend on any axioms"), { verdict: "proven", axioms: [], messages: parseMessages(msg("information", file.checkLine, "'t' does not depend on any axioms")) });
  assert.equal(read("'t' depends on axioms: [propext, Classical.choice, Quot.sound]").verdict, "proven");
  for (const bad of ["[sorryAx]", "[propext, Lean.ofReduceBool]", "[myAxiom]"]) assert.equal(read("'t' depends on axioms: " + bad).verdict, "not_proven", bad);
  assert.equal(readProof(parseMessages([msg("error", 1, "type mismatch"), msg("information", file.checkLine, "'t' does not depend on any axioms")].join("\n")), file.checkLine, "t").verdict, "error");
  assert.throws(() => proofFile("x", "t\n#eval 1"), /theorem's name/);
});

test("The checker image is pinned and every check runs isolated", () => {
  for (const pin of ["debian:bookworm-slim@sha256:", "7b808df6098591a7f3ce1d473e7a6d55043683fc9fb35242db744ce871f25a43",
    "fa099aaa5180a3fe5ee9765eacab0db88f4c7c510b39fe01d03095643fef0483", "a8bf4891aaf66ddc65658bd750547a9bf92d24e9",
    "480b62979b1c22db75e4fe603cdc41e62d8ca648a8f0a52d1463e6bfcaba515c", "sha256sum -c", "does not match its SHA-256", "USER 10001"]) assert.ok(leanDockerfile.includes(pin), pin);
  assert.match(leanEntry, /timeout -k 5 110 lean --json \/tmp\/Check\.lean/);
  assert.match(leanImage, /^nullwright-lean:4\.37\.0-[0-9a-f]{12}$/);
});

function fakeDocker({ image = true, free = 20e9, code = 1, stdout = "", timedOut = false } = {}) {
  const calls = [], fed = [];
  const host = {
    dockerPaths: ["/usr/local/bin/docker"], freeBytes: () => free,
    async run(command, args) {
      calls.push(args.join(" "));
      if (args[0] === "image") return { code: image ? 0 : 1, output: "" };
      if (args[0] === "build") { image = true; return { code: 0, output: "built" }; }
      if (args[0] === "context") return { code: 0, output: "desktop-linux\n" };
      return { code: 0, output: "" };
    },
  };
  const feed = async (command, args, input) => { fed.push({ args, input }); return { code, stdout, stderr: "", timedOut }; };
  return { host, feed, calls, fed };
}

test("Lean is installed only with room and the user's approval, then runs offline", async t => {
  const dir = await mkdtemp(join(tmpdir(), "nw-lean-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const asks = [];
  const yes = async a => { asks.push(a); return true; };

  const none = new LeanRunner(dir, { ...fakeDocker().host, dockerPaths: ["/nowhere/docker"] }, undefined, () => false);
  assert.equal(none.available(), false, "no Docker, no tools");

  const small = fakeDocker({ image: false, free: 3.8e9 });
  const tight = await new LeanRunner(dir, small.host, small.feed, () => true).run("x", yes, "Agent");
  assert.match(tight.reason, /5 GB of free disk space; this computer has 3\.8 GB/);
  assert.equal(asks.length, 0, "no question when it cannot be built");
  assert.ok(!small.calls.some(c => c.startsWith("build")));

  const declined = fakeDocker({ image: false });
  const no = await new LeanRunner(dir, declined.host, declined.feed, () => true).run("x", async () => false, "Agent");
  assert.match(no.reason, /did not allow installing Lean/);
  assert.ok(!declined.calls.some(c => c.startsWith("build")));

  const fresh = fakeDocker({ image: false, stdout: msg("information", 1, "ok") });
  const runner = new LeanRunner(dir, fresh.host, fresh.feed, () => true);
  const [a, b] = await Promise.all([runner.run("theorem a : True := trivial", yes, "Opus"), runner.run("theorem b : True := trivial", yes, "Opus")]);
  assert.ok(a.ok && b.ok);
  assert.equal(asks.length, 1, "one install question for parallel checks");
  assert.match(asks[0].detail, /about 660 MB, uses about 3 GB/);
  assert.deepEqual(fresh.calls.filter(c => c.startsWith("build")), ["build --builder desktop-linux --tag " + leanImage + " " + dir], "built locally, never on a cloud builder");
  assert.equal(await readFile(join(dir, "Dockerfile"), "utf8"), leanDockerfile);
  const args = fresh.fed[0].args.join(" ");
  for (const flag of ["--network none", "--read-only", "--cap-drop ALL", "--security-opt no-new-privileges", "--user 10001:10001",
    "--pids-limit 256", "--memory 4g", "--pull never", "--rm -i"]) assert.ok(args.includes(flag), flag);
  assert.ok(!/ -v |--volume|--mount|--privileged/.test(args), "nothing from this computer is mounted");
  assert.ok(args.endsWith(leanImage));
  assert.equal(fresh.fed[0].input, "theorem a : True := trivial");

  const slow = fakeDocker({ timedOut: true });
  const late = await new LeanRunner(dir, slow.host, slow.feed, () => true).run("x", yes, "Agent");
  assert.match(late.reason, /longer than 150 seconds/);
  assert.ok(slow.calls.some(c => /^kill nullwright-lean-[0-9a-f]{12}$/.test(c)), "the container is killed");
});

test("lean_test records a counterexample on the finding", async t => {
  const dir = await mkdtemp(join(tmpdir(), "nw-lean-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "data"));
  const finding = { id: "f".repeat(32), targetId: "t1", title: "Withdraw underflow", severity: "high", confidence: "medium", status: "new", owner: "unassigned",
    description: "d", locations: [], observations: [], activity: [], detectedAt: 1, updatedAt: 1, fingerprint: "x" };
  await writeFile(join(dir, "data", "security.json"), JSON.stringify({ version: 1, targets: [{ id: "t1", kind: "folder", target: "/x", label: "x", addedAt: 1 }],
    scans: [], findings: [finding], fixes: [] }));
  const center = new SecurityCenter(join(dir, "data"), { changed() {}, run() {} });
  // The appended check line depends on the definitions; answer on whatever line the file ends.
  const docker = fakeDocker();
  let answer = input => msg("error", input.trimEnd().split("\n").length, counterexample);
  const feed = async (command, args, input) => ({ code: 1, stdout: answer(input), stderr: "", timedOut: false });
  const runner = new LeanRunner(join(dir, "img"), docker.host, feed, () => true);
  const tools = leanTools({ runner, center, confirm: async () => true, agent: "Vector Flash" });
  assert.deepEqual(tools.tools.map(x => x.name), ["lean_test", "lean_check"]);
  assert.match(tools.instruction, /never paste code taken from a target/);

  const reply = await tools.call("lean_test", { definitions: "def withdraw (bal amt : Nat) : Nat := bal - amt",
    property: "∀ (bal amt : Nat), withdraw bal amt + amt = bal", statement: "Withdrawing never creates money", examples: 200, finding_id: "ffffffff" });
  assert.match(reply, /Counterexample found after testing up to 200 inputs:\nbal := 3\namt := 5/);
  assert.match(reply, /Recorded on finding/);
  const saved = (await center.state()).findings[0];
  assert.equal(saved.formalChecks.length, 1);
  assert.deepEqual(saved.formalChecks[0].counterexample, ["bal := 3", "amt := 5"]);
  assert.equal(saved.formalChecks[0].verdict, "counterexample");
  assert.equal(saved.formalChecks[0].by, "Vector Flash");
  assert.match(saved.formalChecks[0].source, /#eval Plausible\.Testable\.check/);
  assert.match(saved.activity.at(-1).text, /Vector Flash checked it in Lean: counterexample found\./);

  // A check that does not compile is reported back and not recorded.
  answer = () => msg("error", 4, "unknown identifier 'withdrw'");
  const broken = await tools.call("lean_test", { definitions: "def x := withdrw", property: "True", statement: "s", finding_id: "ffffffff" });
  assert.match(broken, /could not run the test[\s\S]*line 1: error: unknown identifier 'withdrw'/);
  assert.equal((await center.state()).findings[0].formalChecks.length, 1);
});
