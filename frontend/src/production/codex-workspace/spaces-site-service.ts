import { WORKSPACE_CONTENT_LIMITS, type WorkspacePage, type WorkspacePageDraft } from "../../../../source/shared/workspace-content";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import { workspaceArtifactsFromEntries, type WorkspaceArtifact, type WorkspaceFilesProvider } from "./workspace-files";
import { createSpacesSiteHosting, hostingWorkPending, readSpacesSiteHosting, type SpacesSiteHosting } from "./spaces-site-hosting";

export type SpacesSiteStatus = "pending" | "generating" | "ready" | "outcome_unknown" | "failed";
export interface SpacesSiteDocument {
  readonly version: 1;
  readonly status: SpacesSiteStatus;
  readonly prompt: string;
  readonly requestKey: string;
  readonly createdAt: number;
  readonly agentId?: string;
  readonly submissionId?: string;
  readonly nativeSubmissionId?: string;
  readonly echoEntryId?: string;
  readonly artifactId?: string;
  readonly artifactPath?: string;
  readonly error?: string;
  readonly editedAt?: number;
  readonly hosting?: SpacesSiteHosting;
  readonly html: string;
}

export interface SpacesSiteSubmission {
  readonly title: string;
  readonly prompt: string;
  readonly requestKey: string;
  /** Persist the chat identity before the existing send journal admits a message. */
  readonly onChatCreated: (agentId: string) => Promise<void>;
}

export interface SpacesSiteServiceOptions {
  readonly accountKey: string;
  /** Native lifecycle scope; the send journal account slot above is a different identity. */
  readonly hostingAccountScope?: string;
  readonly client: Pick<ProductionCoordinatorClient, "call">;
  readonly assertCurrent: () => void;
  readonly workspace: {
    pagesFor(): readonly WorkspacePage[];
    createPage(draft: Partial<WorkspacePageDraft>): Promise<WorkspacePage>;
    updatePage(id: string, patch: Partial<WorkspacePageDraft>): Promise<WorkspacePage>;
  };
  readonly submitSite: (input: SpacesSiteSubmission) => Promise<{
    readonly agentId: string;
    readonly nonce: string;
    readonly submissionId?: string;
    readonly nativeSubmissionId?: string;
  }>;
  readonly artifactProviderFor: (agentId: string) => WorkspaceFilesProvider;
}

export interface SpacesSiteService {
  create(title: string, prompt: string): Promise<WorkspacePage>;
  /** Reads the existing request only. It never sends another generation. */
  check(page: WorkspacePage): Promise<WorkspacePage>;
  saveSource(page: WorkspacePage, html: string): Promise<WorkspacePage>;
  publish(page: WorkspacePage, slug?: string): Promise<WorkspacePage>;
  updatePublished(page: WorkspacePage): Promise<WorkspacePage>;
  unpublish(page: WorkspacePage): Promise<WorkspacePage>;
  refreshHosting(page: WorkspacePage): Promise<WorkspacePage>;
  continueHosting(page: WorkspacePage): Promise<WorkspacePage>;
  decideHosting(page: WorkspacePage, decision: "approve" | "deny"): Promise<WorkspacePage>;
  dispose(): void;
}

export const SPACES_SITE_HTML_LIMIT = 220_000;
const PREFIX = "<!-- praxa-spaces-site:v1 ";
const HEADER_END = " -->\n\n";
const STATUSES = new Set<SpacesSiteStatus>(["pending", "generating", "ready", "outcome_unknown", "failed"]);
const TRANSCRIPT_LIMIT = 200;
const ARTIFACT_PAGES_LIMIT = 10;
const TEXT_CANDIDATES_LIMIT = 16;

function record(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 512 && !/[\u0000-\u001f]/.test(value);
}
function stamp(value: unknown): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0; }
function message(error: unknown): string { return (error instanceof Error ? error.message : String(error)).slice(0, 2_000); }

/** Versioned Markdown keeps generated sites compatible with the existing native page store. */
export function serializeSpacesSite(site: SpacesSiteDocument): string {
  if (site.html.length > SPACES_SITE_HTML_LIMIT) throw new Error("This site exceeds the editable HTML limit.");
  const { html, ...metadata } = site;
  const json = JSON.stringify(metadata).replace(/[<>]/g, character => character === "<" ? "\\u003c" : "\\u003e");
  const longest = (html.match(/`+/g) ?? []).reduce((length, run) => Math.max(length, run.length), 2);
  const fence = "`".repeat(longest + 1);
  const markdown = `${PREFIX}${json}${HEADER_END}${fence}html\n${html}\n${fence}`;
  if (markdown.length > WORKSPACE_CONTENT_LIMITS.markdownCharacters) throw new Error("This site exceeds the local page content limit.");
  return markdown;
}

export function readSpacesSite(page: WorkspacePage): SpacesSiteDocument | null {
  if (page.kind !== "site" || !page.markdown.startsWith(PREFIX)) return null;
  const end = page.markdown.indexOf(HEADER_END, PREFIX.length);
  if (end < 0 || end > 100_000) return null;
  try {
    const value = record(JSON.parse(page.markdown.slice(PREFIX.length, end)));
    if (!value || value.version !== 1 || !STATUSES.has(value.status as SpacesSiteStatus)
      || typeof value.prompt !== "string" || value.prompt.length > 8_000 || !identifier(value.requestKey) || !stamp(value.createdAt)) return null;
    for (const key of ["agentId", "submissionId", "nativeSubmissionId", "echoEntryId", "artifactId", "artifactPath"]) {
      if (value[key] !== undefined && !identifier(value[key])) return null;
    }
    if (value.error !== undefined && (typeof value.error !== "string" || value.error.length > 2_000)
      || value.editedAt !== undefined && !stamp(value.editedAt)) return null;
    const hosting = value.hosting === undefined ? undefined : readSpacesSiteHosting(value.hosting);
    if (hosting === null) return null;
    const body = page.markdown.slice(end + HEADER_END.length);
    const opening = /^(`{3,})html\n/.exec(body);
    if (!opening || !body.endsWith(`\n${opening[1]}`)) return null;
    const html = body.slice(opening[0].length, -(opening[1]!.length + 1));
    if (html.length > SPACES_SITE_HTML_LIMIT) return null;
    return { version: 1, status: value.status as SpacesSiteStatus, prompt: value.prompt, requestKey: value.requestKey, createdAt: value.createdAt,
      ...Object.fromEntries(["agentId", "submissionId", "nativeSubmissionId", "echoEntryId", "artifactId", "artifactPath", "error", "editedAt"].filter(key => value[key] !== undefined).map(key => [key, value[key]])), ...(hosting ? { hosting } : {}), html };
  } catch { return null; }
}

export function isSpacesSitePage(page: WorkspacePage): boolean { return readSpacesSite(page) !== null; }

function unsupported(error: unknown): boolean {
  const value = record(error);
  return ["METHOD_NOT_FOUND", "UNSUPPORTED_METHOD", "NOT_IMPLEMENTED"].includes(String(value?.code ?? ""))
    || /(?:unknown|unsupported|unrecognized) (?:method|command)|method .{0,80}(?:not found|not implemented)/i.test(message(error));
}
function isHtmlArtifact(artifact: WorkspaceArtifact): boolean {
  const type = artifact.mimeType?.split(";", 1)[0]?.trim().toLowerCase();
  return artifact.kind === "file" && (type === "text/html" || type === "application/xhtml+xml" || /\.html?$/i.test(artifact.name));
}
function isTextArtifact(artifact: WorkspaceArtifact): boolean {
  const type = artifact.mimeType?.split(";", 1)[0]?.trim().toLowerCase();
  return artifact.kind === "file" && (type === "text/plain" || /\.txt$/i.test(artifact.name));
}
function isHtmlDocument(text: string): boolean {
  const document = text.replace(/^\uFEFF/, "").trim().replace(/^(?:<!--[\s\S]*?-->\s*)+/, "");
  return /^(?:<!doctype\s+html(?:\s[^>]*)?>\s*)?<html(?:\s[^>]*)?>/i.test(document) && /<\/html>\s*$/i.test(document);
}
interface SiteOutput { readonly artifact: WorkspaceArtifact; readonly html: string }
function sourceHtml(text: string): string {
  if (!text.trim() || text.length > SPACES_SITE_HTML_LIMIT) throw new Error("The saved HTML is empty or exceeds the editable site limit.");
  if (!/<(?:!doctype\s+html|html|head|body|main|div|section|style|script|h[1-6])\b/i.test(text)) throw new Error("The saved file does not contain an HTML site.");
  return text;
}

export function createSpacesSiteService(options: SpacesSiteServiceOptions): SpacesSiteService {
  let disposed = false;
  const controller = new AbortController();
  const operations = new Map<string, Promise<WorkspacePage>>();
  const fence = () => { if (disposed) throw new Error("This Spaces account is no longer open."); options.assertCurrent(); };
  const currentPage = (id: string) => {
    fence();
    const page = options.workspace.pagesFor().find(item => item.id === id);
    if (!page || page.trashedAt != null || !readSpacesSite(page)) throw new Error("This saved site is no longer available.");
    return page;
  };
  const read = (id: string) => readSpacesSite(currentPage(id))!;
  const write = async (id: string, site: SpacesSiteDocument): Promise<WorkspacePage> => {
    const latest = read(id);
    if (latest.requestKey !== site.requestKey) throw new Error("This site's generation changed. Open it again.");
    const page = await options.workspace.updatePage(id, { markdown: serializeSpacesSite(site),
      ...(site.hosting ? { url: site.hosting.remote?.state === "published" ? site.hosting.remote.url ?? "" : "" } : {}) });
    fence(); return page;
  };
  const exclusive = (id: string, work: () => Promise<WorkspacePage>): Promise<WorkspacePage> => {
    const existing = operations.get(id);
    if (existing) return existing;
    const pending = work().finally(() => { if (operations.get(id) === pending) operations.delete(id); });
    operations.set(id, pending); return pending;
  };
  const call = async (method: string, args: Record<string, unknown>): Promise<unknown> => {
    fence(); const result = await options.client.call(method, args, { signal: controller.signal }); fence(); return result;
  };
  const hosting = createSpacesSiteHosting({ read, page: currentPage, fence,
    write: (id, publication) => write(id, { ...read(id), hosting: publication }),
    call: request => {
      if (!options.hostingAccountScope) throw new Error("Connect this Spaces account before publishing a site.");
      return call("spacesSiteHosting", { ...request, accountScope: options.hostingAccountScope });
    },
  });
  const hostAction = (page: WorkspacePage, work: () => Promise<WorkspacePage>) => {
    fence();
    if (!options.hostingAccountScope) return Promise.reject(new Error("Connect this Spaces account before publishing a site."));
    if (operations.has(page.id)) return Promise.reject(new Error("Wait for the current site action before changing its publication."));
    const site = read(page.id);
    if (site.status !== "ready" || !site.html.trim()) return Promise.reject(new Error("Wait for the saved site before publishing."));
    return exclusive(page.id, work);
  };
  async function admission(site: SpacesSiteDocument): Promise<SpacesSiteDocument> {
    if (!site.agentId) return { ...site, status: "outcome_unknown", error: "Chat creation could not be confirmed. Open your chats to inspect the original request." };
    const result = record(await call("promptAcceptanceStatus", { accountSlot: options.accountKey, agentId: site.agentId, clientNonce: site.requestKey }));
    if (result?.outcome === "unknown-durability" || result?.outcome === "not-found") return { ...site, status: "outcome_unknown", error: "Delivery is unconfirmed. Check this existing request again; it has not been sent again." };
    const found = record(result?.record);
    if (result?.outcome !== "found" || !found || found.accountSlot !== options.accountKey || found.agentId !== site.agentId || found.clientNonce !== site.requestKey) throw new Error("The delivery result does not match this site's original request.");
    if (found.status === "rejected") return { ...site, status: "failed", error: "The site request was not accepted. Open its chat for details." };
    if (found.status !== "accepted" && found.status !== "pending") throw new Error("The site request returned an invalid delivery state.");
    const receipt = record(found.receipt);
    const submissionId = identifier(found.submissionId) ? found.submissionId : identifier(receipt?.logicalSubmissionId) ? receipt.logicalSubmissionId : site.submissionId;
    const nativeSubmissionId = identifier(receipt?.submissionId) ? receipt.submissionId : site.nativeSubmissionId;
    if (site.submissionId && submissionId && site.submissionId !== submissionId
      || site.nativeSubmissionId && nativeSubmissionId && site.nativeSubmissionId !== nativeSubmissionId) throw new Error("This site's saved submission identity changed.");
    return { ...site, status: found.status === "accepted" ? "generating" : "pending", error: undefined,
      ...(submissionId ? { submissionId } : {}), ...(nativeSubmissionId ? { nativeSubmissionId } : {}),
      ...(identifier(found.echoEntryId) ? { echoEntryId: found.echoEntryId } : {}) };
  }
  async function readArtifact(artifact: WorkspaceArtifact, provider: WorkspaceFilesProvider): Promise<SiteOutput | null> {
    const result = await provider.readText(artifact.path); fence();
    const textCandidate = !isHtmlArtifact(artifact);
    if (result?.kind !== "text" || result.truncated) {
      if (textCandidate) return null;
      throw new Error("The saved site could not be read in full. Open its source chat to inspect the file.");
    }
    // Some artifact stores normalize HTML attachments to .txt. Accept only a
    // whole HTML document, never prose mentioning tags or a Markdown code block.
    if (textCandidate && !isHtmlDocument(result.text)) return null;
    return { artifact, html: sourceHtml(result.text) };
  }
  async function canonicalArtifact(site: SpacesSiteDocument, provider: WorkspaceFilesProvider): Promise<SiteOutput | null | undefined> {
    if (!provider.listArtifacts) return undefined;
    const ids = new Set([site.submissionId, site.nativeSubmissionId].filter((id): id is string => Boolean(id)));
    let cursor: string | undefined;
    let textCandidates = 0;
    const seen = new Set<string>();
    for (let index = 0; index < ARTIFACT_PAGES_LIMIT; index++) {
      let page;
      try { page = await provider.listArtifacts(cursor); fence(); }
      catch (error) { if (index === 0 && unsupported(error)) return undefined; throw error; }
      if (!Array.isArray(page.items) || page.items.length > 50) throw new Error("The site returned an invalid artifact page.");
      const matches = page.items.filter(item => item.agentId === site.agentId && ids.has(item.entryId)
        && /^praxa-artifact:[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(item.path) && item.path === `praxa-artifact:${item.id}` && (isHtmlArtifact(item) || isTextArtifact(item)));
      for (const artifact of matches.sort((left, right) => Number(isHtmlArtifact(right)) - Number(isHtmlArtifact(left)) || right.timestampMs - left.timestampMs)) {
        if (!isHtmlArtifact(artifact) && ++textCandidates > TEXT_CANDIDATES_LIMIT) throw new Error("This request has too many text attachments to inspect here. Open the source chat to find its HTML file.");
        const output = await readArtifact(artifact, provider);
        if (output) return output;
      }
      if (!page.nextCursor) return null;
      if (seen.has(page.nextCursor)) throw new Error("The site's artifact cursor repeated. Check the request again.");
      seen.add(page.nextCursor); cursor = page.nextCursor;
    }
    throw new Error("The site's saved output is outside the bounded artifact window. Open the source chat to inspect it.");
  }
  async function localArtifact(site: SpacesSiteDocument): Promise<WorkspaceArtifact | null> {
    const result = record(await call("getAgentTranscriptWindow", { id: site.agentId, limit: TRANSCRIPT_LIMIT }));
    if (!result || !Array.isArray(result.entries) || result.entries.length > TRANSCRIPT_LIMIT) throw new Error("The site's chat returned invalid attachment metadata.");
    const entries = result.entries as unknown[];
    const start = entries.findIndex(entry => {
      const value = record(entry);
      return value != null && (value.kind === "user-message" || value.kind === "message" && value.role === "user")
        && (value.clientNonce === site.requestKey || site.echoEntryId !== undefined && value.id === site.echoEntryId);
    });
    if (start < 0) return null;
    const scoped: unknown[] = [];
    for (const entry of entries.slice(start + 1)) {
      const value = record(entry);
      if (!value) continue;
      if (value.kind === "user-message" || value.kind === "message" && value.role === "user") break;
      if (value.kind === "send-message" || value.kind === "message" && value.role === "assistant") scoped.push(entry);
    }
    return workspaceArtifactsFromEntries(site.agentId!, scoped).find(isHtmlArtifact) ?? null;
  }
  async function checkSaved(page: WorkspacePage): Promise<WorkspacePage> {
    let site = read(page.id);
    if (site.status === "ready" || site.editedAt !== undefined) return currentPage(page.id);
    try {
      site = await admission(site);
      if (site.status === "outcome_unknown" || site.status === "failed" || site.status === "pending") return write(page.id, site);
      // Persist reconciled identity even when the subsequent artifact read fails.
      await write(page.id, site);
      const provider = options.artifactProviderFor(site.agentId!);
      const canonical = await canonicalArtifact(site, provider);
      const local = canonical === undefined ? await localArtifact(site) : null;
      const output = canonical ?? (local ? await readArtifact(local, provider) : null);
      if (!output) return currentPage(page.id);
      const latest = read(page.id);
      if (latest.editedAt !== undefined || latest.status === "ready") return currentPage(page.id);
      return write(page.id, { ...latest, html: output.html, status: "ready", artifactId: output.artifact.id, artifactPath: output.artifact.path, error: undefined });
    } catch (error) {
      fence();
      const latest = read(page.id);
      if (latest.status === "ready" || latest.editedAt !== undefined) return currentPage(page.id);
      return write(page.id, { ...latest, error: message(error) });
    }
  }
  return {
    async create(title, prompt) {
      fence();
      const name = title.trim() || "Untitled site", direction = prompt.trim();
      if (name.length > WORKSPACE_CONTENT_LIMITS.titleCharacters || !direction || direction.length > 8_000) throw new Error("Add a site title and a description of up to 8,000 characters.");
      const site: SpacesSiteDocument = { version: 1, status: "pending", prompt: direction, requestKey: crypto.randomUUID(), createdAt: Date.now(), html: "" };
      const page = await options.workspace.createPage({ title: name, kind: "site", markdown: serializeSpacesSite(site), url: "" });
      fence();
      return exclusive(page.id, async () => {
        try {
          const result = await options.submitSite({ title: name, requestKey: site.requestKey,
            prompt: `Create a complete standalone website titled ${JSON.stringify(name)} from the following request. Save the finished site as one self-contained index.html file and attach that actual HTML file to this chat. Include CSS and JavaScript inline; avoid external dependencies, network calls, trackers, forms that submit, and remote scripts. Keep the file under ${SPACES_SITE_HTML_LIMIT} characters. Build the requested interactions locally. Do not publish or deploy the site.\n\nSite request:\n${direction}`,
            onChatCreated: async agentId => {
              fence(); if (!identifier(agentId)) throw new Error("The site chat returned an invalid identity.");
              const latest = read(page.id);
              if (latest.agentId && latest.agentId !== agentId) throw new Error("This site's chat identity changed.");
              await write(page.id, { ...latest, agentId });
            },
          });
          fence();
          const latest = read(page.id);
          if (!identifier(result.agentId) || result.nonce !== site.requestKey || latest.agentId !== result.agentId) throw new Error("The site submission does not match its saved request.");
          return write(page.id, { ...latest, ...(identifier(result.submissionId) ? { submissionId: result.submissionId } : {}),
            ...(identifier(result.nativeSubmissionId) ? { nativeSubmissionId: result.nativeSubmissionId } : {}), error: undefined });
        } catch (error) {
          fence();
          return write(page.id, { ...read(page.id), status: "outcome_unknown", error: message(error) });
        }
      });
    },
    check: page => exclusive(page.id, () => checkSaved(page)),
    async saveSource(page, html) {
      fence();
      if (operations.has(page.id)) throw new Error("Wait for the current site action before saving your changes.");
      const site = read(page.id);
      if (!site.html || site.status !== "ready") throw new Error("Wait for the generated site before editing its source.");
      if (hostingWorkPending(site.hosting)) throw new Error("Finish or check the original publication before changing its saved HTML.");
      return exclusive(page.id, () => write(page.id, { ...site, html: sourceHtml(html), editedAt: Date.now(), status: "ready", error: undefined }));
    },
    publish: (page, slug) => hostAction(page, () => hosting.start(page.id, "publish", slug)),
    updatePublished: page => hostAction(page, () => hosting.start(page.id, "update")),
    unpublish: page => hostAction(page, () => hosting.start(page.id, "unpublish")),
    refreshHosting: page => hostAction(page, () => hosting.refresh(page.id)),
    continueHosting: page => hostAction(page, () => hosting.continue(page.id)),
    decideHosting: (page, decision) => hostAction(page, () => hosting.decide(page.id, decision)),
    dispose() { disposed = true; controller.abort(); operations.clear(); },
  };
}
