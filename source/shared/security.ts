/**
 * Findings: security scans of repositories, web apps and folders, the findings they report and
 * the fixes proposed for them. Shared by the main process (which stores and runs everything)
 * and the renderer (which shows it).
 */

export type TargetKind = "github" | "gitlab" | "url" | "folder";
export type Severity = "critical" | "high" | "medium" | "low" | "info";
export type Confidence = "high" | "medium" | "low";
export type FindingStatus = "new" | "triaged" | "in_progress" | "fixed" | "false_positive" | "accepted_risk";
export type ScanStatus = "running" | "completed" | "failed" | "cancelled";
export type FixStatus = "drafting" | "proposed" | "applied" | "discarded" | "failed";

export type SecurityTarget = {
  id: string;
  kind: TargetKind;
  /** owner/repo, group/project, a URL, or an absolute folder path. */
  target: string;
  label: string;
  /** Branch or tag for repositories. Empty means the default branch. */
  ref?: string;
  addedAt: number;
  lastScanAt?: number;
};

/** A file and line range, or a URL. */
export type Location = { path: string; startLine?: number; endLine?: number };

export type Observation = {
  scanId: string;
  at: number;
  severity: Severity;
  observedBy: string;
  locations: Location[];
  revision?: string;
};

export type Activity = { at: number; text: string };

export type Finding = {
  id: string;
  targetId: string;
  title: string;
  severity: Severity;
  confidence: Confidence;
  status: FindingStatus;
  owner: "unassigned" | "you";
  /** What the problem is and why it matters. */
  description: string;
  /** How an attacker reaches it and what they gain. */
  analysis?: string;
  /** Code or responses that show it. */
  evidence?: string;
  recommendation?: string;
  /** A CWE id or short category, such as "CWE-89" or "Secrets". */
  category?: string;
  locations: Location[];
  observations: Observation[];
  activity: Activity[];
  detectedAt: number;
  updatedAt: number;
  /** Same target, title and first location: reported again, it adds an observation. */
  fingerprint: string;
  /** Lean checks of the logic behind the finding, oldest first. */
  formalChecks?: FormalCheck[];
};

/**
 * What a Lean check found. A test searches random inputs for one that breaks the property; a proof
 * is a theorem Lean's kernel accepted using only Lean's standard axioms.
 */
export type FormalVerdict = "counterexample" | "no_counterexample" | "gave_up" | "proven" | "not_proven";
export const formalVerdictName: Record<FormalVerdict, string> = {
  counterexample: "Counterexample found", no_counterexample: "No counterexample", gave_up: "Inconclusive",
  proven: "Proven", not_proven: "Not proven",
};

export type FormalCheck = {
  id: string;
  at: number;
  /** The agent that ran it. */
  by: string;
  kind: "test" | "proof";
  verdict: FormalVerdict;
  /** The claim in plain words. */
  statement: string;
  /** The Lean proposition a test checked. */
  property?: string;
  /** The theorem a proof check verified. */
  theorem?: string;
  /** How many random inputs a test tried. */
  examples?: number;
  /** Values that broke the property, such as "amt := 7". */
  counterexample?: string[];
  /** Axioms the theorem depends on. */
  axioms?: string[];
  /** The Lean file that ran, so anyone can run it again. */
  source: string;
  /** Lean's messages. */
  output: string;
  /** The checker, such as "Lean 4.37.0, Plausible". */
  checker: string;
};

export type ScanOutput = { at: number; text: string };

export type Scan = {
  id: string;
  targetId: string;
  status: ScanStatus;
  /** Paths the scan was limited to. Empty means the whole target. */
  paths: string[];
  trigger: "on demand" | "agent";
  initiatedBy: string;
  model: string;
  modelId?: string;
  startedAt: number;
  /** Last time the scan did something; a long silence marks it failed. */
  activeAt: number;
  finishedAt?: number;
  /** Commit for repositories. */
  revision?: string;
  findings: string[];
  outputs: ScanOutput[];
  summary?: string;
  error?: string;
  /** The chat the scan's agent works in, when started from the Findings page. */
  chatId?: string;
  filesRead: number;
};

export type Fix = {
  id: string;
  findingId: string;
  targetId: string;
  status: FixStatus;
  summary?: string;
  /** A unified diff against the target. */
  patch?: string;
  files?: string[];
  model: string;
  createdAt: number;
  updatedAt: number;
  appliedAt?: number;
  error?: string;
  chatId?: string;
};

export type SecurityState = { targets: SecurityTarget[]; scans: Scan[]; findings: Finding[]; fixes: Fix[] };

/** A reply the renderer starts for a scan or a fix that the Findings page asked for. */
export type SecurityRun = { id: string; kind: "scan" | "fix"; chatId: string; modelId: string; prompt: string };

export type TargetInput = { kind: TargetKind; target: string; label?: string; ref?: string };

export type SecurityBridge = {
  security(): Promise<SecurityState>;
  onSecurity(listener: (state: SecurityState) => void): () => void;
  addSecurityTarget(input: TargetInput): Promise<SecurityTarget>;
  removeSecurityTarget(id: string): Promise<void>;
  chooseSecurityFolder(): Promise<string | undefined>;
  startSecurityScan(input: { targetId: string; modelId: string; model: string; paths?: string[] }): Promise<Scan>;
  cancelSecurityScan(id: string): Promise<void>;
  updateFinding(id: string, change: { status?: FindingStatus; owner?: Finding["owner"]; note?: string }): Promise<void>;
  generateFix(input: { findingId: string; modelId: string; model: string }): Promise<Fix>;
  applyFix(id: string): Promise<void>;
  discardFix(id: string): Promise<void>;
  saveFixPatch(id: string): Promise<boolean>;
  /** Asks for a SARIF or JSON file and records its findings under the target. Undefined when cancelled. */
  importFindings(targetId: string): Promise<{ added: number; merged: number; scanId: string } | undefined>;
  /** Saves the chosen findings as CSV or JSON. False when cancelled. */
  exportFindings(ids: string[], format: "csv" | "json"): Promise<boolean>;
  securityRuns(): Promise<SecurityRun[]>;
  onSecurityRun(listener: (run: SecurityRun) => void): () => void;
  /** Taken off the main process's list, so a reload can't start it twice. */
  startedSecurityRun(id: string): Promise<void>;
  /** The reply ended. A scan or fix it left open is closed with this outcome. */
  endedSecurityRun(id: string, outcome: { ok: boolean; detail?: string }): Promise<void>;
};

export const severities: readonly Severity[] = ["critical", "high", "medium", "low", "info"];
export const severityRank: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
export const severityName: Record<Severity, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low", info: "Info" };
export const findingStatuses: readonly FindingStatus[] = ["new", "triaged", "in_progress", "fixed", "false_positive", "accepted_risk"];
export const statusName: Record<FindingStatus, string> = {
  new: "New", triaged: "Triaged", in_progress: "In progress", fixed: "Fixed", false_positive: "False positive", accepted_risk: "Accepted risk",
};
export const openStatuses: readonly FindingStatus[] = ["new", "triaged", "in_progress"];
export const kindName: Record<TargetKind, string> = { github: "GitHub repository", gitlab: "GitLab project", url: "Web app", folder: "Local folder" };
export const scanStatusName: Record<ScanStatus, string> = { running: "Running", completed: "Completed", failed: "Failed", cancelled: "Cancelled" };
export const fixStatusName: Record<FixStatus, string> = {
  drafting: "Drafting", proposed: "Ready to review", applied: "Applied", discarded: "Discarded", failed: "Failed",
};

export const securityLimits = {
  targets: 100,
  /** Findings one scan may report. */
  findingsPerScan: 200,
  text: 20_000,
  title: 200,
  locations: 20,
  outputs: 400,
  patch: 400_000,
};

/** Normalizes what the user or a model typed into a target, or throws a message they can act on. */
export function parseSecurityTarget(kind: TargetKind, raw: string): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value || value.length > 2048 || /[\0\r\n]/.test(value)) throw new Error("Give the target as one line.");
  if (kind === "url") {
    let url: URL;
    try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : "https://" + value); }
    catch { throw new Error("Give a full http or https URL."); }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only http and https URLs can be scanned.");
    if (url.username || url.password) throw new Error("Remove the user name and password from the URL.");
    url.hash = "";
    return url.toString();
  }
  if (kind === "github") {
    const match = /^(?:https?:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/.exec(value);
    if (!match || /^\.+$/.test(match[2]!)) throw new Error("Give the repository as owner/repo or its github.com URL.");
    return match[1] + "/" + match[2];
  }
  if (kind === "gitlab") {
    const match = /^(?:https?:\/\/(?:www\.)?gitlab\.com\/)?((?:[A-Za-z0-9_.-]+\/){1,10}[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(value);
    if (!match || match[1]!.split("/").some(part => /^\.+$/.test(part) || part === "-"))
      throw new Error("Give the project as group/project or its gitlab.com URL.");
    return match[1]!;
  }
  if (!/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(value)) throw new Error("Give the folder as an absolute path.");
  return value.length > 1 ? value.replace(/[\\/]+$/, "") : value;
}

export function shortId(id: string) {
  return id.replace(/-/g, "").slice(0, 8);
}

export function openFinding(finding: Finding) {
  return openStatuses.includes(finding.status);
}

/** Display line for a location: `path:12-30`, `path:12`, or the URL. */
export function locationText(location: Location) {
  if (!location.startLine) return location.path;
  return location.path + ":" + location.startLine + (location.endLine && location.endLine !== location.startLine ? "-" + location.endLine : "");
}
