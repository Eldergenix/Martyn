import { nativeReferencePath, normalizedNativeReferenceMetadata, parseNativeReferenceMetadata } from "./native-reference-metadata";

export type ContextReferenceNodeType = "mention" | "workflowReference" | "contextReference" | "prReference";
export type ContextReferenceProviderKind = "page" | "browser" | "screen" | "workspace-file" | "artifact" | "site";

/** Presentation metadata is separate from the opaque identity saved in rich text. */
export interface ContextReferenceChipMetadata {
  readonly nodeType?: ContextReferenceNodeType;
  readonly kind?: string | null;
  readonly id?: string | null;
  readonly label?: string | null;
  readonly iconId?: string | null;
  readonly iconUrl?: string | null;
  readonly provenance?: string | null;
  readonly providerId?: string | null;
  readonly providerIdentifier?: string | null;
  readonly serverId?: string | null;
  readonly accountId?: string | null;
  readonly accountToolkit?: string | null;
  readonly accountRevision?: number | null;
  readonly conversationId?: string | null;
  readonly sourceAgentId?: string | null;
  readonly entryId?: string | null;
  readonly prNumber?: number | string | null;
  readonly title?: string | null;
  readonly url?: string | null;
  /** Only explicit link metadata may supply a URL; labels are never targets. */
  readonly href?: string | null;
  /** Copied native serializer fields are retained in their foreign namespace. */
  readonly nativeMetadata?: string | null;
}

/** A navigation receipt belongs to the current account and reader. It never
 * grants connector, filesystem, or action access. Unsupported references have
 * no receipt; the saved chip still retains its exact identity. */
export interface ContextReferenceNavigation {
  readonly ownerKey: string;
  open(): void | Promise<unknown>;
}
export type ResolveContextReferenceNavigation = (attrs: ContextReferenceChipMetadata, sourceAgentId?: string) => ContextReferenceNavigation | undefined;

export type ContextReferenceTarget =
  | { readonly kind: "chat"; readonly id: string }
  | { readonly kind: "skill" | "plugin"; readonly id: string }
  | ({ readonly kind: "app"; readonly id: string; readonly providerIdentifier?: string; readonly serverId?: string } & (
    | { readonly providerId?: undefined; readonly accountId?: undefined; readonly accountToolkit?: undefined; readonly accountRevision?: undefined; readonly conversationId?: undefined }
    | { readonly providerId: "praxa-connected-account"; readonly accountId: string; readonly accountToolkit: string; readonly accountRevision: number; readonly conversationId: string }
  ))
  | { readonly kind: "file"; readonly id: string; readonly sourceAgentId: string; readonly entryId: string }
  | { readonly kind: "context"; readonly providerId: string; readonly referenceKind: ContextReferenceProviderKind; readonly id: string }
  | { readonly kind: "pull-request"; readonly prNumber: number; readonly url?: string }
  | { readonly kind: "url"; readonly href: string };

const METADATA_KEYS = ["kind", "id", "label", "iconId", "iconUrl", "provenance", "providerId", "providerIdentifier", "serverId", "accountId", "accountToolkit", "conversationId", "sourceAgentId", "entryId", "href", "title", "url", "nativeMetadata"] as const;
const PROVIDER_KINDS = new Set<string>(["page", "browser", "screen", "workspace-file", "artifact", "site"]);

function identity(value?: string | null): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/** SDK revisions are nonnegative integers. HTML must not coerce absent or empty
 * attributes to revision 0, or lose an integer's exact identity. */
export function parseContextReferenceAccountRevision(value: unknown): number | null {
  if (typeof value === "string") {
    if (!/^(?:0|[1-9][0-9]*)$/u.test(value)) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 && String(parsed) === value ? parsed : null;
  }
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function accountIdentity(value?: string | null): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= 200 ? value : null;
}

function httpUrl(value?: string | null): string | null {
  if (!value || !/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? value : null;
  } catch { return null; }
}

/** Existing node-family HTML attributes also retain identity on copy/paste. */
export function contextReferenceDataAttributes(attrs: ContextReferenceChipMetadata): Record<string, string> {
  const nodeType = attrs.nodeType ?? "contextReference";
  const data: Record<string, string> = { "data-type": nodeType === "mention" ? "mention" : nodeType === "workflowReference" ? "workflow-reference" : nodeType === "prReference" ? "pr-reference" : "context-reference" };
  const keys: readonly (keyof ContextReferenceChipMetadata)[] = nodeType === "mention" ? ["id", "label"]
    : nodeType === "workflowReference" ? ["id", "label", "iconId", "iconUrl"]
      : nodeType === "prReference" ? ["title", "url"]
        : ["kind", "id", "label", "sourceAgentId", "entryId", "serverId", "providerId", "providerIdentifier", "accountId", "accountToolkit", "conversationId", "iconUrl", "provenance", "href", "title", "url", "nativeMetadata"];
  for (const key of keys) {
    const value = key === "nativeMetadata" ? normalizedNativeReferenceMetadata(attrs[key]) : attrs[key];
    if (typeof value !== "string") continue;
    const name = nodeType === "workflowReference" ? key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`) : key.toLowerCase();
    data[`data-${name}`] = value;
  }
  const accountRevision = parseContextReferenceAccountRevision(attrs.accountRevision);
  if (nodeType === "contextReference" && accountRevision != null) data["data-accountrevision"] = String(accountRevision);
  const prNumber = typeof attrs.prNumber === "number" ? attrs.prNumber : Number(attrs.prNumber);
  if (nodeType === "prReference" && Number.isInteger(prNumber) && prNumber > 0) data["data-pr-number"] = String(attrs.prNumber);
  if (nodeType === "contextReference") Object.assign(data, parseNativeReferenceMetadata(attrs.nativeMetadata)?.attributes);
  return data;
}

/** Normalize legacy node families for display without rewriting their saved id. */
export function contextReferenceMetadataFromNode(nodeType: ContextReferenceNodeType, attrs: Readonly<Record<string, unknown>>): ContextReferenceChipMetadata {
  const metadata: Record<string, string | null> = {};
  for (const key of METADATA_KEYS) if (typeof attrs[key] === "string" || attrs[key] === null) metadata[key] = attrs[key] as string | null;
  const revision = "accountRevision" in attrs ? { accountRevision: parseContextReferenceAccountRevision(attrs.accountRevision) } : {};
  const id = metadata.id;
  if (nodeType === "prReference") {
    return { ...metadata, ...revision, nodeType, kind: "pull-request", ...(typeof attrs.prNumber === "number" || typeof attrs.prNumber === "string" || attrs.prNumber === null ? { prNumber: attrs.prNumber } : {}) };
  }
  if (nodeType !== "contextReference") {
    metadata.kind = id?.startsWith("mcp:") ? "app" : nodeType === "workflowReference" ? "skill" : "chat";
  }
  return { ...metadata, ...revision, nodeType };
}

/** Authored Codex app/plugin links carry an opaque ID, separate from query
 * metadata. Browser-tab mentions remain tab references, not plugin installs. */
export function contextReferenceMetadataFromLink(href: string, label: string): ContextReferenceChipMetadata | null {
  if (href.length > 32_768 || /[\u0000-\u0020<>]/u.test(href)) return null;
  const match = /^(app|plugin|skill):\/\/([^?#]+)(?:\?([^#]*))?$/iu.exec(href);
  if (!match) return null;
  const kind = match[1]!.toLowerCase(), id = match[2]!;
  if (!id || id.trim() !== id) return null;
  const params = new URLSearchParams(match[3] ?? "");
  if (kind === "plugin" && params.has("mention")) {
    if (params.get("mention") !== "tab-v1") return null;
    const browserId = params.get("browserId"), tabId = params.get("tabId");
    if (!browserId || !tabId || browserId.length > 128 || tabId.length > 128 || params.getAll("browserId").length !== 1 || params.getAll("tabId").length !== 1) return null;
    const title = params.get("title"), url = params.get("url");
    return { kind: "browser", id: href, label, providerId: `plugin:${id}`, href,
      ...(title ? { title } : {}), ...(httpUrl(url) ? { url } : {}) };
  }
  // app://fs belongs to Codex's own filesystem owner. It must never be
  // interpreted as an installed MCP app in this workspace.
  if (kind === "app" && (id === "fs" || id.startsWith("fs/"))) return null;
  return { kind, id, label, href, ...(kind === "app" ? { providerIdentifier: id } : {}) };
}

/** Native nKc handles ordinary Markdown app/plugin links through the same
 * presenters as saved atoms. Only the explicit URI supplies their identity. */
export function messageAppPluginReference(attrs: ContextReferenceChipMetadata): ContextReferenceChipMetadata | null {
  if (attrs.nativeMetadata != null || (attrs.kind !== "app" && attrs.kind !== "plugin") || typeof attrs.href !== "string") return null;
  const reference = contextReferenceMetadataFromLink(attrs.href, contextReferenceLabel(attrs).trim().replace(/^[@$]/u, ""));
  return reference?.kind === attrs.kind ? reference : null;
}

export function contextReferenceLabel(attrs: ContextReferenceChipMetadata): string {
  if (attrs.kind === "pull-request") {
    const number = typeof attrs.prNumber === "number" ? attrs.prNumber : Number(attrs.prNumber);
    return Number.isInteger(number) && number > 0 ? `#${number}` : "#";
  }
  if (typeof attrs.label === "string") return attrs.label;
  // Missing local atom labels must not invent text absent from the saved prompt.
  if (attrs.nodeType === "workflowReference" || attrs.nodeType === "contextReference") return "";
  return identity(attrs.id) ?? "Reference";
}

/** Describes navigation only. The owner still resolves provider/account access. */
export function contextReferenceTarget(attrs: ContextReferenceChipMetadata): ContextReferenceTarget | null {
  // Native metadata never grants account/file/chat ownership. The same explicit
  // app/plugin/tab URI may request navigation through its registered owner.
  if (typeof attrs.nativeMetadata === "string") {
    const native = parseNativeReferenceMetadata(attrs.nativeMetadata);
    if (native == null || !["app", "plugin", "browser-tab"].includes(native.family)) return null;
    const path = nativeReferencePath(native), linked = path == null ? null : contextReferenceMetadataFromLink(path, "");
    const expectedKind = native.family === "browser-tab" ? "browser" : native.family;
    return linked?.kind === expectedKind ? contextReferenceTarget({ ...linked, nodeType: "contextReference" }) : null;
  }
  const id = identity(attrs.id), kind = attrs.kind;
  if (kind === "pull-request") {
    const prNumber = typeof attrs.prNumber === "number" ? attrs.prNumber : Number(attrs.prNumber), url = httpUrl(attrs.url);
    return Number.isSafeInteger(prNumber) && prNumber > 0
      ? { kind, prNumber, ...(url ? { url } : {}) }
      : null;
  }
  if (kind === "url") {
    const href = httpUrl(attrs.href);
    return href ? { kind: "url", href } : null;
  }
  if (!id) return null;
  if (kind === "app") {
    if (attrs.providerId === "praxa-connected-account") {
      const accountId = accountIdentity(attrs.accountId), conversationId = accountIdentity(attrs.conversationId);
      const accountToolkit = typeof attrs.accountToolkit === "string" && /^[a-z][a-z0-9_]{1,79}$/u.test(attrs.accountToolkit) ? attrs.accountToolkit : null;
      const accountRevision = parseContextReferenceAccountRevision(attrs.accountRevision);
      if (!accountId || !accountToolkit || accountRevision == null || !conversationId) return null;
      const providerIdentifier = identity(attrs.providerIdentifier), serverId = identity(attrs.serverId);
      return { kind: "app", id, providerId: "praxa-connected-account", accountId, accountToolkit, accountRevision, conversationId,
        ...(providerIdentifier ? { providerIdentifier } : {}), ...(serverId ? { serverId } : {}) };
    }
    const legacy = (attrs.nodeType === "mention" || attrs.nodeType === "workflowReference") && id.startsWith("mcp:");
    const providerIdentifier = identity(attrs.providerIdentifier), serverId = identity(attrs.serverId) ?? (legacy ? identity(id.slice(4)) : null);
    const appId = providerIdentifier ?? (legacy ? identity(id.slice(4)) : id);
    return appId ? { kind: "app", id: appId, ...(providerIdentifier ? { providerIdentifier } : {}), ...(serverId ? { serverId } : {}) } : null;
  }
  if (kind === "agent" || kind === "chat") return id === "__everyone__" ? null : { kind: "chat", id };
  if (kind === "skill" || kind === "plugin") return { kind, id };
  if (kind === "file") {
    const sourceAgentId = identity(attrs.sourceAgentId), entryId = identity(attrs.entryId);
    return sourceAgentId && entryId ? { kind: "file", id, sourceAgentId, entryId } : null;
  }
  const providerId = identity(attrs.providerId);
  return providerId && kind && PROVIDER_KINDS.has(kind)
    ? { kind: "context", providerId, referenceKind: kind as ContextReferenceProviderKind, id }
    : null;
}

export function contextReferenceIdentity(attrs: ContextReferenceChipMetadata): string | null {
  const target = contextReferenceTarget(attrs);
  if (!target) return null;
  if (target.kind === "url") return target.href;
  if (target.kind === "pull-request") return target.url ?? `Pull request #${target.prNumber}`;
  if (target.kind === "file") return `${target.sourceAgentId} · ${target.entryId}`;
  if (target.kind === "context") return `${target.providerId} · ${target.id}`;
  if (target.kind === "app") return [...new Set([target.providerIdentifier ?? target.id, target.serverId].filter(Boolean))].join(" · ");
  return target.id;
}

export function contextReferenceTooltip(attrs: ContextReferenceChipMetadata): string {
  if (attrs.kind === "browser" && attrs.providerId?.startsWith("plugin:")) {
    return [...new Set([contextReferenceLabel(attrs), attrs.title, attrs.url, "Browser tab reference"].filter((value): value is string => typeof value === "string" && value.length > 0))].join("\n");
  }
  const label = contextReferenceLabel(attrs), target = contextReferenceIdentity(attrs);
  return [...new Set([label, attrs.title, attrs.provenance, target ?? attrs.providerIdentifier ?? attrs.providerId ?? attrs.id].filter((value): value is string => typeof value === "string" && value.length > 0))].join("\n");
}
