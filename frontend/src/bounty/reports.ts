import type { ArtifactFields } from "./artifacts/fields";
// Mirrors the reporting headings in Eldergenix/bug-bounty-harness/templates/target.
// Preserve the rest as Markdown, including unfamiliar sections and fenced blocks.
export const templates = {
  immunefi: {
    name: "Immunefi", heading: "## Bug Description\n\n### Brief/Intro",
    body: "### Vulnerability Details\n\n\n### Impact Details\n\n\n### References\n\n\n## Proof of Concept\n\n",
  },
  cantina: {
    name: "Cantina", heading: "## Summary",
    body: "## Finding Description\n\n\n## Impact Explanation\n\n\n## Likelihood Explanation\n\n\n## Proof of Concept\n\n\n## Recommendation\n\n",
  },
};
export type Format = keyof typeof templates;
export const stages = ["Draft", "Submitted", "Resolved"] as const;
export type Stage = typeof stages[number];
export type Report = {
  threadId?: string;
  id: string; title: string; program: string; stage: Stage; format: Format;
  summary: string; body: string; updated: number; preamble?: string; artifact?: ArtifactFields; projectId?: string;
};
export function draft(format: Format = "immunefi"): Report {
  return { id: crypto.randomUUID(), title: "", program: "", stage: "Draft", format,
    summary: "", body: templates[format].body, updated: Date.now() };
}
export function hasWork(report: Report) {
  return !!(Object.values(report.artifact ?? {}).some(Boolean) || report.title || report.program || report.summary || report.body !== templates[report.format].body || report.stage !== "Draft");
}
export function markdown(report: Report) {
  return (report.preamble ?? "") + ["# " + report.title.trim(), templates[report.format].heading, report.summary.trim(), report.body].join("\n\n");
}
export function importReport(source: string) {
  const md = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const preamble = /^(?:\s*<!--[\s\S]*?-->\s*)*/.exec(md)?.[0] ?? "";
  const content = md.slice(preamble.length);
  const match = /^# +([^\n]+)\n\s*(## Summary|## Bug Description\s+### Brief\/Intro)[ \t]*\n/i.exec(content);
  if (!match?.[1] || !match[2]) throw new Error("Choose a Cantina or Immunefi Markdown report with a title and summary heading.");
  const rest = content.slice(match[0].length);
  const next = rest.search(/^#{1,3} +\S/m);
  if (next === -1) throw new Error("Could not separate the summary from the report body.");
  return {
    ...draft(/summary/i.test(match[2]) ? "cantina" : "immunefi"),
    preamble, title: match[1].trim(), summary: rest.slice(0, next).trim(), body: rest.slice(next),
  };
}
export function message(err: unknown) {
  return err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "") : "Something went wrong.";
}
