/** Native clipboard identities have their own owner namespace. Keep their
 * serializer attributes intact without assigning a Praxa provider or grant. */
export const NATIVE_REFERENCE_FAMILIES = [
  { family: "agent", prefix: "agent-mention", kind: "agent", required: ["name", "path"], optional: ["display-name", "conversation-id"] },
  { family: "resource", prefix: "resource-mention", kind: "resource", required: ["resource-uri", "server", "title"], optional: ["connector-id", "link-id", "brand-color", "icon"] },
  { family: "conversation", prefix: "chatgpt-conversation-mention", kind: "chat", required: ["conversation-id", "path", "title"], optional: [] },
  { family: "page", prefix: "page-reference-mention", kind: "page", required: ["path", "title"], optional: ["project-id", "space-id"] },
  { family: "page-task", prefix: "page-task-mention", kind: "reference", required: ["path"], optional: [] },
  { family: "site", prefix: "sites-project-mention", kind: "site", required: ["path", "title"], optional: [] },
  { family: "app", prefix: "app-mention", kind: "app", required: ["name", "path"], optional: ["display-name", "icon", "brand-color"], additional: ["data-prompt-link-label", "data-prompt-link-href", "title"], allowEmptyRequired: ["path"] },
  { family: "plugin", prefix: "plugin-mention", kind: "plugin", required: ["name", "path"], optional: ["display-name", "icon", "brand-color"], additional: ["data-prompt-link-label", "data-prompt-link-href", "title"], allowEmptyRequired: ["path"] },
  { family: "skill", prefix: "skill-mention", kind: "skill", required: ["name", "path"], optional: ["display-name", "icon", "brand-color"], additional: ["data-prompt-link-label", "data-prompt-link-href", "data-skill-icon", "title"], allowEmptyRequired: ["path"] },
  { family: "browser-skill", prefix: "browser-skill-mention", kind: "skill", required: ["name", "path"], optional: ["display-name", "icon", "brand-color"], additional: ["data-prompt-link-label", "data-prompt-link-href", "data-skill-icon", "title"], allowEmptyRequired: ["path"] },
  { family: "browser-tab", prefix: "browser-tab-mention", kind: "browser", required: ["path"], optional: ["favicon-url"], additional: ["data-prompt-link-label", "data-prompt-link-href"] },
  { family: "file", prefix: "at-mention", kind: "file", required: ["label", "path", "fs-path"], optional: [], additional: ["data-prompt-link-label", "data-prompt-link-href"], allowEmptyRequired: ["fs-path"] },
] as const;

export type NativeReferenceFamily = typeof NATIVE_REFERENCE_FAMILIES[number];
export interface NativeReferenceMetadata {
  readonly family: NativeReferenceFamily["family"];
  readonly attributes: Readonly<Record<string, string>>;
}

export const NATIVE_REFERENCE_METADATA_SELECTORS = NATIVE_REFERENCE_FAMILIES.map(({ prefix, required }) =>
  `span${required.map(field => `[${prefix}-${field}]`).join("")}`);

const MAX_METADATA_LENGTH = 131_072;
const MAX_ATTRIBUTE_LENGTH = 32_768;
const MAX_LABEL_LENGTH = 1_024;
const CONTROLS = /[\u0000-\u001f\u007f]/u;
const UNSAFE_PATH = /^(?:javascript|vbscript|data):/iu;
const NATIVE_TASK_UUID = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/u;

function record(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function nativeAttributeNames(family: NativeReferenceFamily): string[] {
  return [...family.required, ...family.optional].map(field => `${family.prefix}-${field}`)
    .concat("additional" in family ? [...family.additional] : []);
}

function nativePagePath(path: string): boolean {
  const local = /^(page|space):\/\/([A-Za-z0-9][A-Za-z0-9._~-]{0,199})(?:#([A-Za-z0-9][A-Za-z0-9._~-]{0,199}))?$/u.exec(path);
  if (local) return local[1] !== "space" || local[3] == null;
  try {
    const url = new URL(path), prefix = url.pathname.startsWith("/codex/app/space/") ? "/codex/app/space/" : "/space/";
    const id = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : "";
    return url.origin === "https://chatgpt.com" && !url.username && !url.password
      && /^[A-Za-z0-9][A-Za-z0-9._~-]{0,199}$/u.test(id)
      && (!url.hash || /^[A-Za-z0-9][A-Za-z0-9._~-]{0,199}$/u.test(url.hash.slice(1)));
  } catch { return false; }
}

/** Installed VL retains escaped separators and validates task/thread UUIDs. */
function nativeTaskPath(path: string): boolean {
  const unescaped = path.replace(/\\+([:&])/gu, "$1");
  if (!unescaped.startsWith("task:")) return false;
  try {
    const url = new URL(unescaped), source = url.searchParams.get("source"), thread = url.searchParams.get("thread");
    return NATIVE_TASK_UUID.test(url.pathname) && Boolean(url.searchParams.get("owner")) && !url.hostname && !url.hash && !url.username && !url.password && !url.port
      && (thread == null || NATIVE_TASK_UUID.test(thread))
      && (!url.searchParams.has("orbit") || NATIVE_TASK_UUID.test(url.searchParams.get("orbit") ?? ""))
      && (source == null || source === "page" || source === "comment");
  } catch { return false; }
}

/** Installed Tdr names the task's participant rather than its saved title. */
export function nativeTaskMentionLabel(metadata: NativeReferenceMetadata | null): string | null {
  if (metadata?.family !== "page-task") return null;
  const path = metadata.attributes["page-task-mention-path"];
  if (path == null || !nativeTaskPath(path)) return null;
  const url = new URL(path.replace(/\\+([:&])/gu, "$1"));
  return url.searchParams.has("orbit") ? "@dot" : "@ChatGPT";
}

/** Installed HZr separates thread references from agent/subagent mentions. */
export function nativeAgentIsThread(metadata: NativeReferenceMetadata | null): boolean {
  if (metadata?.family !== "agent") return false;
  const match = /^thread:\/\/([A-Za-z0-9_-]+)(?:\?hostId=([^?#&/]+))?$/u.exec(metadata.attributes["agent-mention-path"] ?? "");
  if (!match) return false;
  try { return match[2] == null || /^[A-Za-z0-9._:-]+$/u.test(decodeURIComponent(match[2])); }
  catch { return false; }
}

/** Installed mPr uses the skill serializer's prompt label for its appearance. */
function nativeSkillDisplayLabel(attributes: Readonly<Record<string, string>>): string {
  const promptLabel = attributes["data-prompt-link-label"]?.trim().replace(/^[$@]/u, "") ?? "";
  const query = promptLabel.indexOf("?");
  const displayLabel = query < 0 ? null : new URLSearchParams(promptLabel.slice(query + 1)).get("label")?.trim();
  return displayLabel || attributes["skill-mention-display-name"] || attributes["skill-mention-name"]!;
}

/** Installed Cxt projects snapshot text. Browser ownership stays with callers. */
function nativeBrowserTabDisplayLabel(path: string): string | null {
  if (!path.startsWith("plugin://")) return null;
  const query = path.indexOf("?");
  if (query < 0) return null;
  const parameters = new URLSearchParams(path.slice(query + 1));
  const title = parameters.get("title"), url = parameters.get("url");
  if (parameters.get("mention") !== "tab-v1" || title == null || url == null) return null;
  const label = title.replace(/[\r\n]+/gu, " ").trim() || url.replace(/[\r\n]+/gu, " ").trim();
  return label || null;
}

/** Display/leaf text is separate from the explicit RL prompt link label. */
export function nativeReferenceDisplayLabel(metadata: NativeReferenceMetadata | null): string | null {
  if (metadata == null) return null;
  const attributes = metadata.attributes;
  const family = NATIVE_REFERENCE_FAMILIES.find(item => item.family === metadata.family);
  if (family == null) return null;
  if (metadata.family === "agent") {
    const label = attributes["agent-mention-display-name"] || attributes["agent-mention-name"];
    return label == null ? null : nativeAgentIsThread(metadata) ? label : `@${label}`;
  }
  if (metadata.family === "page-task") return nativeTaskMentionLabel(metadata);
  if (metadata.family === "skill") return nativeSkillDisplayLabel(attributes);
  if (metadata.family === "app" || metadata.family === "plugin" || metadata.family === "browser-skill") {
    return attributes[`${family.prefix}-display-name`] || attributes[`${family.prefix}-name`] || null;
  }
  if (metadata.family === "browser-tab") return nativeBrowserTabDisplayLabel(attributes["browser-tab-mention-path"] ?? "");
  if (metadata.family === "file") return attributes["at-mention-label"] ?? null;
  return attributes[`${family.prefix}-title`] ?? null;
}

/** Only the known native serializer fields survive HTML or saved-draft reads. */
export function parseNativeReferenceMetadata(value: unknown): NativeReferenceMetadata | null {
  if (typeof value !== "string" || value.length > MAX_METADATA_LENGTH) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!record(parsed) || !record(parsed.attributes) || Object.keys(parsed).some(key => key !== "family" && key !== "attributes")) return null;
    const rawAttributes = parsed.attributes;
    const family = NATIVE_REFERENCE_FAMILIES.find(item => item.family === parsed.family);
    if (!family) return null;
    const required = family.required.map(field => `${family.prefix}-${field}`);
    const allowed = new Set(nativeAttributeNames(family));
    const allowEmpty = new Set<string>("allowEmptyRequired" in family ? family.allowEmptyRequired.map(field => `${family.prefix}-${field}`) : []);
    if (required.some(key => typeof rawAttributes[key] !== "string" || !allowEmpty.has(key) && !rawAttributes[key].trim())) return null;
    const attributes: Record<string, string> = {};
    for (const [key, text] of Object.entries(rawAttributes)) {
      const maximum = /-(?:name|display-name|title|label)$/u.test(key) ? MAX_LABEL_LENGTH : MAX_ATTRIBUTE_LENGTH;
      if (!allowed.has(key) || typeof text !== "string" || text.length > maximum || CONTROLS.test(text)
        || (key.endsWith("-path") || key.endsWith("-href")) && UNSAFE_PATH.test(text.trim())) return null;
      attributes[key] = text;
    }
    if (family.family === "resource" && Boolean(attributes["resource-mention-connector-id"]) !== Boolean(attributes["resource-mention-link-id"])) return null;
    if (family.family === "page" && !nativePagePath(attributes["page-reference-mention-path"]!)) return null;
    if (family.family === "page-task" && !nativeTaskPath(attributes["page-task-mention-path"]!)) return null;
    return { family: family.family, attributes };
  } catch { return null; }
}

export function normalizedNativeReferenceMetadata(value: unknown): string | null {
  const metadata = parseNativeReferenceMetadata(value);
  return metadata == null ? null : JSON.stringify(metadata);
}

export function nativeReferenceMetadataFromElement(element: HTMLElement, family: NativeReferenceFamily): NativeReferenceMetadata | null {
  const attributes: Record<string, string> = {};
  for (const key of nativeAttributeNames(family)) {
    const value = element.getAttribute(key);
    if (value !== null) attributes[key] = value;
  }
  return parseNativeReferenceMetadata(JSON.stringify({ family: family.family, attributes }));
}

/** Installed NZr encodes opaque resource components independently. */
export function nativeReferencePath(metadata: NativeReferenceMetadata): string | null {
  const attributes = metadata.attributes;
  if (metadata.family === "resource") {
    try {
      let path = `mcp-resource://${encodeURIComponent(attributes["resource-mention-server"]!)}/${encodeURIComponent(attributes["resource-mention-resource-uri"]!)}`;
      const connectorId = attributes["resource-mention-connector-id"], linkId = attributes["resource-mention-link-id"];
      if (connectorId && linkId) path += `?${new URLSearchParams({ connector_id: connectorId, link_id: linkId })}`;
      return path;
    } catch { return null; }
  }
  const family = NATIVE_REFERENCE_FAMILIES.find(item => item.family === metadata.family);
  return family == null ? null : attributes[`${family.prefix}-path`] ?? null;
}

/** Native LL/RL sends explicit Markdown destinations; clipboard text uses
 * leafText/RL labels. An orbit task deliberately has distinct labels. */
export function nativeReferenceText(value: unknown, mode: "prompt" | "clipboard" = "prompt"): string | null {
  const metadata = parseNativeReferenceMetadata(value);
  if (metadata == null) return null;
  const attributes = metadata.attributes;
  let label: string;
  if (metadata.family === "agent") label = `@${attributes["agent-mention-display-name"] || attributes["agent-mention-name"]}`;
  else if (metadata.family === "page-task") {
    const taskLabel = mode === "clipboard" ? nativeTaskMentionLabel(metadata) : "@ChatGPT";
    if (taskLabel == null) return null;
    label = taskLabel;
  } else if (metadata.family === "app" || metadata.family === "plugin" || metadata.family === "skill" || metadata.family === "browser-skill") {
    const family = NATIVE_REFERENCE_FAMILIES.find(item => item.family === metadata.family)!;
    if (mode === "clipboard") {
      const displayLabel = nativeReferenceDisplayLabel(metadata);
      if (displayLabel == null) return null;
      label = displayLabel;
    } else if (metadata.family === "skill") {
      // LL omits unresolved skills in its ordinary prompt projection.
      if (attributes["skill-mention-path"] === "") return "";
      label = attributes["data-prompt-link-label"] || `$${attributes["skill-mention-name"]}`;
    } else if (metadata.family === "app") label = `$${attributes["app-mention-name"]}`;
    else label = `@${attributes[`${family.prefix}-display-name`] || attributes[`${family.prefix}-name`]}`;
  } else if (metadata.family === "browser-tab" || metadata.family === "file") {
    const displayLabel = nativeReferenceDisplayLabel(metadata);
    if (displayLabel == null) return null;
    label = displayLabel;
  } else {
    const family = NATIVE_REFERENCE_FAMILIES.find(item => item.family === metadata.family)!;
    label = attributes[`${family.prefix}-title`]!;
  }
  if (mode === "clipboard") return label;
  const path = nativeReferencePath(metadata);
  if (path == null) return null;
  // Installed Wi/Gq: escape labels and destinations without normalizing either.
  const text = label.replaceAll("\\", "\\\\").replaceAll("](", "]\\(").replaceAll("]", "\\]");
  const href = path.replaceAll("\\", "\\\\").replaceAll(")", "\\)");
  return `[${text}](${href})`;
}
