import { createHash } from "node:crypto";
import { PraxaApiError, type Approval, type Artifact, type Operation, type PraxaClient, type Site } from "@praxa/agent-sdk";
import { ApprovalSchema, ArtifactListPageSchema, ArtifactSchema, OperationSchema, SiteSchema } from "@praxa/agent-sdk/contracts";
import { z } from "zod";

const MAX_HTML_BYTES = 1024 * 1024;
const text = (max: number) => z.string().min(1).max(max).refine(value => !/[\x00-\x1f\x7f]/.test(value));
const id = text(200), key = text(256), fingerprint = text(200), revision = z.number().int().nonnegative();
const filename = text(200).refine(value => !/[\\/]/.test(value) && value.endsWith(".html") && value.trim() === value);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const slug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
const basicAction = z.enum(["publish", "update", "unpublish"]);
const requestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("upload"), html: z.string().min(1).max(220_000), filename, idempotencyKey: key }).strict(),
  z.object({ kind: z.literal("findUpload"), filename, sha256: digest, size: z.number().int().min(1).max(MAX_HTML_BYTES) }).strict(),
  z.object({ kind: z.literal("register"), artifactId: id, title: text(80).transform(value => value.trim()).refine(Boolean), slug, idempotencyKey: key }).strict(),
  z.object({ kind: z.literal("get"), siteId: id }).strict(),
  z.object({ kind: z.literal("find"), artifactId: id, slug }).strict(),
  z.object({ kind: z.literal("act"), siteId: id, action: basicAction, expectedRevision: revision, idempotencyKey: key, replacementArtifactId: id.optional() }).strict(),
  z.object({ kind: z.literal("observe"), siteId: id, idempotencyKey: key, operationId: id.optional(), reconcile: z.boolean().optional() }).strict(),
  z.object({ kind: z.literal("decide"), siteId: id, operationId: id, approvalId: id, decision: z.enum(["approve", "deny"]), expectedRevision: revision, actionFingerprint: fingerprint, snapshotFingerprint: fingerprint }).strict(),
]);
type Request = z.infer<typeof requestSchema>;
type UploadIdentity = { artifactId: string; sha256: string; size: number };
type Observation = { site: Site; operation: Operation | null; approval?: Approval };
export type SiteHostingError = { hostingError: { code: string; message: string; noEffect: boolean } };

class HostingError extends Error {
  constructor(readonly code: string, message: string, readonly noEffect = true) { super(message); }
}
const invalid = (code: string, message: string): never => { throw new HostingError(code, message); };
const record = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const uncertain = new Set<Operation["state"]>(["outcome_unknown", "needs_reconciliation"]);
const identity = (operation: Operation) => JSON.stringify([
  operation.id, operation.resource, operation.conversationId, operation.submissionId, operation.capability, operation.action,
  operation.idempotencyKey, operation.actionFingerprint, operation.snapshotFingerprint, operation.approvalId,
  operation.selectedAccountId, operation.accountRevision, operation.grantId, operation.humanIntent,
]);
const apiMessages: Readonly<Record<string, string>> = {
  sites_hosting_not_configured: "Public Site hosting is not configured for this workspace yet.",
  site_slug_reserved: "Choose another Site address.", site_slug_unavailable: "This Site address is already in use. Choose another address.",
  site_slug_conflict: "This Site address is already in use. Choose another address.",
  idempotency_conflict: "This saved request identity belongs to a different action. Check its original status.",
  site_already_published: "This Site is already published. Refresh its saved status.",
  site_hosting_authority_changed: "The public hostname changed. Refresh the saved Site before continuing.",
};

/** Uses the account-bound Agent API owner of Sites, artifacts, operations and approvals. */
export function createPraxaSites(options: { client: PraxaClient; productId: string; assertCurrent: () => void }) {
  const lifetime = new AbortController(), inFlight = new Set<string>();
  let closed = false;
  const guard = (signal: AbortSignal) => {
    options.assertCurrent();
    if (closed) throw new Error("The Sites workspace changed.");
    signal.throwIfAborted();
  };
  const read = async <T,>(work: () => Promise<T>, signal: AbortSignal): Promise<T> => {
    guard(signal);
    try { const value = await work(); guard(signal); return value; }
    catch (error) { guard(signal); throw error; }
  };
  const privateHtml = (raw: unknown, expectedId?: string): Artifact => {
    const artifact = ArtifactSchema.parse(raw);
    if ((expectedId !== undefined && artifact.id !== expectedId) || !id.safeParse(artifact.id).success
      || artifact.source !== "canonical" || artifact.purpose !== "private_file" || artifact.state !== "available"
      || artifact.conversationId !== undefined || artifact.submissionId !== undefined || artifact.operationId !== undefined
      || artifact.mediaType !== "text/html" || artifact.size < 1 || artifact.size > MAX_HTML_BYTES
      || !artifact.sha256 || !digest.safeParse(artifact.sha256.toLowerCase()).success) {
      invalid("site_artifact_mismatch", "The saved HTML does not match an available private Site file.");
    }
    return artifact;
  };
  const uploadIdentity = (artifact: Artifact): UploadIdentity => ({ artifactId: artifact.id, sha256: artifact.sha256!.toLowerCase(), size: artifact.size });
  const siteById = async (siteId: string, signal: AbortSignal): Promise<Site> => {
    const site = SiteSchema.parse(await read(() => options.client.sites.get(siteId, { signal }), signal));
    if (site.id !== siteId) invalid("site_identity_mismatch", "The saved Site identity changed.");
    return site;
  };
  const basicSite = (site: Site) => {
    if (site.domain || site.domainAccount) invalid("site_domain_connection_required", "Manage this Site with the exact account that owns its custom domain.");
  };
  const boundOperation = (raw: unknown, site: Site, expected: { operationId?: string; idempotencyKey?: string; action?: string; expectedRevision?: number }): Operation => {
    const operation = OperationSchema.parse(raw);
    if (operation.capability !== "sites" || !basicAction.safeParse(operation.action).success
      || operation.resource?.kind !== "site" || operation.resource.id !== site.id
      || operation.conversationId !== site.conversationId || operation.submissionId !== undefined
      || !operation.idempotencyKey || !key.safeParse(operation.idempotencyKey).success
      || (expected.operationId !== undefined && operation.id !== expected.operationId)
      || (expected.idempotencyKey !== undefined && operation.idempotencyKey !== expected.idempotencyKey)
      || (expected.action !== undefined && operation.action !== expected.action)
      || (expected.expectedRevision !== undefined && operation.resource.revision !== expected.expectedRevision)) {
      invalid("site_operation_mismatch", "This operation does not match the original Site request.");
    }
    return operation;
  };
  const basicOperation = (operation: Operation) => {
    if (operation.selectedAccountId !== undefined || operation.accountRevision !== undefined || operation.grantId !== undefined) {
      invalid("site_operation_account_required", "This saved action requires its original connected account or grant.");
    }
  };
  const boundApproval = (raw: unknown, operation: Operation): Approval => {
    const approval = ApprovalSchema.parse(raw), resource = record(approval.snapshot.resource), args = record(approval.snapshot.arguments);
    if (approval.productId !== options.productId || approval.operationId !== operation.id || approval.id !== operation.approvalId
      || approval.conversationId !== operation.conversationId || approval.submissionId !== operation.submissionId
      || approval.actionFingerprint !== operation.actionFingerprint || approval.snapshotFingerprint !== operation.snapshotFingerprint
      || approval.snapshot.capability !== "sites" || approval.snapshot.action !== operation.action
      || resource?.kind !== "site" || resource.id !== operation.resource?.id || resource.revision !== operation.resource?.revision
      || args?.siteId !== operation.resource?.id
      || approval.snapshot.selectedAccountId !== operation.selectedAccountId || approval.snapshot.accountRevision !== operation.accountRevision) {
      invalid("site_approval_mismatch", "The approval does not match the original Site action.");
    }
    return approval;
  };
  const approvalFor = async (operation: Operation, signal: AbortSignal): Promise<Approval | undefined> => operation.approvalId
    ? boundApproval(await read(() => options.client.approvals.get(operation.approvalId!, { signal }), signal), operation) : undefined;

  async function findUpload(request: Extract<Request, { kind: "findUpload" }>, signal: AbortSignal): Promise<UploadIdentity | null> {
    const matches = new Map<string, Artifact>(), cursors = new Set<string>();
    let cursor: string | undefined;
    for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
      const page = ArtifactListPageSchema.parse(await read(() => options.client.artifacts.list({ limit: 50, mediaType: "text/html", search: request.filename, ...(cursor ? { cursor } : {}) }, { signal }), signal));
      if (page.items.length > 50) invalid("site_upload_lookup_incomplete", "The saved upload lookup exceeded its bounded page.");
      for (const artifact of page.items) {
        if (artifact.name !== request.filename || artifact.size !== request.size || artifact.sha256?.toLowerCase() !== request.sha256
          || artifact.source !== "canonical" || artifact.purpose !== "private_file" || artifact.state !== "available"
          || artifact.conversationId || artifact.submissionId || artifact.operationId || artifact.mediaType !== "text/html") continue;
        matches.set(artifact.id, privateHtml(artifact));
      }
      if (matches.size > 1) invalid("site_upload_lookup_ambiguous", "More than one file matches this upload. Keep the original upload pending.");
      if (!page.nextCursor) {
        const found = matches.values().next().value as Artifact | undefined;
        if (!found) return null;
        const current = privateHtml(await read(() => options.client.artifacts.get(found.id, { signal }), signal), found.id);
        if (current.name !== request.filename || current.size !== request.size || current.sha256!.toLowerCase() !== request.sha256) invalid("site_artifact_mismatch", "The original saved upload changed.");
        return uploadIdentity(current);
      }
      if (cursors.has(page.nextCursor)) break;
      cursor = page.nextCursor; cursors.add(cursor);
    }
    return invalid("site_upload_lookup_incomplete", "The original upload could not be found within the saved file lookup. Keep the original upload pending.");
  }

  return {
    async dispatch(method: string, raw: unknown, callerSignal?: AbortSignal): Promise<{ handled: boolean; value?: Site | Operation | Observation | UploadIdentity | SiteHostingError | null }> {
      if (method !== "spacesSiteHosting") return { handled: false };
      const signal = callerSignal ? AbortSignal.any([lifetime.signal, callerSignal]) : lifetime.signal;
      guard(signal);
      let effectSent = false, effectReturned = false, lock: string | undefined, requestKind: Request["kind"] | undefined;
      const write = async <T,>(work: () => Promise<T>): Promise<T> => {
        guard(signal); effectSent = true;
        const value = await read(work, signal); effectReturned = true; return value;
      };
      try {
        const request = requestSchema.parse(raw);
        requestKind = request.kind;
        if (request.kind === "act" && (request.action === "update") !== (request.replacementArtifactId !== undefined)) invalid("invalid_site_request", "Choose replacement HTML only for an update.");
        const candidate = request.kind === "act" || request.kind === "decide" || (request.kind === "observe" && request.reconcile)
          ? `site:${request.siteId}` : request.kind === "upload" || request.kind === "register" ? `${request.kind}:${request.idempotencyKey}` : undefined;
        if (candidate) {
          if (inFlight.has(candidate)) throw new HostingError("site_request_pending", "The original Site request is still pending. Check its saved status.", false);
          inFlight.add(candidate); lock = candidate;
        }
        let value: Site | Operation | Observation | UploadIdentity | null;
        if (request.kind === "upload") {
          const bytes = Buffer.from(request.html, "utf8");
          if (bytes.byteLength > MAX_HTML_BYTES) invalid("site_html_too_large", "Site HTML must fit within 1 MiB.");
          const sha256 = createHash("sha256").update(bytes).digest("hex");
          const artifact = privateHtml(await write(() => options.client.artifacts.upload({ purpose: "private_file", filename: request.filename, mediaType: "text/html", data: bytes.toString("base64"), idempotencyKey: request.idempotencyKey }, { signal })));
          if (artifact.name !== request.filename || artifact.size !== bytes.byteLength || artifact.sha256!.toLowerCase() !== sha256) invalid("site_upload_mismatch", "The saved upload does not match the submitted HTML bytes.");
          value = uploadIdentity(artifact);
        } else if (request.kind === "findUpload") value = await findUpload(request, signal);
        else if (request.kind === "register") {
          const artifact = privateHtml(await read(() => options.client.artifacts.get(request.artifactId, { signal }), signal), request.artifactId);
          const site = SiteSchema.parse(await write(() => options.client.sites.create({ artifactId: artifact.id, title: request.title, slug: request.slug, idempotencyKey: request.idempotencyKey }, { signal })));
          if (site.artifactId !== artifact.id || site.artifactSha256 !== artifact.sha256!.toLowerCase() || site.title !== request.title || site.slug !== request.slug || site.conversationId !== undefined) invalid("site_registration_mismatch", "The saved Site does not match this HTML registration.");
          value = site;
        } else if (request.kind === "get") value = await siteById(request.siteId, signal);
        else if (request.kind === "find") {
          const rows = await read(() => options.client.sites.list({ signal }), signal);
          if (!Array.isArray(rows) || rows.length > 500) invalid("site_lookup_incomplete", "The saved Site lookup exceeded its bounded response.");
          const sites = rows.map(row => SiteSchema.parse(row));
          const matches = sites.filter(site => site.artifactId === request.artifactId && site.slug === request.slug && site.conversationId === undefined);
          if (matches.length > 1) invalid("site_lookup_ambiguous", "More than one Site matches the original registration.");
          value = matches[0] ?? null;
        } else {
          let site = await siteById(request.siteId, signal);
          if (request.kind === "act") {
            basicSite(site);
            if (site.revision !== request.expectedRevision) invalid("site_revision_conflict", "The Site changed. Refresh its current version before continuing.");
            if (request.replacementArtifactId) {
              const artifact = privateHtml(await read(() => options.client.artifacts.get(request.replacementArtifactId!, { signal }), signal), request.replacementArtifactId);
              if (site.conversationId !== undefined || artifact.id === site.artifactId) invalid("site_replacement_mismatch", "Choose a new private HTML file for this Site update.");
            }
            const operation = boundOperation(await write(() => options.client.sites.prepareAction(site.id, { action: request.action, expectedRevision: request.expectedRevision, idempotencyKey: request.idempotencyKey, ...(request.replacementArtifactId ? { replacementArtifactId: request.replacementArtifactId } : {}) }, { signal })), site, request);
            basicOperation(operation); value = operation;
          } else if (request.kind === "observe") {
            const original = request.operationId
              ? await read(() => options.client.operations.get(request.operationId!, { signal }), signal)
              : await read(() => options.client.operations.byKey(request.idempotencyKey, { signal }), signal);
            if (original === null) value = { site, operation: null };
            else {
              let operation = boundOperation(original, site, request);
              if (request.reconcile && uncertain.has(operation.state)) {
                basicSite(site); basicOperation(operation);
                const before = identity(operation);
                // The registered Sites reconciler observes the original effect; it never republishes.
                operation = boundOperation(await read(() => options.client.operations.reconcile(operation.id, { signal }), signal), site, request);
                if (identity(operation) !== before) invalid("site_operation_mismatch", "Reconciliation changed the original Site operation identity.");
              }
              const approval = await approvalFor(operation, signal);
              site = await siteById(site.id, signal);
              value = { site, operation, ...(approval ? { approval } : {}) };
            }
          } else {
            basicSite(site);
            const operation = boundOperation(await read(() => options.client.operations.get(request.operationId, { signal }), signal), site, { operationId: request.operationId });
            basicOperation(operation);
            const approval = boundApproval(await read(() => options.client.approvals.get(request.approvalId, { signal }), signal), operation);
            if (approval.id !== request.approvalId || approval.revision !== request.expectedRevision
              || approval.actionFingerprint !== request.actionFingerprint || approval.snapshotFingerprint !== request.snapshotFingerprint
              || approval.state !== "pending" || operation.state !== "waiting_for_approval" || Date.parse(approval.expiresAt) <= Date.now()) invalid("site_approval_changed", "The saved approval changed. Refresh its current review before deciding.");
            if (request.decision === "approve") {
              const args = record(approval.snapshot.arguments)!;
              if (site.revision !== operation.resource!.revision || args.artifactId !== site.artifactId || args.sha256 !== site.artifactSha256 || args.slug !== site.slug || args.title !== site.title) invalid("site_approval_changed", "The Site changed since this approval was prepared. Refresh its review.");
            }
            const decided = boundApproval(await write(() => options.client.approvals.decide(approval.id, { decision: request.decision, expectedRevision: approval.revision, actionFingerprint: approval.actionFingerprint, snapshotFingerprint: approval.snapshotFingerprint }, { signal })), operation);
            if (decided.state !== (request.decision === "approve" ? "approved" : "denied") || decided.revision !== approval.revision + 1) invalid("site_decision_unconfirmed", "Check the original approval to confirm its decision.");
            // Deciding already continues the exact approved action server-side. Never submit it again.
            const updated = boundOperation(await read(() => options.client.operations.get(operation.id, { signal }), signal), site, { operationId: operation.id, idempotencyKey: operation.idempotencyKey });
            if (identity(updated) !== identity(operation)) invalid("site_operation_mismatch", "The original Site operation identity changed after its decision.");
            site = await siteById(site.id, signal);
            value = { site, operation: updated, approval: decided };
          }
        }
        guard(signal); return { handled: true, value };
      } catch (error) {
        guard(signal);
        const api = error instanceof PraxaApiError ? error : undefined;
        const schemaError = error instanceof z.ZodError || (error instanceof Error && error.name === "ZodError");
        const apiNoEffect = Boolean(api && requestKind !== "decide" && ((api.status >= 400 && api.status < 500 && api.status !== 408
          && !["artifact_content_conflict", "artifact_unavailable", "invalid_api_response"].includes(api.code)) || api.code === "sites_hosting_not_configured"));
        const noEffect = !effectReturned && (error instanceof HostingError ? error.noEffect && !effectSent : api ? apiNoEffect : !effectSent);
        const code = error instanceof HostingError ? error.code : schemaError ? "invalid_site_request"
          : api && /^[a-z0-9_]{1,100}$/.test(api.code) ? api.code : "site_request_unconfirmed";
        const message = error instanceof HostingError ? error.message : schemaError
          ? effectReturned ? "The saved response could not be confirmed. Check the original request’s status." : "The Site request contains invalid or unsupported fields."
          : apiMessages[code] ?? (noEffect ? "The Site request was rejected before an effect. Refresh the saved Site and try again." : "The Site request could not be confirmed. Check the original request’s status before continuing.");
        return { handled: true, value: { hostingError: { code, message, noEffect } } };
      } finally { if (lock) inFlight.delete(lock); }
    },
    dispose() { closed = true; lifetime.abort(new Error("The Sites workspace changed.")); inFlight.clear(); },
  };
}
