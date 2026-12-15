import type { WorkspacePage } from "../../../../source/shared/workspace-content";

export interface SpacesHostedSite {
  readonly id: string; readonly revision: number; readonly title: string; readonly slug: string;
  readonly state: "draft" | "published" | "unpublished";
  readonly artifactId: string; readonly artifactSha256: string;
  readonly url?: string; readonly hostingVerifiedAt?: string; readonly operationId?: string;
}
export interface SpacesSiteHostingApproval {
  readonly id: string; readonly operationId: string; readonly revision: number;
  readonly actionFingerprint: string; readonly snapshotFingerprint: string;
  readonly summary: string; readonly expiresAt: string;
}
export type SpacesSitePublishAction = "publish" | "update" | "unpublish";
export interface SpacesSiteHostingAttempt {
  readonly key: string;
  readonly requested: SpacesSitePublishAction;
  readonly phase: "upload" | "register" | SpacesSitePublishAction;
  /** Saved before dispatch. A sent phase can only be observed, never resent. */
  readonly sent: boolean;
  readonly sourceHash: string; readonly sourceBytes: number; readonly filename: string;
  readonly artifactId?: string; readonly expectedRevision?: number;
  readonly operationId?: string; readonly operationState?: string;
  readonly approval?: SpacesSiteHostingApproval;
  readonly status: "working" | "continue" | "waiting_for_approval" | "outcome_unknown" | "completed" | "failed" | "cancelled";
  readonly error?: string;
}
export interface SpacesSiteHosting {
  readonly version: 1; readonly slug: string;
  readonly remote?: SpacesHostedSite;
  readonly attempt?: SpacesSiteHostingAttempt;
}

const object = (value: unknown): Record<string, unknown> | null => value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown, max = 512): value is string => typeof value === "string" && value.length > 0 && value.length <= max && !/[\u0000-\u001f]/.test(value);
const revision = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const slugValid = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value);
const actions = new Set(["publish", "update", "unpublish"]);
const terminal = new Set(["completed", "failed", "cancelled"]);
const states = new Set(["working", "continue", "waiting_for_approval", "outcome_unknown", ...terminal]);
const operationStates = new Set(["accepted", "running", "waiting_for_approval", "waiting_for_device", "waiting_for_provider", "needs_reconciliation", "outcome_unknown", ...terminal]);

function hostedSite(value: unknown): SpacesHostedSite {
  const row = object(value);
  if (!row || !text(row.id) || !revision(row.revision) || !text(row.title, 80) || !slugValid(row.slug)
    || !["draft", "published", "unpublished"].includes(String(row.state)) || !text(row.artifactId) || !hash(row.artifactSha256)
    || row.operationId !== undefined && !text(row.operationId)
    || row.hostingVerifiedAt !== undefined && (!text(row.hostingVerifiedAt) || !Number.isFinite(Date.parse(row.hostingVerifiedAt)))) throw new Error("The public host returned invalid site metadata.");
  if (row.url !== undefined) {
    if (typeof row.url !== "string" || row.url.length > 2048 || row.state !== "published" || !row.hostingVerifiedAt) throw new Error("The public site address is unconfirmed.");
    const url = new URL(row.url);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("The public site address is invalid.");
  }
  return { id: row.id, revision: row.revision, title: row.title, slug: row.slug, state: row.state as SpacesHostedSite["state"], artifactId: row.artifactId, artifactSha256: row.artifactSha256,
    ...(row.url ? { url: row.url as string } : {}), ...(row.hostingVerifiedAt ? { hostingVerifiedAt: row.hostingVerifiedAt as string } : {}), ...(row.operationId ? { operationId: row.operationId as string } : {}) };
}
function approval(value: unknown): SpacesSiteHostingApproval {
  const row = object(value);
  if (!row || !text(row.id) || !text(row.operationId) || !revision(row.revision) || !text(row.actionFingerprint, 200)
    || !text(row.snapshotFingerprint, 200) || typeof row.summary !== "string" || !row.summary || row.summary.length > 4000
    || !text(row.expiresAt) || !Number.isFinite(Date.parse(row.expiresAt))) throw new Error("The publication approval is invalid.");
  return { id: row.id, operationId: row.operationId, revision: row.revision, actionFingerprint: row.actionFingerprint,
    snapshotFingerprint: row.snapshotFingerprint, summary: row.summary, expiresAt: row.expiresAt };
}
export function readSpacesSiteHosting(value: unknown): SpacesSiteHosting | null {
  try {
    const row = object(value);
    if (!row || row.version !== 1 || !slugValid(row.slug)) return null;
    const remote = row.remote === undefined ? undefined : hostedSite(row.remote);
    if (remote && remote.slug !== row.slug) return null;
    const raw = row.attempt === undefined ? undefined : object(row.attempt);
    if (row.attempt !== undefined && (!raw || !text(raw.key, 200) || !actions.has(String(raw.requested))
      || !new Set(["upload", "register", ...actions]).has(String(raw.phase)) || typeof raw.sent !== "boolean"
      || !hash(raw.sourceHash) || !Number.isSafeInteger(raw.sourceBytes) || Number(raw.sourceBytes) < 1 || Number(raw.sourceBytes) > 1_048_576
      || !text(raw.filename, 255) || !states.has(String(raw.status)) || raw.artifactId !== undefined && !text(raw.artifactId)
      || raw.expectedRevision !== undefined && !revision(raw.expectedRevision) || raw.operationId !== undefined && !text(raw.operationId)
      || raw.operationState !== undefined && !operationStates.has(String(raw.operationState))
      || raw.error !== undefined && (typeof raw.error !== "string" || raw.error.length > 2000))) return null;
    const attempt = raw ? { ...raw, ...(raw.approval ? { approval: approval(raw.approval) } : {}) } as unknown as SpacesSiteHostingAttempt : undefined;
    return { version: 1, slug: row.slug, ...(remote ? { remote } : {}), ...(attempt ? { attempt } : {}) };
  } catch { return null; }
}

export function spacesSiteSlug(title: string, key: string): string {
  const base = title.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48).replace(/-$/, "") || "site";
  const suffix = key.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 8) || "new";
  return `${base}-${suffix}`;
}
export function hostingWorkPending(hosting?: SpacesSiteHosting): boolean {
  return Boolean(hosting?.attempt && !terminal.has(hosting.attempt.status));
}

class HostingFailure extends Error {
  constructor(message: string, readonly noEffect: boolean, readonly requestKind?: string) { super(message); }
}
interface HostingDocument { readonly html: string; readonly requestKey: string; readonly hosting?: SpacesSiteHosting }
interface HostingOptions {
  readonly read: (pageId: string) => HostingDocument;
  readonly page: (pageId: string) => WorkspacePage;
  readonly write: (pageId: string, hosting: SpacesSiteHosting) => Promise<WorkspacePage>;
  readonly call: (request: Record<string, unknown>) => Promise<unknown>;
  readonly fence: () => void;
}

/** The native API owns hosting. This journal retains each exact client intent across lost replies. */
export function createSpacesSiteHosting(options: HostingOptions) {
  const read = (id: string): SpacesSiteHosting => { const value = options.read(id).hosting; if (!value) throw new Error("This site has no saved publication."); return value; };
  const save = (id: string, value: SpacesSiteHosting) => options.write(id, value);
  const request = async (input: Record<string, unknown>) => {
    const result = await options.call(input);
    const failure = object(object(result)?.hostingError);
    if (failure) throw new HostingFailure(typeof failure.message === "string" ? failure.message.slice(0, 2000) : "The publication could not be confirmed.", failure.noEffect === true, String(input.kind));
    return result;
  };
  const digest = async (html: string) => {
    const bytes = new TextEncoder().encode(html);
    if (!bytes.length || bytes.length > 1_048_576) throw new Error("The saved site is too large to publish.");
    const value = await crypto.subtle.digest("SHA-256", bytes); options.fence();
    return { sourceHash: [...new Uint8Array(value)].map(byte => byte.toString(16).padStart(2, "0")).join(""), sourceBytes: bytes.length };
  };
  async function failed(id: string, error: unknown): Promise<WorkspacePage> {
    options.fence();
    const host = read(id), attempt = host.attempt;
    if (!attempt) throw error;
    // A rejected observation says nothing about the original write's effect.
    const rejectedWrite = error instanceof HostingFailure && error.noEffect && (!error.requestKind || ["upload", "register", "act"].includes(error.requestKind));
    return save(id, { ...host, attempt: { ...attempt, status: rejectedWrite ? "failed" : "outcome_unknown",
      error: (error instanceof Error ? error.message : String(error)).slice(0, 2000) } });
  }
  function sameRemote(host: SpacesSiteHosting, raw: unknown): SpacesHostedSite {
    const remote = hostedSite(raw);
    if (remote.slug !== host.slug || host.remote && host.remote.id !== remote.id) throw new Error("The public host returned a different site.");
    return remote;
  }
  async function consume(id: string, value: unknown): Promise<WorkspacePage> {
    const host = read(id), attempt = host.attempt!;
    const result = object(value);
    if (!result) throw new Error("The publication result is invalid.");
    const remote = sameRemote(host, result.site), operation = object(result.operation);
    if (!operation) return save(id, { ...host, remote, attempt: { ...attempt, status: "outcome_unknown", error: "The original publication has no confirmed receipt yet. Check again before another attempt." } });
    const resource = object(operation.resource);
    if (!text(operation.id) || operation.capability !== "sites" || operation.action !== attempt.phase
      || resource?.kind !== "site" || resource.id !== remote.id || resource.revision !== attempt.expectedRevision
      || operation.idempotencyKey !== `${attempt.key}:${attempt.phase}` || attempt.operationId && operation.id !== attempt.operationId
      || !operationStates.has(String(operation.state))) throw new Error("The operation does not match this site's saved publication request.");
    let next: SpacesSiteHostingAttempt = { ...attempt, operationId: operation.id, operationState: String(operation.state), approval: undefined, error: undefined };
    if (operation.state === "completed") {
      if (attempt.phase === "unpublish" ? remote.state !== "unpublished" : remote.artifactSha256 !== attempt.sourceHash) throw new Error("The host has not confirmed the requested site version.");
      if (attempt.phase === "update" && attempt.requested === "publish" && remote.state !== "published") {
        next = { ...next, phase: "publish", sent: false, expectedRevision: remote.revision, operationId: undefined, operationState: undefined, status: "continue" };
      } else {
        if (attempt.phase === "publish" && (!remote.url || remote.state !== "published")) throw new Error("The published address is not confirmed yet.");
        next = { ...next, status: "completed" };
      }
    } else if (terminal.has(String(operation.state))) {
      const detail = object(operation.result);
      next = { ...next, status: operation.state === "cancelled" ? "cancelled" : "failed", error: typeof detail?.message === "string" ? detail.message.slice(0, 2000) : "The host did not complete this publication." };
    } else if (operation.state === "waiting_for_approval") {
      const review = approval(result.approval);
      if (review.operationId !== operation.id || review.id !== operation.approvalId || review.actionFingerprint !== operation.actionFingerprint
        || review.snapshotFingerprint !== operation.snapshotFingerprint) throw new Error("The approval does not match the publication operation.");
      next = { ...next, status: "waiting_for_approval", approval: review };
    } else next = { ...next, status: ["outcome_unknown", "needs_reconciliation"].includes(String(operation.state)) ? "outcome_unknown" : "working" };
    return save(id, { ...host, remote, attempt: next });
  }
  async function observe(id: string, reconcile = false): Promise<WorkspacePage> {
    const host = read(id), attempt = host.attempt!;
    return consume(id, await request({ kind: "observe", siteId: host.remote!.id, idempotencyKey: `${attempt.key}:${attempt.phase}`,
      ...(attempt.operationId ? { operationId: attempt.operationId } : {}), reconcile }));
  }
  async function uploaded(id: string, value: unknown): Promise<WorkspacePage> {
    const host = read(id), attempt = host.attempt!, result = object(value);
    if (!result || !text(result.artifactId) || result.sha256 !== attempt.sourceHash || result.size !== attempt.sourceBytes) throw new Error("The host did not save the exact site HTML.");
    return save(id, { ...host, attempt: { ...attempt, artifactId: result.artifactId, phase: host.remote ? "update" : "register",
      ...(host.remote ? { expectedRevision: host.remote.revision } : {}), sent: false, status: "continue", error: undefined } });
  }
  async function registered(id: string, value: unknown): Promise<WorkspacePage> {
    const host = read(id), attempt = host.attempt!, remote = sameRemote(host, value);
    if (remote.artifactId !== attempt.artifactId || remote.artifactSha256 !== attempt.sourceHash || remote.state !== "draft") throw new Error("The registered site does not match the saved HTML.");
    return save(id, { ...host, remote, attempt: { ...attempt, phase: "publish", expectedRevision: remote.revision, sent: false, status: "continue", error: undefined } });
  }
  async function execute(id: string): Promise<WorkspacePage> {
    try {
      // A publish is at most upload, register/update, publish. The persisted phase
      // advances only after each exact response has been validated and saved.
      for (let step = 0; step < 4; step++) {
        const host = read(id), attempt = host.attempt!;
        if (attempt.sent || terminal.has(attempt.status)) return options.page(id);
        if (attempt.phase === "upload") {
          const body = options.read(id).html, current = await digest(body);
          if (current.sourceHash !== attempt.sourceHash) throw new HostingFailure("The source changed before publication. Start again from its saved version.", true);
          await save(id, { ...host, attempt: { ...attempt, sent: true, status: "working", error: undefined } });
          await uploaded(id, await request({ kind: "upload", html: body, filename: attempt.filename, idempotencyKey: `${attempt.key}:html` }));
        } else if (attempt.phase === "register") {
          await save(id, { ...host, attempt: { ...attempt, sent: true, status: "working", error: undefined } });
          await registered(id, await request({ kind: "register", artifactId: attempt.artifactId, title: options.page(id).title.slice(0, 80), slug: host.slug, idempotencyKey: `${attempt.key}:site` }));
        } else {
          if (!host.remote || !attempt.expectedRevision) throw new HostingFailure("Refresh the saved public site before publishing.", true);
          await save(id, { ...host, attempt: { ...attempt, sent: true, status: "working", error: undefined } });
          const op = object(await request({ kind: "act", siteId: host.remote.id, action: attempt.phase, expectedRevision: attempt.expectedRevision,
            idempotencyKey: `${attempt.key}:${attempt.phase}`, ...(attempt.phase === "update" ? { replacementArtifactId: attempt.artifactId } : {}) }));
          if (!op || !text(op.id)) throw new Error("The publication returned no operation identity.");
          await save(id, { ...read(id), attempt: { ...read(id).attempt!, operationId: op.id } });
          await observe(id);
          if (read(id).attempt!.status !== "continue") return options.page(id);
        }
      }
      throw new Error("The publication did not finish its saved steps.");
    } catch (error) { return failed(id, error); }
  }
  return {
    async start(id: string, requested: SpacesSitePublishAction, chosenSlug?: string): Promise<WorkspacePage> {
      const document = options.read(id);
      if (hostingWorkPending(document.hosting)) throw new Error("Check or finish the current publication before starting another.");
      let remote = document.hosting?.remote;
      if (remote) remote = sameRemote(document.hosting!, await request({ kind: "get", siteId: remote.id }));
      if (remote?.operationId) throw new Error("This public site has an unfinished operation. Finish that original operation first.");
      if (requested === "unpublish" && !remote) throw new Error("This site has not been published.");
      const slug = remote?.slug ?? chosenSlug?.trim() ?? document.hosting?.slug ?? spacesSiteSlug(options.page(id).title, document.requestKey);
      if (!slugValid(slug)) throw new Error("Use 1–63 lowercase letters, numbers, or hyphens for the site address.");
      const source = await digest(document.html);
      if (requested === "publish" && remote?.state === "published" && remote.artifactSha256 !== source.sourceHash) requested = "update";
      if (requested === "unpublish" && remote?.state === "unpublished" || requested !== "unpublish" && remote?.state === "published" && remote.artifactSha256 === source.sourceHash) {
        return save(id, { version: 1, slug, remote, ...(document.hosting?.attempt ? { attempt: document.hosting.attempt } : {}) });
      }
      const key = crypto.randomUUID();
      const phase = requested === "unpublish" ? "unpublish" : remote?.artifactSha256 === source.sourceHash ? "publish" : "upload";
      await save(id, { version: 1, slug, ...(remote ? { remote } : {}), attempt: { key, requested, phase, sent: false, ...source,
        filename: `spaces-${key}.html`, status: "continue", ...(remote ? { expectedRevision: remote.revision } : {}) } });
      return execute(id);
    },
    async refresh(id: string): Promise<WorkspacePage> {
      const host = read(id), attempt = host.attempt;
      if (!attempt || terminal.has(attempt.status)) {
        if (!host.remote) return options.page(id);
        return save(id, { ...host, remote: sameRemote(host, await request({ kind: "get", siteId: host.remote.id })) });
      }
      if (!attempt.sent) return save(id, { ...host, attempt: { ...attempt, status: "continue", error: undefined } });
      try {
        if (attempt.phase === "upload") {
          const result = await request({ kind: "findUpload", filename: attempt.filename, sha256: attempt.sourceHash, size: attempt.sourceBytes });
          if (result) return uploaded(id, result);
        } else if (attempt.phase === "register") {
          const result = await request({ kind: "find", artifactId: attempt.artifactId, slug: host.slug });
          if (result) return registered(id, result);
        } else return observe(id, true);
        return save(id, { ...host, attempt: { ...attempt, status: "outcome_unknown", error: "The original request is still unconfirmed. No new publication was sent." } });
      } catch (error) { return failed(id, error); }
    },
    async continue(id: string): Promise<WorkspacePage> {
      const attempt = read(id).attempt;
      if (!attempt || attempt.sent || attempt.status !== "continue") throw new Error("Check the original publication before continuing.");
      return execute(id);
    },
    async decide(id: string, decision: "approve" | "deny"): Promise<WorkspacePage> {
      const host = read(id), attempt = host.attempt, review = attempt?.approval;
      if (!attempt || attempt.status !== "waiting_for_approval" || !review || !host.remote || review.operationId !== attempt.operationId) throw new Error("Refresh the publication approval before deciding.");
      if (Date.parse(review.expiresAt) <= Date.now()) throw new Error("This publication approval expired. Check the original operation.");
      try {
        await save(id, { ...host, attempt: { ...attempt, status: "working", error: undefined } });
        await consume(id, await request({ kind: "decide", siteId: host.remote.id, operationId: attempt.operationId,
          approvalId: review.id, decision, expectedRevision: review.revision, actionFingerprint: review.actionFingerprint, snapshotFingerprint: review.snapshotFingerprint }));
        return read(id).attempt?.status === "continue" && decision === "approve" ? execute(id) : options.page(id);
      } catch (error) { return failed(id, error); }
    },
  };
}
