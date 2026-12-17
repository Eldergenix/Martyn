import type { FormalCheck } from "../../../shared/security.js";
import { record, type AgentTools, type Confirm } from "../agentTools.js";
import type { SecurityCenter } from "../security/center.js";
import { describe, leanChecker, leanLimits, parseMessages, proofFile, readProof, readTest, testFile } from "./check.js";
import type { LeanRunner } from "./runner.js";

/**
 * lean_test searches for inputs that break a property of a small Lean model of the vulnerable logic;
 * lean_check compiles a Lean file and, given a theorem, says whether Lean accepted its proof. Both can
 * record the result on a finding. They need Docker; without it they are not offered.
 */
export function leanTools({ runner, center, confirm, agent }: { runner: LeanRunner; center: SecurityCenter; confirm: Confirm; agent: string }): AgentTools | undefined {
  if (!runner.available()) return;
  const text = (value: unknown, limit: number) => typeof value === "string" ? value.slice(0, limit) : "";

  async function save(findingId: string, check: Omit<FormalCheck, "id" | "at" | "by" | "checker">) {
    if (!findingId) return "";
    try {
      await center.recordFormalCheck(findingId, { ...check, by: agent, checker: leanChecker });
      return "\nRecorded on finding " + findingId + ".";
    } catch (err) {
      return "\nNot recorded: " + (err instanceof Error ? err.message : String(err));
    }
  }

  async function test(input: Record<string, unknown>, signal?: AbortSignal) {
    const definitions = text(input.definitions, leanLimits.source);
    const property = text(input.property, 4000).trim();
    if (!property) return "Give the property to test, as a Lean proposition.";
    const examples = Math.min(leanLimits.examples, Math.max(1, Math.floor(Number(input.examples) || 1000)));
    const file = testFile(definitions, property, examples);
    const run = await runner.run(file.source, confirm, agent, signal);
    if (!run.ok) return run.reason;
    const messages = parseMessages(run.stdout);
    const outcome = readTest(messages, file.checkLine);
    const output = describe(messages, file.firstLine - 1, 40);
    const statement = text(input.statement, 500).trim() || property;
    const findingId = text(input.finding_id, 80).trim();
    if (outcome.verdict === "error")
      return "Lean could not run the test. Fix the definitions or the property and try again. Lines count from the start of your definitions; " +
        "the property is on the last line.\n" + output;
    const base = { kind: "test" as const, statement, property, examples, source: file.source, output };
    if (outcome.verdict === "counterexample")
      return "Counterexample found after testing up to " + examples + " inputs:\n" + outcome.counterexample.join("\n") +
        "\nThe property does not hold for these values in your model. Check them against the real code before relying on them." +
        await save(findingId, { ...base, verdict: "counterexample", counterexample: outcome.counterexample });
    if (outcome.verdict === "gave_up")
      return "Inconclusive: Plausible could not generate enough inputs that satisfy the property's assumptions. Loosen the assumptions or restructure the property.\n" +
        output + await save(findingId, { ...base, verdict: "gave_up" });
    return "No counterexample in " + examples + " random inputs. This is evidence, not proof: the bug may need inputs the generator rarely produces, " +
      "or the model may differ from the code." + await save(findingId, { ...base, verdict: "no_counterexample" });
  }

  async function check(input: Record<string, unknown>, signal?: AbortSignal) {
    const code = text(input.code, leanLimits.source);
    if (!code.trim()) return "Give the Lean file to check.";
    const theorem = text(input.theorem, 200).trim();
    let file: { source: string; checkLine: number };
    try { file = theorem ? proofFile(code, theorem) : { source: code.replace(/\r\n/g, "\n"), checkLine: 0 }; }
    catch (err) { return err instanceof Error ? err.message : String(err); }
    const run = await runner.run(file.source, confirm, agent, signal);
    if (!run.ok) return run.reason;
    const messages = parseMessages(run.stdout);
    const output = describe(messages, 0, 40);
    if (!theorem) return messages.some(m => m.severity === "error")
      ? "Lean reported errors:\n" + output
      : "The file compiled." + (output ? "\n" + output : "");
    const outcome = readProof(messages, file.checkLine, theorem);
    if (outcome.verdict === "error") return "Lean did not accept the file, so " + theorem + " is not proven:\n" + output;
    const statement = text(input.statement, 500).trim() || theorem;
    const saved = await save(text(input.finding_id, 80).trim(),
      { kind: "proof", verdict: outcome.verdict, statement, theorem, axioms: outcome.axioms, source: file.source, output });
    if (outcome.verdict === "proven")
      return "Proven: Lean accepted " + theorem + (outcome.axioms.length ? " using only the standard axioms " + outcome.axioms.join(", ") : " without any axioms") +
        ". This proves the model, not the real code; say which code it models." + saved;
    return "Not proven: " + theorem + " depends on " + outcome.axioms.filter(a => !["propext", "Classical.choice", "Quot.sound"].includes(a)).join(", ") +
      ". Remove sorry, custom axioms and native_decide." + saved;
  }

  return {
    tools: [{
      name: "lean_test",
      description: "Search random inputs for a counterexample to a property of a small Lean 4 model of the code (Plausible property testing). " +
        "Returns the breaking values, or that none was found.",
      parameters: { type: "object", additionalProperties: false, required: ["definitions", "property", "statement"], properties: {
        definitions: { type: "string", description: "Lean 4 definitions that model the vulnerable logic exactly (types and functions; no imports). Only Lean core, Std and Plausible are available, not Mathlib." },
        property: { type: "string", description: "A decidable Lean proposition over the definitions that the code should guarantee, such as ∀ (bal amt : Nat), amt ≤ bal → withdraw bal amt + amt = bal." },
        statement: { type: "string", description: "The property in plain words, as the user will read it." },
        examples: { type: "integer", minimum: 1, maximum: leanLimits.examples, description: "How many random inputs to try. Default 1000." },
        finding_id: { type: "string", description: "A finding ID to record the result on." },
      } },
    }, {
      name: "lean_check",
      description: "Compile a Lean 4 file. Given a theorem name, also report whether Lean accepted its proof using only standard axioms (no sorry, custom axioms or native_decide).",
      parameters: { type: "object", additionalProperties: false, required: ["code"], properties: {
        code: { type: "string", description: "A complete Lean 4 file. It may import Plausible; Mathlib is not available." },
        theorem: { type: "string", description: "The name of the theorem to verify." },
        statement: { type: "string", description: "What the theorem says, in plain words." },
        finding_id: { type: "string", description: "A finding ID to record the result on. Only proof checks are recorded." },
      } },
    }],
    instruction: [
      "lean_test and lean_check check the logic behind a security finding with Lean 4, in an offline container. Model only the small piece of logic the finding depends on, " +
        "mirror the real code's arithmetic exactly (Nat subtraction truncates; model uint64 with % 2^64), and test the property an attacker would break. " +
        "A counterexample supports the finding; no counterexample is weak evidence, never proof of safety. A proof covers the model, not the code: always say which code you modelled.",
      "Lean code is for logic, not for running things: no IO, file or network access, and never paste code taken from a target into it. The first use may ask the user to install Lean.",
    ].join("\n"),
    timeoutMs: () => 45 * 60000,
    async call(name, args, signal) {
      const input = record(args);
      try {
        if (name === "lean_test") return await test(input, signal);
        if (name === "lean_check") return await check(input, signal);
        return "That Lean tool is not available.";
      } catch (err) {
        return "The Lean check failed: " + (err instanceof Error ? err.message : String(err));
      }
    },
    async close() { /* Each check's container is removed when it ends. */ },
  };
}
