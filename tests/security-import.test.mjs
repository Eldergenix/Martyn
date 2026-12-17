import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

async function load(entry) {
  const bundle = await build({ entryPoints: [entry], platform: "node", bundle: true, write: false, format: "esm", external: ["electron"] });
  return import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
}
const { SecurityCenter } = await load("source/electron-main/nullwright/security/center.ts");
const { parseFindingsFile, findingsCsv } = await load("source/electron-main/nullwright/security/importFile.ts");

const sarif = {
  version: "2.1.0",
  runs: [{
    tool: { driver: { name: "Semgrep", rules: [
      { id: "sqli", shortDescription: { text: "SQL injection from request input" }, help: { text: "Use parameterized queries." },
        properties: { "security-severity": "8.1", precision: "high", tags: ["security", "external/cwe/cwe-89"] } },
      { id: "debug", defaultConfiguration: { level: "note" } },
    ] } },
    results: [
      { ruleId: "sqli", ruleIndex: 0, message: { text: "User input reaches db.query." },
        locations: [{ physicalLocation: { artifactLocation: { uri: "./src/users.js" }, region: { startLine: 7, snippet: { text: "db.query(sql + id)" } } } }] },
      { ruleId: "debug", message: { text: "Debug mode is on. Turn it off in production." },
        locations: [{ physicalLocation: { artifactLocation: { uri: "file:///app/config.py" }, region: { startLine: 3 } } }] },
    ],
  }],
};

test("SARIF results become findings with severity, CWE, location and fix advice", () => {
  const { tool, findings } = parseFindingsFile(JSON.stringify(sarif));
  assert.equal(tool, "Semgrep");
  assert.equal(findings.length, 2);
  const [sqli, debug] = findings;
  assert.equal(sqli.title, "SQL injection from request input");
  assert.equal(sqli.severity, "high");
  assert.equal(sqli.confidence, "high");
  assert.equal(sqli.category, "CWE-89");
  assert.deepEqual(sqli.locations, [{ path: "src/users.js", startLine: 7 }]);
  assert.equal(sqli.evidence, "db.query(sql + id)");
  assert.equal(sqli.recommendation, "Use parameterized queries.");
  assert.equal(debug.title, "Debug mode is on.");
  assert.equal(debug.severity, "low");
  assert.equal(debug.locations[0].path, "/app/config.py");
});

test("unreadable or empty files are refused with a clear reason", () => {
  assert.throws(() => parseFindingsFile("not json"), /isn't JSON/);
  assert.throws(() => parseFindingsFile("{}"), /no SARIF runs/);
  assert.throws(() => parseFindingsFile(JSON.stringify({ runs: [{ results: [] }] })), /no findings/);
  // Our own JSON export reads back in.
  const own = parseFindingsFile(JSON.stringify({ tool: "Nullwright", findings: [{ title: "Open redirect", severity: "medium", description: "x", locations: [{ path: "a.js", startLine: 2 }] }] }));
  assert.equal(own.tool, "Nullwright");
  assert.equal(own.findings[0].severity, "medium");
});

test("importing records a completed scan and merges with findings already recorded", async t => {
  const path = await mkdtemp(join(tmpdir(), "nw-import-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  await mkdir(join(path, "repo"));
  const security = new SecurityCenter(join(path, "data"), { changed: () => {}, run: () => {} });
  const target = await security.addTarget({ kind: "folder", target: join(path, "repo") });
  const imported = parseFindingsFile(JSON.stringify(sarif));
  const first = await security.importFindings(target.id, "semgrep.sarif", imported);
  assert.deepEqual([first.added, first.merged], [2, 0]);
  assert.equal(first.scan.status, "completed");
  assert.match(first.scan.model, /semgrep\.sarif/);
  const again = await security.importFindings(target.id, "semgrep.sarif", imported);
  assert.deepEqual([again.added, again.merged], [0, 2]);
  const state = await security.state();
  assert.equal(state.findings.length, 2);
  assert.equal(state.findings.find(f => f.title.startsWith("SQL")).observations.length, 2);
  assert.equal(state.findings[0].observations[0].observedBy, "Semgrep");
});

test("CSV export quotes cells and defuses spreadsheet formulas", () => {
  const csv = findingsCsv([{ id: "1", title: '=HYPERLINK("x")', severity: "high", status: "new", owner: "you", target: "a, b", location: "x.js:1", category: "", detected: "2026-12-17" }]);
  const [head, row] = csv.trim().split("\r\n");
  assert.equal(head, "ID,Title,Severity,Status,Owner,Target,Location,Category,Detected");
  assert.equal(row, `1,"'=HYPERLINK(""x"")",high,new,you,"a, b",x.js:1,,2026-12-17`);
});
