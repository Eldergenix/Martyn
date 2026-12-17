import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  artexArtifactRules, artexCoverageProfiles, artexGoalMinimum, artexGoalReady, artexId, artexLimits, artexTaskModes,
  artexModelProviders, type ArtexCoverage, type ArtexFinding, type ArtexGraph, type ArtexGraphNode, type ArtexModel, type ArtexModelDraft,
  type ArtexRetest, type ArtexSignIn, type ArtexStatus, type ArtexTask, type ArtexTaskDraft,
} from "../../shared/artex.js";

/** The scope as the user wrote it: the artifact rules Nullwright appended are not shown back as part of it. */
const withoutRules = (description: string) =>
  description.endsWith("\n\n" + artexArtifactRules) ? description.slice(0, -(artexArtifactRules.length + 2)) : description;

type Vault = Pick<Electron.SafeStorage, "isEncryptionAvailable" | "encryptString" | "decryptString">;
export type Confirm = (message: string, detail: string, label: string) => Promise<boolean>;
type Saved = { url: string; encrypted: string };
type Fields = { [name: string]: unknown };

const maxBody = 2 * 1024 * 1024;
// Graphs carry up to 2000 nodes with their payloads.
const graphBody = 12 * 1024 * 1024;
const nodeLimit = 1500, edgeLimit = 4000;
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

class Unauthorized extends Error {}

/** The ARTEX origin. Plain HTTP is accepted only on this machine, so a
 * password or session token never crosses a network unencrypted. */
export function artexOrigin(value: unknown): URL {
  const url = typeof value === "string" && value.length <= 512 && URL.canParse(value.trim()) ? new URL(value.trim()) : null;
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password ||
    url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw new Error("Enter the ARTEX server address, such as http://127.0.0.1:8787, without a path or credentials.");
  }
  if (url.protocol === "http:" && !loopback.has(url.hostname)) {
    throw new Error("Use HTTPS for an ARTEX server on another machine. Plain HTTP is allowed only for localhost.");
  }
  return new URL(url.origin);
}

const record = (value: unknown): Fields => value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {};
const text = (value: unknown, limit = 2000) => typeof value === "string" ? value.slice(0, limit) : "";
const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
const id = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) ? String(value) : text(value, 40);

export function artexTask(value: unknown): ArtexTask {
  const task = record(value);
  const findings = record(task.findings);
  const taskId = id(task.id);
  if (!artexId.test(taskId)) throw new Error("ARTEX returned a task without a valid ID.");
  return {
    id: taskId, name: text(task.name, artexLimits.name), description: withoutRules(text(task.description, artexLimits.description)),
    goal: text(task.goal, artexLimits.goal), status: text(task.status, 40) || "unknown", mode: text(task.task_mode, 40) || "goal",
    paused: task.paused === true, queued: task.queued === true,
    goalsMet: count(task.goals_met), goalsTotal: count(task.goals_total), inFlight: count(task.in_flight),
    findings: { critical: count(findings.critical), high: count(findings.high), medium: count(findings.medium), low: count(findings.low) },
    createdAt: text(task.created_at, 64),
  };
}

export function artexFinding(value: unknown): ArtexFinding {
  const finding = record(value);
  const findingId = id(finding.finding_id), taskId = id(finding.task_id);
  return {
    id: id(finding.id), findingId: artexId.test(findingId) ? findingId : undefined, taskId: taskId || undefined,
    name: text(finding.name, 240) || text(finding.vulnclass, 120) || "Unnamed finding",
    severity: text(finding.severity, 20).toLowerCase(), status: text(finding.status, 40), vulnClass: text(finding.vulnclass, 120),
    summary: text(finding.summary, 4000), evidence: text(finding.evidence, 4000),
    verification: text(finding.verification_status, 40), time: text(finding.ts, 64),
  };
}

export function artexCoverage(value: unknown): ArtexCoverage {
  const coverage = record(value);
  const byType = (Array.isArray(coverage.by_type) ? coverage.by_type : []).slice(0, 50).map(row => {
    const entry = record(row), total = count(entry.total);
    return { type: text(entry.type, 60) || "other", total, tested: Math.min(count(entry.tested), total) };
  });
  const total = count(coverage.denominator), tested = Math.min(count(coverage.tested), total);
  const pct = typeof coverage.pct === "number" && Number.isFinite(coverage.pct) ? Math.max(0, Math.min(1, coverage.pct)) : undefined;
  return { enabled: coverage.enabled === true, total, tested, ratio: total ? pct ?? tested / total : undefined, byType };
}

function collapse(value: string, limit: number) {
  return value.replace(/\s+/g, " ").trim().slice(0, limit);
}

function graph(nodes: ArtexGraphNode[], rows: unknown[], from: string, to: string, rel?: string): ArtexGraph {
  const kept = nodes.slice(0, nodeLimit);
  const ids = new Set(kept.map(n => n.id));
  const edges: ArtexGraph["edges"] = [];
  for (const row of rows) {
    const edge = record(row), a = id(edge[from]), b = id(edge[to]);
    if (a === b || !ids.has(a) || !ids.has(b)) continue;
    edges.push(rel ? { from: a, to: b, rel: text(edge[rel], 40) || undefined } : { from: a, to: b });
    if (edges.length >= edgeLimit) break;
  }
  return { nodes: kept, edges, truncated: nodes.length > nodeLimit || edges.length >= edgeLimit };
}

/** /api/tasks/{id}/coverage-graph: asset containment, endpoint up to company. */
export function artexSurfaceGraph(value: unknown): ArtexGraph {
  const reply = record(value);
  const seen = new Set<string>();
  const nodes: ArtexGraphNode[] = [];
  for (const row of Array.isArray(reply.nodes) ? reply.nodes : []) {
    const node = record(row), key = text(node.key, 300);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const ip = text(node.ip, 64), port = count(node.port), status = count(node.status_code);
    nodes.push({
      id: key, kind: text(node.kind, 40) || "asset", label: collapse(text(node.label, 300) || key, 120),
      tested: node.tested === true, inScope: node.in_scope !== false,
      detail: [text(node.url, 400), ip && (port ? ip + ":" + port : ip), !ip && port ? "Port " + port : "",
        text(node.service_type, 60), text(node.app_name, 120), text(node.page_title, 160), status ? "HTTP " + status : ""].filter(Boolean),
    });
  }
  return graph(nodes, Array.isArray(reply.edges) ? reply.edges : [], "src", "dst");
}

// Exploration node payloads are JSON written by ARTEX's agents. Show a short
// label only; the text stays inert data.
function payloadText(payload: unknown) {
  const raw = text(payload, 20000);
  let fields: Fields = {};
  if (raw.trimStart().startsWith("{")) { try { fields = record(JSON.parse(raw)); } catch { /* Plain text. */ } }
  const pick = (...names: string[]) => names.map(n => fields[n]).find((v): v is string => typeof v === "string" && !!v.trim()) ?? "";
  return {
    label: collapse(pick("name", "title", "summary", "content", "goal", "description", "text", "statement") || (raw.startsWith("{") ? "" : raw), 140),
    summary: collapse(pick("summary", "content", "description", "evidence", "text"), 600),
    severity: collapse(pick("severity"), 20).toLowerCase(),
  };
}

/** /api/exploration/graph?task=: what the planner and workers tried. */
export function artexExplorationGraph(value: unknown): ArtexGraph {
  const reply = record(value);
  const seen = new Set<string>();
  const nodes: ArtexGraphNode[] = [];
  for (const row of Array.isArray(reply.nodes) ? reply.nodes : []) {
    const node = record(row), nodeId = id(node.id);
    if (!nodeId || seen.has(nodeId)) continue;
    seen.add(nodeId);
    const kind = text(node.type, 40) || "node", state = text(node.state, 40);
    if (state === "deleted") continue;
    const { label, summary, severity } = payloadText(node.payload);
    nodes.push({
      id: nodeId, kind, label: label || kind + " " + nodeId, state: state || undefined,
      detail: [severity && "Severity: " + severity, state && "State: " + state, text(node.origin, 40) && "Origin: " + text(node.origin, 40),
        node.inherited === true ? "Inherited from task " + text(node.source_task_id, 40) : "", summary !== label ? summary : ""].filter(Boolean),
    });
  }
  return graph(nodes, Array.isArray(reply.edges) ? reply.edges : [], "src", "dst", "rel");
}

function checkedId(value: unknown, label: string) {
  if (typeof value !== "string" || !artexId.test(value)) throw new Error("Invalid ARTEX " + label + ".");
  return value;
}

function field(value: unknown, label: string, limit: number, required: boolean) {
  const trimmed = typeof value === "string" ? value.trim() : value === undefined ? "" : null;
  if (trimmed === null || trimmed.length > limit || (required && !trimmed)) {
    throw new Error(required ? `Enter a ${label} of at most ${limit} characters.` : `The ${label} is limited to ${limit} characters.`);
  }
  return trimmed;
}

async function readBody(response: Response, limit = maxBody) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("The ARTEX response is larger than " + Math.round(limit / 1048576) + " MB.");
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks).toString("utf8");
}

/** ARTEX client. The session token is kept with the OS secure storage; a
 * password is sent once to obtain it and never saved. */
export class Artex {
  private readonly path: string;
  private readonly vault: Vault;
  private readonly confirm: Confirm;
  private readonly openExternal: (url: string) => Promise<void>;
  private saved: Saved | undefined;
  /** Whether Nullwright runs this ARTEX in Docker. */
  private readonly managed: () => boolean;

  constructor(folder: string, vault: Vault, confirm: Confirm, openExternal: (url: string) => Promise<void>, managed: () => boolean = () => false) {
    this.path = join(folder, "artex.json");
    this.managed = managed;
    this.vault = vault;
    this.confirm = confirm;
    this.openExternal = openExternal;
    try {
      const saved = record(JSON.parse(readFileSync(this.path, "utf8")));
      if (typeof saved.url === "string" && typeof saved.encrypted === "string") {
        this.saved = { url: artexOrigin(saved.url).origin, encrypted: saved.encrypted };
      }
    } catch { /* Missing or unreadable: not connected. */ }
  }

  private token() {
    if (!this.saved) throw new Error("Connect an ARTEX server first.");
    try { return this.vault.decryptString(Buffer.from(this.saved.encrypted, "base64")); }
    catch { throw new Error("Could not read the saved ARTEX session. Sign in again."); }
  }

  private persist(saved?: Saved) {
    try {
      if (saved) {
        writeFileSync(this.path + ".tmp", JSON.stringify(saved), { mode: 0o600 });
        renameSync(this.path + ".tmp", this.path);
      } else rmSync(this.path, { force: true });
    } catch { throw new Error("Could not save the ARTEX connection."); }
    this.saved = saved;
  }

  /** One request to the saved (or given) origin. Redirects are refused so a
   * bearer token can never be forwarded to another origin. */
  private async request(method: "GET" | "POST", path: string, options: { body?: Fields | undefined; origin?: string | undefined; token?: string | null | undefined; limit?: number | undefined } = {}) {
    const origin = options.origin ?? this.saved?.url;
    if (!origin) throw new Error("Connect an ARTEX server first.");
    const token = options.token === undefined ? this.token() : options.token;
    const headers: Record<string, string> = { Accept: "application/json, text/markdown" };
    if (token) headers.Authorization = "Bearer " + token;
    if (options.body) headers["Content-Type"] = "application/json";
    let response: Response;
    try {
      response = await fetch(new URL(path, origin), {
        method, headers, redirect: "error", signal: AbortSignal.timeout(20000),
        body: options.body ? JSON.stringify(options.body) : null,
      });
    } catch (err) {
      throw new Error((err as Error)?.name === "TimeoutError" ? "ARTEX did not respond within 20 seconds." :
        "Cannot reach ARTEX at " + origin + ". Check that the server is running.");
    }
    const body = await readBody(response, options.limit);
    if (response.status === 401) throw new Unauthorized("The ARTEX session expired or was revoked. Sign in again.");
    if (response.status < 200 || response.status > 299) {
      let reason = "";
      try { reason = text(record(JSON.parse(body)).error, 300); } catch { /* Not JSON. */ }
      throw new Error("ARTEX returned HTTP " + response.status + (reason ? ": " + reason : "."));
    }
    return { body, markdown: response.headers.get("content-type")?.startsWith("text/markdown") ?? false };
  }

  private async json(method: "GET" | "POST", path: string, body?: Fields, limit?: number): Promise<unknown> {
    const reply = await this.request(method, path, { body, limit });
    try { return JSON.parse(reply.body); }
    catch { throw new Error("ARTEX returned a response that is not JSON."); }
  }

  /** /api/health answers every caller, but returns the service fields only
   * when the bearer token is valid, so it doubles as a cheap session check. */
  private async health(origin?: string, token?: string) {
    const reply = await this.request("GET", "/api/health", { origin, token });
    let health: Fields;
    try { health = record(JSON.parse(reply.body)); }
    catch { throw new Error("The server at this address is not ARTEX."); }
    if (health.ok !== true) throw new Error("The server at this address is not ARTEX.");
    return { signedIn: health.service === "artex", version: text(health.version, 40) || undefined };
  }

  async status(): Promise<ArtexStatus> {
    return { ...await this.check(), managed: this.managed() };
  }

  private async check(): Promise<ArtexStatus> {
    if (!this.saved) return { configured: false, signedIn: false, detail: "Not connected." };
    const url = this.saved.url;
    try {
      const { signedIn, version } = await this.health();
      if (!signedIn) return { configured: true, url, signedIn, detail: "The ARTEX session expired or was revoked. Sign in again." };
      return { configured: true, url, signedIn, version, detail: "Connected" + (version ? " to ARTEX " + version : "") + "." };
    } catch (err) {
      // Unreachable is not expired: keep the session and let the user retry.
      return { configured: true, url, signedIn: false, unreachable: true, detail: (err as Error).message };
    }
  }

  async connect(address: string, credentials: ArtexSignIn): Promise<ArtexStatus> {
    const origin = artexOrigin(address).origin;
    if (!this.vault.isEncryptionAvailable()) throw new Error("Secure storage is unavailable, so the ARTEX session cannot be saved.");
    const given = record(credentials);
    let token: string;
    if (typeof given.token === "string") {
      token = given.token.trim();
    } else {
      const username = field(given.username, "username", 128, true);
      const password = typeof given.password === "string" && given.password.length <= 1024 ? given.password : "";
      if (!password) throw new Error("Enter the ARTEX password.");
      const reply = await this.request("POST", "/api/auth/login", { origin, token: null, body: { username, password } })
        .catch(err => { throw err instanceof Unauthorized ? new Error("Incorrect ARTEX username or password.") : err; });
      try { token = text(record(JSON.parse(reply.body)).token, 8192); }
      catch { throw new Error("ARTEX did not return a session token."); }
    }
    if (!/^[!-~]{16,8192}$/.test(token)) throw new Error("ARTEX did not return a valid session token.");
    // Check the token before saving it.
    if (!(await this.health(origin, token)).signedIn) throw new Error("ARTEX did not accept this session token.");
    // Revoke the session being replaced so it does not stay valid on the server.
    if (this.saved) await this.request("POST", "/api/auth/logout").catch(() => undefined);
    this.persist({ url: origin, encrypted: this.vault.encryptString(token).toString("base64") });
    return this.status();
  }

  async disconnect(): Promise<ArtexStatus> {
    if (this.saved) {
      // Revoke the server session when reachable; forget it locally either way.
      await this.request("POST", "/api/auth/logout").catch(() => undefined);
      this.persist(undefined);
    }
    return { configured: false, signedIn: false, managed: this.managed(), detail: "Not connected." };
  }

  /** The model ARTEX's agent uses. ARTEX never returns the key. */
  async model(): Promise<ArtexModel> {
    const reply = record(await this.json("GET", "/api/llm"));
    return { configured: reply.configured === true, provider: text(reply.provider, 40), model: text(reply.model, 200),
      baseUrl: text(reply.base_url, 500), keySet: reply.key_set === true };
  }

  /** Sets ARTEX's model. ARTEX checks the connection before saving it. */
  async setModel(draft: ArtexModelDraft): Promise<ArtexModel> {
    const given = record(draft);
    if (!artexModelProviders.includes(given.provider as never)) throw new Error("Choose a model provider.");
    const model = field(given.model, "model", 200, true);
    const baseUrl = field(given.baseUrl, "base URL", 500, false);
    if (baseUrl) {
      let url: URL;
      try { url = new URL(baseUrl); } catch { throw new Error("Enter the base URL as http:// or https://."); }
      if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Enter the base URL as http:// or https://.");
    }
    const apiKey = typeof given.apiKey === "string" ? given.apiKey.trim() : "";
    if (apiKey.length > 4096 || /\s/.test(apiKey)) throw new Error("The API key is not valid.");
    await this.request("POST", "/api/llm", { body: { provider: given.provider, model, base_url: baseUrl, api_key: apiKey } });
    return this.model();
  }

  async tasks(): Promise<{ tasks: ArtexTask[]; active: string }> {
    const reply = record(await this.json("GET", "/api/tasks"));
    if (!Array.isArray(reply.tasks)) throw new Error("ARTEX did not return a task list.");
    const tasks = reply.tasks.slice(0, 500).flatMap(row => { try { return [artexTask(row)]; } catch { return []; } });
    return { tasks, active: id(reply.active) };
  }

  async findings(taskId?: string): Promise<ArtexFinding[]> {
    const path = taskId === undefined ? "/api/exploration/findings" : "/api/exploration/findings?task=" + checkedId(taskId, "task ID");
    const reply = await this.json("GET", path);
    if (!Array.isArray(reply)) throw new Error("ARTEX did not return a finding list.");
    return reply.slice(0, 500).map(artexFinding);
  }

  async report(taskId: string): Promise<string> {
    const reply = await this.request("GET", "/api/report?task=" + checkedId(taskId, "task ID"));
    if (!reply.markdown || !reply.body.trim()) throw new Error("ARTEX did not return a Markdown report.");
    return reply.body;
  }

  async coverage(taskId: string): Promise<ArtexCoverage> {
    return artexCoverage(await this.json("GET", "/api/tasks/" + checkedId(taskId, "task ID") + "/coverage"));
  }

  async surface(taskId: string): Promise<ArtexGraph> {
    return artexSurfaceGraph(await this.json("GET", "/api/tasks/" + checkedId(taskId, "task ID") + "/coverage-graph", undefined, graphBody));
  }

  async exploration(taskId: string): Promise<ArtexGraph> {
    return artexExplorationGraph(await this.json("GET", "/api/exploration/graph?task=" + checkedId(taskId, "task ID"), undefined, graphBody));
  }

  async createTask(draft: ArtexTaskDraft): Promise<ArtexTask | undefined> {
    const given = record(draft);
    const name = field(given.name, "task name", artexLimits.name, false);
    // Room is kept for the artifact rules Nullwright appends, so the whole description stays within ARTEX's limit.
    const description = field(given.description, "target scope", artexLimits.description - artexArtifactRules.length - 2, true);
    const goal = field(given.goal, "goal", artexLimits.goal, true);
    if (!artexGoalReady(goal)) throw new Error("Make the goal at least " + artexGoalMinimum + " characters: name the target and what counts as success. ARTEX refuses shorter goals.");
    const mode = given.mode ?? "goal";
    if (!artexTaskModes.includes(mode as never)) throw new Error("Choose a goal or coverage task.");
    const profile = mode === "coverage" ? given.coverageProfile ?? "web_api" : undefined;
    if (profile !== undefined && !artexCoverageProfiles.includes(profile as never)) throw new Error("Choose a coverage profile.");
    const origin = this.saved?.url;
    if (!origin) throw new Error("Connect an ARTEX server first.");
    const confirmed = await this.confirm("Start an ARTEX penetration test?",
      "ARTEX at " + origin + " will run real security tools against this scope:\n\n" + description.slice(0, 600) +
      "\n\nGoal: " + goal.slice(0, 300) +
      "\n\nOnly test systems you own or are authorized to test. Turbo mode stays off and the target gate stays on, " +
      "so ARTEX asks for approvals in its web UI. Nullwright also tells ARTEX never to run code or files it gets from the target.", "Start test");
    if (!confirmed) return undefined;
    const body: Fields = { name, description: description + "\n\n" + artexArtifactRules, goal, task_mode: mode, turbo: false, target_gate: true };
    if (profile) body.coverage_profile = profile;
    return artexTask(await this.json("POST", "/api/tasks", body));
  }

  async retest(findingId: string, notes?: string): Promise<ArtexRetest | undefined> {
    const finding = checkedId(findingId, "finding ID");
    const extra = field(notes, "notes", artexLimits.notes, false);
    const origin = this.saved?.url;
    if (!origin) throw new Error("Connect an ARTEX server first.");
    const confirmed = await this.confirm("Retest this ARTEX finding?",
      "ARTEX at " + origin + " will start an independent retest session for finding " + finding +
      ", sending traffic to its target again. Only retest systems you are authorized to test.", "Start retest");
    if (!confirmed) return undefined;
    const reply = await this.request("POST", "/api/exploration/findings/" + finding + "/retests", { body: extra ? { notes: extra } : {} });
    let created = true;
    try { created = record(JSON.parse(reply.body)).created !== false; } catch { /* Started; the body is informational. */ }
    return created ? "started" : "running";
  }

  async open() {
    if (!this.saved) throw new Error("Connect an ARTEX server first.");
    await this.openExternal(artexOrigin(this.saved.url).href);
  }
}
