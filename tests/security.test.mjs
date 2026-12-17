import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

// Covers source/electron-main/nullwright/security/* and source/shared/security.ts.
async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm", external: ["electron"] });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const { SecurityCenter, fingerprint, scanPrompt, fixPrompt } = await load("source/electron-main/nullwright/security/center.ts");
const { securityTools } = await load("source/electron-main/nullwright/security/tools.ts");
const { parsePatch, applyFilePatch, safeRelative } = await load("source/electron-main/nullwright/security/patch.ts");
const { secretFindings, headerFindings, redact } = await load("source/electron-main/nullwright/security/checks.ts");
const { sameOriginLinks } = await load("source/electron-main/nullwright/security/workspace.ts");
const { parseSecurityTarget } = await load("source/shared/security.ts");

async function folder(t) {
  const path = await mkdtemp(join(tmpdir(), "nw-security-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}
function center(path) {
  const runs = [];
  const states = [];
  const security = new SecurityCenter(join(path, "data"), { changed: s => states.push(s), run: r => runs.push(r) });
  return { security, runs, states };
}
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (!(await check())) { if (Date.now() > end) throw new Error("Timed out"); await new Promise(r => setTimeout(r, 20)); }
};
// A fake secret assembled at runtime, so this file never contains one.
const awsKey = "AKIA" + "Q".repeat(4) + "ABCDEFGH" + "2345";

test("targets are parsed for every kind", () => {
  assert.equal(parseSecurityTarget("github", "https://github.com/octo/demo.git"), "octo/demo");
  assert.equal(parseSecurityTarget("gitlab", "https://gitlab.com/group/sub/project"), "group/sub/project");
  assert.equal(parseSecurityTarget("url", "example.com/app#x"), "https://example.com/app");
  assert.equal(parseSecurityTarget("folder", "/Users/me/app/"), "/Users/me/app");
  assert.throws(() => parseSecurityTarget("folder", "relative/path"), /absolute/);
  assert.throws(() => parseSecurityTarget("url", "file:///etc/passwd"), /http/);
  assert.throws(() => parseSecurityTarget("gitlab", "group/../x"), /group\/project/);
});

test("patches apply exactly, follow moved code and refuse unsafe paths", () => {
  const original = "a\nb\nc\nd\n";
  const [file] = parsePatch("--- a/src/x.ts\n+++ b/src/x.ts\n@@ -2,2 +2,2 @@\n b\n-c\n+C\n");
  assert.equal(applyFilePatch(original, file), "a\nb\nC\nd\n");
  // The same hunk still applies when lines above it moved.
  assert.equal(applyFilePatch("new\n" + original, file), "new\na\nb\nC\nd\n");
  assert.throws(() => applyFilePatch("a\nb\nX\nd\n", file), /doesn't match/);
  const [added] = parsePatch("--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1,2 @@\n+one\n+two\n");
  assert.equal(applyFilePatch(undefined, added), "one\ntwo\n");
  assert.throws(() => applyFilePatch("x\n", added), /already exists/);
  assert.equal(applyFilePatch("x\r\ny\r\n", parsePatch("--- a/w\n+++ b/w\n@@ -1 +1 @@\n-x\n+z\n")[0]), "z\r\ny\r\n");
  for (const bad of ["../etc/passwd", "/etc/passwd", "a/../../b", ".git/hooks/pre-commit", "C:/x", ".GIT/hooks/pre-commit", ".Git./config",
    "src/.git/hooks/post-checkout", "GIT~1/config", "a/./b", "file.txt:stream", "sub\\..\\..\\x"]) assert.throws(() => safeRelative(bad), /unsafe/);
  assert.throws(() => parsePatch("--- a/../x\n+++ b/../x\n@@ -1 +1 @@\n-a\n+b\n"), /unsafe/);
  assert.throws(() => parsePatch("just text"), /unified diff/);
  assert.equal(safeRelative("src/.github/workflows/ci.yml"), "src/.github/workflows/ci.yml", ".github is an ordinary folder");
  assert.equal(safeRelative("./src/a.ts"), "src/a.ts");
});

test("secret checks find keys, redact them and soften sample files", () => {
  const found = secretFindings("src/config.ts", "const ok = 1;\nconst key = \"" + awsKey + "\";\n");
  assert.equal(found.length, 1);
  assert.equal(found[0].severity, "high");
  assert.deepEqual(found[0].locations, [{ path: "src/config.ts", startLine: 2, endLine: 2 }]);
  assert.ok(!found[0].evidence.includes(awsKey), "the key itself is never stored");
  assert.ok(found[0].evidence.includes(redact(awsKey)));
  assert.equal(secretFindings("docs/setup.md", "key " + awsKey)[0].severity, "low");
  assert.equal(secretFindings("src/a.ts", "AKIA_EXAMPLE_KEY your_key " + awsKey).length, 0, "placeholders are skipped");
});

test("header checks flag missing protections and weak cookies", () => {
  const headers = new Headers({ "content-type": "text/html", server: "nginx/1.18.0" });
  headers.append("set-cookie", "session=abc; Path=/");
  const titles = headerFindings(new URL("https://app.example.com/"), 200, headers, "<html></html>").map(f => f.title);
  for (const title of ["Strict-Transport-Security is missing", "Content-Security-Policy is missing", "The page can be framed by other sites",
    "X-Content-Type-Options is missing", "The server discloses software versions", "Cookie session is missing Secure, HttpOnly, SameSite"])
    assert.ok(titles.includes(title), title);
  const safe = new Headers({ "content-type": "text/html", "strict-transport-security": "max-age=1", "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'self'; frame-ancestors 'none'" });
  assert.deepEqual(headerFindings(new URL("https://app.example.com/"), 200, safe, "<html>"), []);
  assert.deepEqual(sameOriginLinks('<a href="/login">x</a><script src="https://cdn.other/x.js"></script><a href="#top">', new URL("https://a.com/")), ["https://a.com/login"]);
});

test("a folder scan runs built-in checks, reads through tools, reports, dedupes and reopens", async t => {
  const path = await folder(t);
  const repo = join(path, "repo");
  await mkdir(join(repo, "src"), { recursive: true });
  await writeFile(join(repo, "src", "db.ts"), "export function find(id) {\n  return db.query(\"SELECT * FROM users WHERE id = \" + id);\n}\n");
  await writeFile(join(repo, ".env"), "AWS_KEY=" + awsKey + "\n");
  await mkdir(join(repo, "node_modules", "x"), { recursive: true });
  await writeFile(join(repo, "node_modules", "x", "index.js"), "ignored");
  const outside = join(path, "outside.txt");
  await writeFile(outside, "secret outside the target");
  await symlink(outside, join(repo, "link.txt"));
  const { security, runs } = center(path);
  await security.start();
  t.after(() => security.stop());
  const target = await security.addTarget({ kind: "folder", target: repo });
  assert.equal((await security.addTarget({ kind: "folder", target: repo + "/" })).id, target.id, "adding twice keeps one target");

  const scan = await security.startScan({ targetId: target.id, model: "Test model", modelId: "m1", trigger: "on demand", initiatedBy: "You" });
  assert.equal(runs.length, 1);
  assert.match(runs[0].prompt, new RegExp("scan_id: " + scan.id));
  await until(async () => (await security.state()).findings.some(f => f.title.includes("AWS access key")));

  const confirms = [];
  const tools = securityTools({ center: security, confirm: async a => { confirms.push(a); return true; }, agent: "Agent" });
  // Scan and fix steps, and the tools' own instruction, say never to run what the target supplied (the honeypot baits).
  const scanned = (await security.state()).targets[0];
  const finding = { id: "f".repeat(32), title: "SQL injection", severity: "high", description: "d", locations: [] };
  for (const text of [tools.instruction, scanPrompt(scan, scanned), fixPrompt({ id: "x".repeat(32) }, finding, scanned)])
    for (const bait of ["pickle", ".pyc", "core.hooksPath", "pip or npm install", "eval, exec or a shell"]) assert.ok(text.includes(bait), bait);
  assert.match(scanPrompt(scan, scanned), /Don't copy the target's files into a sandbox/);
  const list = await tools.call("security_list_files", { run_id: scan.id });
  assert.match(list, /src\/db\.ts/);
  assert.doesNotMatch(list, /node_modules|link\.txt/, "ignored folders and links are not listed");
  assert.match(await tools.call("security_read_file", { run_id: scan.id, path: "src/db.ts", start_line: 2, end_line: 2 }), /2\t  return db\.query/);
  assert.match(await tools.call("security_read_file", { run_id: scan.id, path: "link.txt" }), /isn't a regular file/);
  assert.match(await tools.call("security_read_file", { run_id: scan.id, path: "../outside.txt" }), /unsafe/);
  assert.match(await tools.call("security_search", { run_id: scan.id, pattern: "SELECT \\*" }), /src\/db\.ts:2:/);

  const report = { scan_id: scan.id, title: "SQL injection in find()", severity: "high", confidence: "high",
    description: "id is concatenated into SQL.", locations: [{ path: "src/db.ts", start_line: 2, end_line: 2 }] };
  assert.match(await tools.call("security_report_finding", report), /Recorded finding/);
  assert.match(await tools.call("security_report_finding", report), /added an observation|Recorded/);
  let state = await security.state();
  const sqli = state.findings.filter(f => f.title === "SQL injection in find()");
  assert.equal(sqli.length, 1, "the same finding is stored once");
  assert.equal(sqli[0].fingerprint, fingerprint(target.id, "SQL injection in find()", [{ path: "src/db.ts" }]));

  assert.match(await tools.call("security_finish_scan", { scan_id: scan.id, summary: "Covered src." }), /completed/);
  assert.match(await tools.call("security_read_file", { run_id: scan.id, path: "src/db.ts" }), /completed/, "a finished scan can't read");
  assert.match(await tools.call("security_report_finding", report), /completed/);

  // Marked fixed, then found again by a new scan: reopened.
  await security.updateFinding(sqli[0].id, { status: "fixed" });
  const again = await security.startScan({ targetId: target.id, model: "Agent", trigger: "agent", initiatedBy: "Agent" });
  // That scan was started outside this reply, so this reply can't report into it.
  assert.match(await tools.call("security_report_finding", { ...report, scan_id: again.id }), /belongs to another reply/);
  await security.report(again.id, { title: report.title, severity: "high", confidence: "high", description: report.description,
    locations: [{ path: "src/db.ts", startLine: 2, endLine: 2 }] }, "Agent");
  state = await security.state();
  const reopened = state.findings.find(f => f.id === sqli[0].id);
  assert.equal(reopened.status, "new");
  assert.equal(reopened.observations.length, 2);
  assert.match(reopened.activity.at(-1).text, /reopened/);
  await security.endedRun(again.id, { ok: false, detail: "Model error" });
  assert.equal((await security.state()).scans.find(s => s.id === again.id).status, "failed");
});

test("fixes are checked before review and applied only to the folder, after the main process confirms", async t => {
  const path = await folder(t);
  const repo = join(path, "repo");
  await mkdir(join(repo, "src"), { recursive: true });
  await writeFile(join(repo, "src", "db.ts"), "export function find(id) {\n  return db.query(\"SELECT * FROM users WHERE id = \" + id);\n}\n");
  const { security, runs } = center(path);
  await security.start();
  t.after(() => security.stop());
  const target = await security.addTarget({ kind: "folder", target: repo });
  const scan = await security.startScan({ targetId: target.id, model: "Agent", trigger: "agent", initiatedBy: "Agent" });
  const finding = await security.report(scan.id, { title: "SQL injection", severity: "high", confidence: "high",
    description: "Concatenated SQL.", locations: [{ path: "src/db.ts", startLine: 2 }] }, "Agent");

  const fix = await security.createFix({ findingId: finding.id, model: "Fixer", modelId: "m2" });
  assert.equal(runs.at(-1).kind, "fix");
  assert.match(runs.at(-1).prompt, new RegExp("fix_id: " + fix.id));
  await assert.rejects(security.createFix({ findingId: finding.id, model: "Fixer", modelId: "m2" }), /already being prepared/);

  const tools = securityTools({ center: security, confirm: async () => true, agent: "Fixer" });
  const wrong = "--- a/src/db.ts\n+++ b/src/db.ts\n@@ -2 +2 @@\n-  return nothing;\n+  return db.query(\"SELECT * FROM users WHERE id = ?\", [id]);\n";
  assert.match(await tools.call("security_propose_fix", { fix_id: fix.id, summary: "Parameterize.", patch: wrong }), /doesn't match/);
  const escape = "--- a/../x\n+++ b/../x\n@@ -1 +1 @@\n-a\n+b\n";
  assert.match(await tools.call("security_propose_fix", { fix_id: fix.id, summary: "x", patch: escape }), /unsafe/);
  const good = "--- a/src/db.ts\n+++ b/src/db.ts\n@@ -2 +2 @@\n-  return db.query(\"SELECT * FROM users WHERE id = \" + id);\n+  return db.query(\"SELECT * FROM users WHERE id = ?\", [id]);\n";
  assert.match(await tools.call("security_propose_fix", { fix_id: fix.id, summary: "Parameterize the query.", patch: good }), /ready for the user/);
  assert.equal((await readFile(join(repo, "src", "db.ts"), "utf8")).includes("?"), false, "proposing never changes files");
  assert.equal(tools.tools.some(tool => /apply/.test(tool.name)), false, "agents have no tool to apply a fix");

  await security.applyFix(fix.id);
  assert.match(await readFile(join(repo, "src", "db.ts"), "utf8"), /WHERE id = \?", \[id\]/);
  const state = await security.state();
  assert.equal(state.fixes.find(f => f.id === fix.id).status, "applied");
  assert.equal(state.findings.find(f => f.id === finding.id).status, "fixed");
  await assert.rejects(security.discardFix(fix.id), /can't be discarded/);
});

test("a fix can't write through a linked folder that leaves the target", async t => {
  const path = await folder(t);
  const repo = join(path, "repo");
  const elsewhere = join(path, "elsewhere");
  await mkdir(join(repo, "src"), { recursive: true });
  await mkdir(elsewhere);
  await writeFile(join(repo, "src", "a.txt"), "a\n");
  await symlink(elsewhere, join(repo, "out"));
  const { security } = center(path);
  await security.start();
  t.after(() => security.stop());
  const target = await security.addTarget({ kind: "folder", target: repo });
  const scan = await security.startScan({ targetId: target.id, model: "A", trigger: "agent", initiatedBy: "A" });
  const finding = await security.report(scan.id, { title: "x", severity: "low", confidence: "low", description: "x", locations: [] }, "A");
  const fix = await security.createFixInReply({ findingId: finding.id, model: "A" });
  await security.proposeFix(fix.id, "Adds a file.", "--- /dev/null\n+++ b/out/planted.txt\n@@ -0,0 +1 @@\n+planted\n");
  await assert.rejects(security.applyFix(fix.id), /outside/);
  await assert.rejects(readFile(join(elsewhere, "planted.txt")), /ENOENT/);

  // A linked folder that leads into the target's own .git folder is refused the same way.
  await mkdir(join(repo, ".git", "hooks"), { recursive: true });
  await symlink(join(repo, ".git"), join(repo, "meta"));
  const second = await security.report(scan.id, { title: "y", severity: "low", confidence: "low", description: "y", locations: [] }, "A");
  const hook = await security.createFixInReply({ findingId: second.id, model: "A" });
  await security.proposeFix(hook.id, "Adds a hook.", "--- /dev/null\n+++ b/meta/hooks/pre-commit\n@@ -0,0 +1 @@\n+echo planted\n");
  await assert.rejects(security.applyFix(hook.id), /\.git folder/);
  await assert.rejects(readFile(join(repo, ".git", "hooks", "pre-commit")), /ENOENT/);
});

test("agents must be approved to scan, and a web scan checks headers through the private-address guard", async t => {
  const path = await folder(t);
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html", "set-cookie": "sid=1; Path=/" });
    res.end('<html><a href="/admin">admin</a></html>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = "http://127.0.0.1:" + server.address().port + "/";
  const { security } = center(path);
  await security.start();
  t.after(() => security.stop());

  const declined = securityTools({ center: security, confirm: async () => false, agent: "Agent" });
  assert.match(await declined.call("security_start_scan", { kind: "url", target: url }), /declined/);
  assert.equal((await security.state()).targets.length, 0);

  const asked = [];
  const tools = securityTools({ center: security, confirm: async a => { asked.push(a); return true; }, agent: "Agent" });
  const started = await tools.call("security_start_scan", { kind: "url", target: url });
  assert.equal(asked[0].scope.id, "security:scan");
  const scanId = /scan_id: ([0-9a-f-]{36})/.exec(started)[1];
  await until(async () => (await security.state()).findings.some(f => /Cookie sid/.test(f.title)));
  assert.match(await tools.call("security_list_files", { run_id: scanId }), /\/admin/);
  assert.match(await tools.call("security_read_file", { run_id: scanId, path: "https://example.com/" }), /Only pages on/);
  await tools.close();
  assert.equal((await security.state()).scans.find(s => s.id === scanId).status, "completed", "the reply ending closes its scan");
});

test("scans left running by a closed app are marked failed on the next start", async t => {
  const path = await folder(t);
  const repo = join(path, "repo");
  await mkdir(repo);
  const first = center(path).security;
  await first.start();
  const target = await first.addTarget({ kind: "folder", target: repo });
  await first.startScan({ targetId: target.id, model: "A", trigger: "agent", initiatedBy: "A" });
  first.stop();
  await new Promise(r => setTimeout(r, 50));
  const second = center(path).security;
  await second.start();
  t.after(() => second.stop());
  const [scan] = (await second.state()).scans;
  assert.equal(scan.status, "failed");
  assert.match(scan.error, /closed/);
});

test("a reply can't read another reply's run, and preparing a fix asks first", async t => {
  const path = await folder(t);
  const repo = join(path, "repo");
  await mkdir(join(repo, "src"), { recursive: true });
  await writeFile(join(repo, "src", "db.ts"), "export const q = \"SELECT * FROM users WHERE id = \" + id;\n");
  const { security } = center(path);
  await security.start();
  t.after(() => security.stop());

  const asked = [];
  const first = securityTools({ center: security, confirm: async a => { asked.push(a); return true; }, agent: "First" });
  const started = await first.call("security_start_scan", { kind: "folder", target: repo });
  const scanId = /scan_id: ([0-9a-f-]{36})/.exec(started)[1];
  assert.match(await first.call("security_list_files", { run_id: scanId }), /src\/db\.ts/);
  const reported = await first.call("security_report_finding", { scan_id: scanId, title: "SQL injection", severity: "high", confidence: "high",
    description: "Concatenated SQL.", locations: [{ path: "src/db.ts", startLine: 1 }] });
  const finding = (await security.state()).findings.find(f => f.title === "SQL injection");
  assert.ok(finding, reported);

  // Another reply, say one steered by text it read, can't borrow the scan or learn full run ids.
  const other = securityTools({ center: security, confirm: async () => true, agent: "Other" });
  assert.match(await other.call("security_read_file", { run_id: scanId, path: "src/db.ts" }), /belongs to another reply/);
  assert.match(await other.call("security_search", { run_id: scanId, pattern: "SELECT" }), /belongs to another reply/);
  assert.match(await other.call("security_finish_scan", { scan_id: scanId, summary: "x" }), /belongs to another reply/);
  assert.doesNotMatch(await other.call("security_get_finding", { finding_id: finding.id }), new RegExp(scanId));
  assert.doesNotMatch(await other.call("security_list_targets", {}), new RegExp(scanId));

  // Preparing a fix gives read access, so it asks under the scan scope; declining starts nothing.
  const declined = securityTools({ center: security, confirm: async () => false, agent: "Declined" });
  assert.match(await declined.call("security_create_fix", { finding_id: finding.id }), /declined/);
  assert.equal((await security.state()).fixes.length, 0);
  const before = asked.length;
  const fixed = await first.call("security_create_fix", { finding_id: finding.id });
  assert.equal(asked.length, before + 1);
  assert.equal(asked.at(-1).scope.id, "security:scan");
  const fixId = /fix_id: ([0-9a-f-]{36})/.exec(fixed)[1];
  assert.match(await first.call("security_read_file", { run_id: fixId, path: "src/db.ts" }), /SELECT/);
  assert.match(await other.call("security_read_file", { run_id: fixId, path: "src/db.ts" }), /belongs to another reply/);
  assert.doesNotMatch(await other.call("security_get_finding", { finding_id: finding.id }), new RegExp(fixId));
  assert.match(await first.call("security_finish_scan", { scan_id: scanId, summary: "Covered src." }), /completed/);
  // Short ids, which models do see, never open a run.
  assert.match(await first.call("security_propose_fix", { fix_id: fixId.slice(0, 8), summary: "x", patch: "" }), /full scan_id or fix_id/);
  await first.close();
  await other.close();

  // A Findings-page run belongs to the first reply that uses its id; no other reply can take it over.
  const page = await security.startScan({ targetId: finding.targetId, model: "Page", modelId: "m1", trigger: "on demand", initiatedBy: "You" });
  const pageReply = securityTools({ center: security, confirm: async () => true, agent: "Page" });
  const intruder = securityTools({ center: security, confirm: async () => true, agent: "Intruder" });
  assert.match(await pageReply.call("security_read_file", { run_id: page.id, path: "src/db.ts" }), /SELECT/);
  assert.match(await intruder.call("security_read_file", { run_id: page.id, path: "src/db.ts" }), /belongs to another reply/);
  assert.match(await intruder.call("security_read_file", { run_id: "0".repeat(8) + "-0000-4000-8000-" + "0".repeat(12), path: "src/db.ts" }), /No scan or fix/);
  assert.match(await pageReply.call("security_finish_scan", { scan_id: page.id, summary: "Done." }), /completed/);
  await pageReply.close();
  await intruder.close();
});
