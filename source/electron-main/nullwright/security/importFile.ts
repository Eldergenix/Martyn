import { securityLimits, severities, type Confidence, type Severity } from "../../../shared/security.js";
import type { ReportInput } from "./center.js";

/** Findings read from a file another scanner wrote, with the tool that found them. */
export type ImportedFindings = { tool: string; findings: ReportInput[] };

type Json = Record<string, unknown>;
const object = (value: unknown): Json => value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const str = (value: unknown, limit = securityLimits.text) => typeof value === "string" ? value.trim().slice(0, limit) : "";

/** CVSS-style scores, as GitHub code scanning reads SARIF's security-severity. */
function scoreSeverity(score: number): Severity {
  return score >= 9 ? "critical" : score >= 7 ? "high" : score >= 4 ? "medium" : score > 0 ? "low" : "info";
}

const levelSeverity: Record<string, Severity> = { error: "high", warning: "medium", note: "low", none: "info" };

function severityOf(...sources: Json[]): Severity | undefined {
  for (const source of sources) {
    const score = Number.parseFloat(String(object(source.properties)["security-severity"] ?? ""));
    if (Number.isFinite(score)) return scoreSeverity(score);
  }
  return undefined;
}

function confidenceOf(rule: Json): Confidence {
  const precision = str(object(rule.properties).precision, 20).toLowerCase();
  return precision === "very-high" || precision === "high" ? "high" : precision === "low" ? "low" : "medium";
}

/** A repository-relative path from a SARIF artifact location. */
function pathOf(uri: string) {
  return uri.replace(/^file:\/\/\/?/i, "/").replace(/^\.\//, "").slice(0, 2048);
}

function firstLine(text: string) {
  const line = text.split(/\r?\n/)[0] ?? "";
  const sentence = line.match(/^(.{12,}?[.!?])(\s|$)/)?.[1] ?? line;
  return sentence.slice(0, securityLimits.title);
}

function fromSarif(doc: Json): ImportedFindings {
  const findings: ReportInput[] = [];
  const tools = new Set<string>();
  for (const run of list(doc.runs).map(object)) {
    const driver = object(object(run.tool).driver);
    const tool = str(driver.name, 80);
    if (tool) tools.add(tool);
    const rules = list(driver.rules).map(object);
    for (const result of list(run.results).map(object)) {
      if (findings.length >= securityLimits.findingsPerScan) break;
      const ruleId = str(result.ruleId, 200);
      const index = typeof result.ruleIndex === "number" ? result.ruleIndex : -1;
      const rule = rules[index] ?? rules.find(r => r.id === ruleId) ?? {};
      const messageText = str(object(result.message).text);
      const short = str(object(rule.shortDescription).text, securityLimits.title);
      const title = short || (messageText ? firstLine(messageText) : "") || ruleId;
      const description = messageText || str(object(rule.fullDescription).text) || title;
      if (!title) continue;
      const level = str(result.level, 20) || str(object(rule.defaultConfiguration).level, 20) || "warning";
      const locations = list(result.locations).map(object).map(l => object(l.physicalLocation)).map(physical => {
        const region = object(physical.region);
        const path = pathOf(str(object(physical.artifactLocation).uri, 2048));
        return {
          path,
          ...Number.isInteger(region.startLine) && (region.startLine as number) > 0 && { startLine: region.startLine as number },
          ...Number.isInteger(region.endLine) && (region.endLine as number) > 0 && { endLine: region.endLine as number },
        };
      }).filter(l => l.path).slice(0, securityLimits.locations);
      const snippet = list(result.locations).map(object).map(l => str(object(object(object(l.physicalLocation).region).snippet).text)).find(Boolean);
      const tags = list(object(rule.properties).tags).map(t => str(t, 60));
      const category = tags.find(t => /^(external\/)?cwe[-/]/i.test(t))?.replace(/^external\/cwe\/cwe-/i, "CWE-") || str(rule.name, 60) || ruleId.slice(0, 60);
      const help = str(object(rule.help).text);
      findings.push({
        title, description, severity: severityOf(result, rule) ?? levelSeverity[level] ?? "medium", confidence: confidenceOf(rule), locations,
        ...snippet && { evidence: snippet }, ...help && { recommendation: help }, ...category && { category },
      });
    }
  }
  return { tool: [...tools].join(", ") || "Imported file", findings };
}

/** Our own export, or any list of findings with a title, severity and description. */
function fromList(items: unknown[], tool: string): ImportedFindings {
  const findings: ReportInput[] = [];
  for (const item of items.map(object)) {
    if (findings.length >= securityLimits.findingsPerScan) break;
    const title = str(item.title, securityLimits.title);
    if (!title) continue;
    const severity = severities.includes(item.severity as Severity) ? item.severity as Severity : "medium";
    const confidence = ["high", "medium", "low"].includes(item.confidence as string) ? item.confidence as Confidence : "medium";
    const locations = list(item.locations).map(object).map(l => ({
      path: str(l.path, 2048),
      ...Number.isInteger(l.startLine) && (l.startLine as number) > 0 && { startLine: l.startLine as number },
      ...Number.isInteger(l.endLine) && (l.endLine as number) > 0 && { endLine: l.endLine as number },
    })).filter(l => l.path).slice(0, securityLimits.locations);
    const optional = (key: "analysis" | "evidence" | "recommendation") => str(item[key]) ? { [key]: str(item[key]) } : {};
    findings.push({
      title, severity, confidence, locations, description: str(item.description) || title,
      ...optional("analysis"), ...optional("evidence"), ...optional("recommendation"),
      ...str(item.category, 60) && { category: str(item.category, 60) },
    });
  }
  return { tool, findings };
}

/** Reads a SARIF 2.1 log or a JSON list of findings. Throws with a message the user can act on. */
export function parseFindingsFile(text: string): ImportedFindings {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { throw new Error("The file isn't JSON. Choose a SARIF (.sarif) file or a JSON export of findings."); }
  const root = object(doc);
  const result = Array.isArray(root.runs) ? fromSarif(root)
    : Array.isArray(doc) ? fromList(doc, "Imported file")
    : Array.isArray(root.findings) ? fromList(root.findings, str(root.tool, 80) || "Imported file")
    : undefined;
  if (!result) throw new Error("The file has no SARIF runs or findings list.");
  if (!result.findings.length) throw new Error("The file has no findings to import.");
  return result;
}

const csvCell = (value: string) => /[",\n\r]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;

/** CSV with one row per finding, for spreadsheets and trackers. */
export function findingsCsv(rows: { id: string; title: string; severity: string; status: string; owner: string; target: string; location: string; category: string; detected: string }[]) {
  const head = ["ID", "Title", "Severity", "Status", "Owner", "Target", "Location", "Category", "Detected"];
  return [head, ...rows.map(r => [r.id, r.title, r.severity, r.status, r.owner, r.target, r.location, r.category, r.detected])]
    .map(cells => cells.map(c => csvCell(c.replace(/^[=+\-@\t\r]/, "'$&"))).join(",")).join("\r\n") + "\r\n";
}
