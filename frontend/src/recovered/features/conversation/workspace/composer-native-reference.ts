import { contextReferenceMetadataFromLink, type ContextReferenceChipMetadata } from "./context-reference-model";
import { NATIVE_REFERENCE_FAMILIES, NATIVE_REFERENCE_METADATA_SELECTORS, nativeAgentIsThread, nativeReferenceDisplayLabel, nativeReferenceMetadataFromElement, nativeReferencePath, type NativeReferenceFamily } from "./native-reference-metadata";

export const NATIVE_COMPOSER_REFERENCE_SELECTORS: readonly string[] = [
  ...NATIVE_REFERENCE_METADATA_SELECTORS,
  "span[data-prompt-link-href][data-prompt-link-label]",
];

const MAX_PATH_LENGTH = 32_768;
const MAX_LABEL_LENGTH = 1_024;
const CONTROLS = /[\u0000-\u001f\u007f]/u;
const UNSAFE_SCHEME = /^(?:javascript|vbscript|data):/iu;

function bounded(value: string | null, maximum: number): value is string {
  return value !== null && value.length <= maximum && !CONTROLS.test(value);
}

function explicitPath(value: string | null): value is string {
  return bounded(value, MAX_PATH_LENGTH) && value.trim().length > 0 && !UNSAFE_SCHEME.test(value.trim());
}

function isNativeFilesystemLink(path: string): boolean {
  return /^app:\/\/fs(?:[/?#]|$)/iu.test(path);
}

/** Foreign paths carry no account, file grant or workflow ownership in this app. */
function inertReference(kind: string, path: string, label: string): ContextReferenceChipMetadata {
  return { nodeType: "contextReference", kind, id: kind === "file" || kind === "reference" ? path : null, href: path, label };
}

function linkedReference(path: string, label: string): ContextReferenceChipMetadata | null {
  const metadata = contextReferenceMetadataFromLink(path, label);
  if (metadata?.title != null && !bounded(metadata.title, MAX_LABEL_LENGTH)
    || metadata?.url != null && !bounded(metadata.url, MAX_PATH_LENGTH)) return null;
  return metadata ? { ...metadata, nodeType: "contextReference" } : null;
}

/** Installed native serializers retain each reference's separate namespace. */
function nativeFamilyReference(element: HTMLElement, family: NativeReferenceFamily, clipboardHref: string | null, clipboardLabel: string | null): ContextReferenceChipMetadata | null {
  const metadata = nativeReferenceMetadataFromElement(element, family);
  if (!metadata) return null;
  const attributes = metadata.attributes;
  const path = nativeReferencePath(metadata);
  if (path == null || path !== "" && !explicitPath(path)) return null;
  const label = family.family === "agent"
    ? attributes["agent-mention-display-name"] || attributes["agent-mention-name"]
    : family.family === "page-task" ? clipboardLabel || element.textContent : nativeReferenceDisplayLabel(metadata);
  if (!bounded(label ?? null, MAX_LABEL_LENGTH) || !label?.trim()) return null;
  const nativeMetadata = JSON.stringify(metadata);
  if (family.family === "file") {
    const fsPath = attributes["at-mention-fs-path"]!;
    if (fsPath.length > 0 && !explicitPath(fsPath)) return null;
    return { ...inertReference("file", path, label), href: clipboardHref ?? path,
      ...(fsPath.length > 0 ? { provenance: fsPath } : {}), nativeMetadata };
  }
  if (clipboardHref !== null && clipboardHref !== path) return null;
  if (family.family === "browser-tab") {
    const linked = contextReferenceMetadataFromLink(path, label);
    if (linked?.kind !== "browser") return null;
    const clean = (text?: string | null) => text?.replace(/[\r\n]+/gu, " ").trim();
    const title = clean(linked.title), url = clean(linked.url);
    if (title != null && !bounded(title, MAX_LABEL_LENGTH) || url != null && !bounded(url, MAX_PATH_LENGTH)) return null;
    return { ...linked, label, ...(title == null ? {} : { title }), ...(url == null ? {} : { url }), nativeMetadata };
  }
  if (family.family === "skill" || family.family === "browser-skill") return { ...inertReference("skill", path, label), nativeMetadata };
  if (family.family === "app" || family.family === "plugin") {
    if (isNativeFilesystemLink(path)) return { ...inertReference("file", path, label), nativeMetadata };
    const linked = linkedReference(path, label);
    if (linked != null) return linked.kind === family.kind ? { ...linked, nativeMetadata } : null;
    return { ...inertReference(family.kind, path, label), nativeMetadata };
  }
  return { nodeType: "contextReference", kind: nativeAgentIsThread(metadata) ? "chat" : family.kind,
    id: path, href: path, label, nativeMetadata };
}

export function isNativeComposerReferenceElement(element: HTMLElement): boolean {
  return NATIVE_COMPOSER_REFERENCE_SELECTORS.some(selector => element.matches(selector));
}

/** Parse copied native atoms only. Labels, images and arbitrary owner attrs never supply authority. */
export function parseNativeComposerReference(element: HTMLElement): ContextReferenceChipMetadata | null {
  if (element.tagName.toLowerCase() !== "span") return null;
  const families = NATIVE_REFERENCE_FAMILIES.filter((_, index) => element.matches(NATIVE_REFERENCE_METADATA_SELECTORS[index]!));
  if (families.length > 1) return null;
  const clipboardHref = element.getAttribute("data-prompt-link-href");
  const clipboardLabel = element.getAttribute("data-prompt-link-label");
  const family = families[0];
  // Native agr atoms can be unresolved; metadata validation limits this to
  // declared families, and an empty destination never supplies navigation.
  const unresolvedNativePath = clipboardHref === "" && family != null && element.getAttribute(`${family.prefix}-path`) === "";
  if (clipboardHref !== null && !unresolvedNativePath && !explicitPath(clipboardHref)
    || clipboardLabel !== null && !bounded(clipboardLabel, MAX_LABEL_LENGTH)) return null;
  if (family != null) return nativeFamilyReference(element, family, clipboardHref, clipboardLabel);
  if (!explicitPath(clipboardHref) || !bounded(clipboardLabel, MAX_LABEL_LENGTH) || !clipboardLabel.trim()) return null;
  // Native filesystem links belong to Codex, never an installed MCP app here.
  if (isNativeFilesystemLink(clipboardHref)) return inertReference("file", clipboardHref, clipboardLabel);
  const linked = linkedReference(clipboardHref, clipboardLabel);
  if (linked?.kind === "skill") return inertReference("skill", clipboardHref, clipboardLabel);
  if (linked !== null) return linked;
  if (/^browser-skill:/iu.test(clipboardHref)) return inertReference("skill", clipboardHref, clipboardLabel);
  return inertReference("reference", clipboardHref, clipboardLabel);
}
