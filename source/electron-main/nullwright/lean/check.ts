/**
 * Builds the Lean files a check runs and reads Lean's answer. Pure: no Docker, no files.
 *
 * Lean runs with `--json`, so every message arrives as one JSON line with its position; a verdict
 * is only taken from messages on the line Nullwright appended, not from anything the model's own
 * code printed earlier in the file.
 */

export const leanChecker = "Lean 4.37.0, Plausible";
/** Lean's standard axioms. A proof that needs anything else (sorry, a custom axiom, native_decide) is not proven. */
export const standardAxioms = new Set(["propext", "Classical.choice", "Quot.sound"]);
export const leanLimits = { source: 100000, examples: 10000 };

export type LeanMessage = { severity: "information" | "warning" | "error"; line: number; column: number; text: string };

export type TestOutcome =
  | { verdict: "counterexample"; counterexample: string[]; messages: LeanMessage[] }
  | { verdict: "no_counterexample" | "gave_up"; messages: LeanMessage[] }
  | { verdict: "error"; messages: LeanMessage[] };
export type ProofOutcome =
  | { verdict: "proven" | "not_proven"; axioms: string[]; messages: LeanMessage[] }
  | { verdict: "error"; messages: LeanMessage[] };

const identifier = /^[A-Za-z_][A-Za-z0-9_'.]*$/;

/** A property test: the model's definitions, then one Plausible check of the property on the last line. */
export function testFile(definitions: string, property: string, examples: number) {
  const head = ["import Plausible", "set_option maxHeartbeats 1000000", ""];
  const body = definitions.replace(/\r\n/g, "\n").trimEnd().split("\n");
  const check = "#eval Plausible.Testable.check (" + property.replace(/\s+/g, " ").trim() + ") " +
    "{ numInst := " + examples + ", maxSize := 100, randomSeed := some 7 }";
  const lines = [...head, ...body, "", check];
  return { source: lines.join("\n") + "\n", firstLine: head.length + 1, checkLine: lines.length };
}

/** A proof check: the model's file, then `#print axioms` for the theorem on the last line. */
export function proofFile(code: string, theorem: string) {
  if (!identifier.test(theorem)) throw new Error("Give the theorem's name, such as withdraw_preserves_total.");
  const lines = [...code.replace(/\r\n/g, "\n").trimEnd().split("\n"), "", "#print axioms " + theorem];
  return { source: lines.join("\n") + "\n", checkLine: lines.length };
}

/** Lean's JSON messages, one per line. Lines that are not JSON (a crash, a timeout) become errors. */
export function parseMessages(stdout: string): LeanMessage[] {
  const out: LeanMessage[] = [];
  for (const raw of stdout.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    try {
      const value = JSON.parse(line) as { severity?: unknown; pos?: { line?: unknown; column?: unknown }; data?: unknown };
      const severity = value.severity === "information" || value.severity === "warning" || value.severity === "error" ? value.severity : "error";
      out.push({ severity, line: Number(value.pos?.line) || 0, column: Number(value.pos?.column) || 0, text: String(value.data ?? "").trim() });
    } catch {
      out.push({ severity: "error", line: 0, column: 0, text: line.slice(0, 2000) });
    }
  }
  return out;
}

export function readTest(messages: LeanMessage[], checkLine: number): TestOutcome {
  const at = messages.filter(m => m.line === checkLine);
  const failure = at.find(m => m.severity === "error" && m.text.includes("Found a counter-example!"));
  if (failure && !messages.some(m => m.severity === "error" && m.line !== checkLine)) {
    const after = failure.text.split("\n").map(l => l.trim());
    const start = after.indexOf("Found a counter-example!") + 1;
    const counterexample = after.slice(start).filter(l => l && !/^\(\d+ shrinks\)$/.test(l) && !/^-+$/.test(l)).slice(0, 20);
    return { verdict: "counterexample", counterexample, messages };
  }
  if (messages.some(m => m.severity === "error")) return { verdict: "error", messages };
  if (at.some(m => m.severity === "warning" && m.text.startsWith("Gave up"))) return { verdict: "gave_up", messages };
  if (at.some(m => m.severity === "information" && m.text.includes("Unable to find a counter-example"))) return { verdict: "no_counterexample", messages };
  return { verdict: "error", messages };
}

export function readProof(messages: LeanMessage[], checkLine: number, theorem: string): ProofOutcome {
  if (messages.some(m => m.severity === "error")) return { verdict: "error", messages };
  const info = messages.find(m => m.line === checkLine && m.severity === "information" && m.text.startsWith("'" + theorem + "'"));
  if (!info) return { verdict: "error", messages };
  if (info.text.includes("does not depend on any axioms")) return { verdict: "proven", axioms: [], messages };
  const list = /depends on axioms: \[([^\]]*)\]/.exec(info.text);
  if (!list) return { verdict: "error", messages };
  const axioms = list[1]!.split(",").map(a => a.trim()).filter(Boolean);
  return { verdict: axioms.every(a => standardAxioms.has(a)) ? "proven" : "not_proven", axioms, messages };
}

/** Messages for the model, with line numbers relative to the code it sent. */
export function describe(messages: LeanMessage[], offset = 0, limit = 20) {
  return messages.slice(0, limit).map(m => (m.line ? "line " + Math.max(1, m.line - offset) + ": " : "") + m.severity + ": " + m.text.slice(0, 1500)).join("\n");
}
