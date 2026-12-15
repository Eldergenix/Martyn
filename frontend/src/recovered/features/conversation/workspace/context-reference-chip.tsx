import { useLayoutEffect, useRef, useState } from "react";
import { SandTooltip } from "../../../ui/sand-floating-primitives";
import { CODEX_CONTEXT_ICONS, type CodexContextIcon } from "./composer-context-icons";
import { codexFileReferenceIcon, nativeSentFileReferenceIconPath } from "./native-file-reference-icons";
import { contextReferenceDataAttributes, contextReferenceLabel, contextReferenceTarget, contextReferenceTooltip, messageAppPluginReference, type ContextReferenceChipMetadata, type ContextReferenceNavigation, type ContextReferenceTarget } from "./context-reference-model";
import { nativeAgentIsThread, nativeReferenceDisplayLabel, nativeReferencePath, parseNativeReferenceMetadata } from "./native-reference-metadata";
import "./context-reference-chip.css";

export { contextReferenceDataAttributes, contextReferenceLabel, contextReferenceMetadataFromNode, contextReferenceMetadataFromLink, contextReferenceTarget, contextReferenceTooltip, contextReferenceIdentity } from "./context-reference-model";
export type { ContextReferenceChipMetadata, ContextReferenceTarget, ContextReferenceNodeType } from "./context-reference-model";

export type ContextReferenceChipLayout = "inline-flow" | "wrapped-label" | "selection-pill";
export type ContextReferenceChipTone = "accent" | "neutral" | "file-reference";
const FILLED_MESSAGE_REFERENCE_KINDS = new Set(["app", "plugin", "skill", "browser", "url", "site", "page", "resource", "extensions", "source", "connector"]);
export interface ContextReferenceChipPresentation {
  readonly layout?: ContextReferenceChipLayout;
  readonly tone?: ContextReferenceChipTone;
  readonly appearance?: "inline-mention" | "underlined-text";
  readonly fontWeight?: "medium" | "inherit";
  readonly breakableUrl?: boolean;
  readonly underlineOnHover?: boolean;
  readonly truncateLabel?: boolean;
  readonly unresolved?: boolean;
}

function iconName(kind?: string | null): keyof typeof CODEX_CONTEXT_ICONS {
  if (kind === "app" || kind === "extensions" || kind === "resource") return "app";
  if (kind === "plugin") return "plugin";
  if (kind === "url") return "url";
  if (kind === "linkText" || kind === "linkEdit" || kind === "linkOpen" || kind === "linkSave") return kind;
  if (kind === "pull-request") return "pullRequest";
  if (kind === "browser") return "browser";
  if (kind === "screen") return "screen";
  if (kind === "site") return "site";
  if (kind === "page") return "page";
  if (kind === "chat-bubble" || kind === "chat" || kind === "agent") return "chat";
  if (kind === "book-open" || kind === "calendar" || kind === "skill") return "skill";
  if (kind === "folder") return "folder";
  if (kind === "back") return "back";
  if (kind === "app-chip") return "chipFallback";
  if (kind === "composer-app") return "composerApp";
  return "file";
}

export function contextReferenceLogoUrl(value?: string | null): string | null {
  if (!value || value.length > 256_000) return null;
  return /^(https?:\/\/|data:image\/(?:png|jpeg|webp|gif|svg\+xml);(?:base64,|utf8,|charset=utf-8,))/i.test(value) ? value : null;
}

interface ContextReferenceIconProps extends Pick<ContextReferenceChipMetadata, "kind" | "iconUrl"> {
  readonly filePath?: string | null;
}

function referenceIcon(kind?: string | null, filePath?: string | null): CodexContextIcon {
  return (kind === "file" || kind === "workspace-file") && filePath != null
    ? codexFileReferenceIcon(filePath) : CODEX_CONTEXT_ICONS[iconName(kind)];
}

function fallbackIconElement(kind?: string | null, filePath?: string | null): SVGSVGElement {
  const icon = referenceIcon(kind, filePath);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", icon.viewBox); svg.setAttribute("fill", icon.fill ?? "currentColor"); svg.setAttribute("aria-hidden", "true");
  if (icon.width != null) svg.setAttribute("width", String(icon.width));
  if (icon.height != null) svg.setAttribute("height", String(icon.height));
  if (icon.color != null) svg.style.color = icon.color;
  svg.classList.add("cw-context-icon");
  for (const attributes of icon.paths) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    for (const [key, value] of Object.entries(attributes)) {
      const attribute = key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      path.setAttribute(attribute, String(value));
    }
    svg.append(path);
  }
  return svg;
}

export function contextReferenceIconElement(attrs: ContextReferenceIconProps): HTMLElement | SVGSVGElement {
  const fallback = fallbackIconElement(attrs.kind, attrs.filePath), logo = contextReferenceLogoUrl(attrs.iconUrl);
  if (!logo) return fallback;
  const image = document.createElement("img"); image.className = "cw-context-icon cw-context-icon--logo"; image.alt = ""; image.src = logo; image.draggable = false;
  image.decoding = "async"; image.referrerPolicy = "no-referrer";
  image.addEventListener("error", () => image.replaceWith(fallback), { once: true });
  return image;
}

/** Reference logos are supplied by their owner; no guessed favicon is loaded. */
export function ContextReferenceIcon({ kind, iconUrl, filePath }: ContextReferenceIconProps) {
  const [failedLogo, setFailedLogo] = useState<string | null>(null), logo = contextReferenceLogoUrl(iconUrl);
  const icon = referenceIcon(kind === "app" ? "app-chip" : kind, filePath);
  return logo && failedLogo !== logo
    ? <img alt="" className="cw-context-icon cw-context-icon--logo" src={logo} decoding="async" referrerPolicy="no-referrer" draggable={false} onError={() => setFailedLogo(logo)} />
    : <svg className="cw-context-icon" aria-hidden="true" focusable="false" viewBox={icon.viewBox} width={icon.width} height={icon.height} fill={icon.fill ?? "currentColor"} style={icon.color == null ? undefined : { color: icon.color }}>{icon.paths.map((attributes, index) => <path key={index} {...attributes} />)}</svg>;
}

// Native Qhr uses lodash's UTF-16 symbol grouping rather than general graphemes.
const nativeUnicodeSymbolDetection = /[\u200d\ud800-\udfff\u0300-\u036f\ufe20-\ufe2f\u20d0-\u20ff\ufe0e\ufe0f]/;
const nativeUnicodeSymbols = (() => {
  const surrogateRange = "\\ud800-\\udfff", combiningRange = "\\u0300-\\u036f\\ufe20-\\ufe2f\\u20d0-\\u20ff";
  const surrogate = `[${surrogateRange}]`, combining = `[${combiningRange}]`, nonSurrogate = `[^${surrogateRange}]`;
  const fitzpatrick = "\\ud83c[\\udffb-\\udfff]", regionalPair = "(?:\\ud83c[\\udde6-\\uddff]){2}";
  const surrogatePair = "[\\ud800-\\udbff][\\udc00-\\udfff]";
  const modifier = `(?:${combining}|${fitzpatrick})?`, variation = "[\\ufe0e\\ufe0f]?";
  const joined = `(?:\\u200d(?:${[nonSurrogate, regionalPair, surrogatePair].join("|")})${variation}${modifier})*`;
  const symbol = `(?:${[`${nonSurrogate}${combining}?`, combining, regionalPair, surrogatePair, surrogate].join("|")})`;
  return new RegExp(`${fitzpatrick}(?=${fitzpatrick})|${symbol}${variation}${modifier}${joined}`, "g");
})();

function nativeBrowserTabComposerLabel(label: string): string {
  const symbols = nativeUnicodeSymbolDetection.test(label) ? label.match(nativeUnicodeSymbols) ?? [] : null;
  if ((symbols?.length ?? label.length) <= 60) return label;
  return `${symbols == null ? label.slice(0, 59) : symbols.slice(0, 59).join("")}…`;
}

function inlineReferenceIconKind(kind: string | null | undefined, surface: "composer" | "message"): string | null | undefined {
  if (kind === "plugin") return "app-chip";
  if (kind === "app") return surface === "composer" ? "composer-app" : "skill";
  return kind;
}

function nativeLibraryFolderPath(path: string): boolean {
  if (!path.startsWith("chatgpt-library-folder://") || !path.endsWith("/")) return false;
  try { return Boolean(decodeURIComponent(path.slice(25, -1).split("?")[0]!)); }
  catch { return false; }
}

function referencePresentation(attrs: ContextReferenceChipMetadata, surface: "composer" | "message" = "message") {
  const native = parseNativeReferenceMetadata(attrs.nativeMetadata);
  const linkedAppPlugin = surface === "message" ? messageAppPluginReference(attrs) : null;
  const nativeAgent = native?.family === "agent", plainAgent = nativeAgent && !nativeAgentIsThread(native);
  const label = nativeReferenceDisplayLabel(native) ?? linkedAppPlugin?.label ?? (attrs.kind === "browser" && attrs.title?.trim() ? attrs.title : contextReferenceLabel(attrs));
  const nativeComposerMention = surface === "composer" && native != null && ["app", "plugin", "skill", "browser-skill", "browser-tab"].includes(native.family);
  const nativeMessageApp = surface === "message" && (native?.family === "app" || native?.family === "plugin" || linkedAppPlugin != null);
  const brandColor = nativeComposerMention ? Object.entries(native.attributes).find(([key]) => key.endsWith("-brand-color"))?.[1] : undefined;
  const nativePath = native == null ? null : nativeReferencePath(native);
  const browserUrl = native?.family === "browser-tab" && nativePath != null
    ? new URLSearchParams(nativePath.slice(nativePath.indexOf("?") + 1)).get("url") : null;
  const composerFile = surface === "composer" && native?.family === "file";
  const libraryFolder = composerFile && nativePath != null && nativeLibraryFolderPath(nativePath);
  const filePath = native?.family === "file" ? nativePath
    : attrs.kind === "file" || attrs.kind === "workspace-file" ? attrs.href : null;
  return {
    label: surface === "composer" && native?.family === "browser-tab" ? nativeBrowserTabComposerLabel(label) : label,
    fullLabel: label,
    browserAria: browserUrl == null ? [label, attrs.url].filter(Boolean).join(" ") : `${label} ${browserUrl}`,
    layout: libraryFolder ? "selection-pill" as const : undefined,
    iconKind: native?.family === "file" ? "file" : inlineReferenceIconKind(attrs.kind, surface),
    filePath: filePath == null ? undefined : surface === "composer" ? filePath : nativeSentFileReferenceIconPath(filePath),
    textOnly: native?.family === "page-task" || plainAgent,
    nativeAgent,
    nativeAppName: surface === "message" && attrs.kind === "app" ? native?.family === "app" ? native.attributes["app-mention-name"]
      : linkedAppPlugin?.kind === "app" ? linkedAppPlugin.label ?? "" : undefined : undefined,
    unresolved: surface === "composer" && native != null && nativeReferencePath(native) === "",
    composerInteractive: nativeComposerMention || composerFile,
    brandColor: brandColor || undefined,
    tooltip: nativeAgent || native?.family === "page-task" || nativeComposerMention || nativeMessageApp ? ""
      : composerFile ? libraryFolder ? label : ""
        : native?.family === "browser-tab" ? `${label}\n${browserUrl ?? attrs.url ?? ""}` : contextReferenceTooltip(attrs),
  };
}

/** One inline atom with the native family label and optional glyph. */
export function contextReferenceChipElement(attrs: ContextReferenceChipMetadata, presentation: ContextReferenceChipPresentation = {}): HTMLSpanElement {
  const dom = document.createElement("span"); dom.className = "sand-context-reference cw-context-chip";
  const reference = referencePresentation(attrs, "composer");
  for (const [key, value] of Object.entries(contextReferenceDataAttributes(attrs))) dom.setAttribute(key, value);
  dom.dataset.kind = attrs.kind ?? "file";
  dom.dataset.layout = presentation.layout ?? reference.layout ?? "inline-flow"; dom.dataset.tone = reference.textOnly ? "neutral" : presentation.tone ?? "accent";
  if (reference.brandColor) { dom.dataset.brandColor = ""; dom.style.setProperty("--cw-context-base-color", reference.brandColor); }
  if (reference.composerInteractive) dom.dataset.interactive = "true";
  if (reference.textOnly) dom.dataset.hideIcon = "true";
  if (reference.nativeAgent) dom.dataset.nativeAgentMention = "true";
  dom.dataset.appearance = presentation.appearance ?? "inline-mention";
  dom.dataset.fontWeight = presentation.fontWeight ?? (reference.layout === "selection-pill" ? "inherit" : "medium");
  if (presentation.breakableUrl) dom.dataset.breakableUrl = "true";
  if (!reference.nativeAgent && presentation.underlineOnHover) dom.dataset.underlineOnHover = "true";
  if (presentation.truncateLabel ?? attrs.kind === "browser") dom.dataset.truncateLabel = "true";
  if (presentation.unresolved || reference.unresolved) dom.dataset.unresolved = "true";
  if (reference.unresolved) dom.dataset.nativeUnresolved = "true";
  if (reference.tooltip) dom.title = reference.tooltip;
  else dom.removeAttribute("title");
  if (attrs.kind === "browser") {
    dom.setAttribute("role", "group"); dom.tabIndex = 0;
    dom.setAttribute("aria-label", reference.browserAria);
  }
  dom.contentEditable = "false"; dom.draggable = false;
  const icon = document.createElement("span"); icon.className = "cw-context-chip__icon";
  icon.contentEditable = "false"; icon.setAttribute("aria-hidden", "true"); icon.dataset.markdownCopy = "exclude";
  icon.append(contextReferenceIconElement({ kind: reference.iconKind, iconUrl: attrs.iconUrl, filePath: reference.filePath }));
  const label = document.createElement("span"); label.className = "cw-context-chip__label"; label.textContent = reference.label;
  dom.append(icon, label);
  return dom;
}

/** The owner supplies activation only for navigation it can actually resolve. */
export function ContextReferenceChip({ attrs, layout = attrs.kind === "browser" ? "wrapped-label" : "inline-flow", tone = "accent", appearance = "inline-mention", fontWeight = "medium", breakableUrl, underlineOnHover, truncateLabel = attrs.kind === "browser", unresolved, onActivate, navigation, resolvedReference, loadingAppMetadata = false }: ContextReferenceChipPresentation & {
  readonly attrs: ContextReferenceChipMetadata;
  readonly onActivate?: (target: ContextReferenceTarget, attrs: ContextReferenceChipMetadata) => void;
  /** A current owner may resolve a catalog target independently of copied URI fields. */
  readonly navigation?: ContextReferenceNavigation;
  readonly resolvedReference?: { readonly kind: "app" | "plugin"; readonly name: string; readonly iconUrl?: string | null };
  readonly loadingAppMetadata?: boolean;
}) {
  const target = contextReferenceTarget(attrs);
  const reference = referencePresentation(attrs);
  const catalog = resolvedReference?.kind === attrs.kind ? resolvedReference : undefined;
  const registeredApp = reference.nativeAppName == null || catalog != null;
  const interactive = registeredApp && (navigation != null || onActivate != null && target != null);
  const owner = JSON.stringify([attrs.kind, attrs.id, attrs.providerId, attrs.providerIdentifier, attrs.serverId, attrs.sourceAgentId, attrs.entryId, attrs.href, target, navigation?.ownerKey]);
  const spacePress = useRef<{ element: HTMLSpanElement; owner: string } | null>(null);
  useLayoutEffect(() => { spacePress.current = null; }, [interactive, owner]);
  // Native RUc keeps unknown/pending app metadata as plain $name. Catalog
  // presence and navigation are independent; neither is inferred from a label.
  if (!registeredApp) return <>{`$${reference.nativeAppName}`}</>;
  const label = catalog?.name ?? reference.label;
  const iconUrl = catalog ? catalog.iconUrl : attrs.iconUrl;
  const content = <>
    <span className="cw-context-chip__icon" aria-hidden="true" data-markdown-copy="exclude">
      <ContextReferenceIcon kind={reference.iconKind} iconUrl={iconUrl} filePath={reference.filePath} />
    </span>
    <span className="cw-context-chip__label" data-plugin-label={attrs.kind === "plugin" || undefined}>{loadingAppMetadata
      ? <span className="cw-context-chip__loading-app" role="status" aria-label="Loading app" /> : label}</span>
  </>;
  const tooltip = reference.tooltip;
  const browser = attrs.kind === "browser";
  const dataAttributes = contextReferenceDataAttributes(attrs);
  // Saved native descriptions belong to HTML serialization, not a second
  // browser tooltip alongside the actual inline-mention tooltip.
  delete dataAttributes.title;
  const attributes = { ...dataAttributes, className: "sand-context-reference cw-context-chip cw-inline-reference-focus", "data-kind": attrs.kind ?? "file", "data-chip-style": FILLED_MESSAGE_REFERENCE_KINDS.has(attrs.kind ?? "") && !reference.textOnly && appearance === "inline-mention" ? "filled-reference" : undefined, "data-layout": layout, "data-tone": reference.textOnly ? "neutral" : tone, "data-hide-icon": reference.textOnly || undefined, "data-native-agent-mention": reference.nativeAgent || undefined, "data-appearance": appearance, "data-font-weight": fontWeight, "data-breakable-url": breakableUrl || undefined, "data-truncate-label": truncateLabel || undefined, "data-underline-on-hover": !reference.nativeAgent && (underlineOnHover ?? interactive) || undefined, "data-inline-mention-interactive": interactive || undefined, "data-unresolved": unresolved || reference.unresolved || undefined, "data-native-unresolved": reference.unresolved || undefined };
  // Native AUc button references preserve text selection and activate Space on release.
  const chip = interactive ? <span {...attributes} role={browser ? "group" : "button"} tabIndex={0} data-interactive="true" aria-label={browser ? reference.browserAria : (tooltip || label).replace(/\n/g, ", ")}
    onBlur={() => { spacePress.current = null; }}
    onClick={(event) => {
      spacePress.current = null;
      if (event.detail > 0 && event.currentTarget.ownerDocument.getSelection()?.isCollapsed === false) { event.preventDefault(); return; }
      if (navigation) { void navigation.open(); }
      else if (onActivate && target) onActivate(target, attrs);
    }}
    onKeyDown={(event) => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault(); event.stopPropagation();
      if (event.repeat) return;
      if (event.key === " ") spacePress.current = { element: event.currentTarget, owner };
      else { spacePress.current = null; event.currentTarget.click(); }
    }}
    onKeyUp={(event) => {
      if (event.key !== " ") return;
      const press = spacePress.current; spacePress.current = null;
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat && press?.element === event.currentTarget && press.owner === owner && event.currentTarget.isConnected && event.currentTarget.ownerDocument.activeElement === event.currentTarget) event.currentTarget.click();
    }}>{content}</span>
    : <span {...attributes} role={browser ? "group" : undefined} tabIndex={browser ? 0 : undefined} aria-label={browser ? reference.browserAria : undefined}>{content}</span>;
  // A tooltip describes the reference; activation remains with its actual owner.
  return tooltip ? <SandTooltip key={owner} content={tooltip} maxWidth="min(320px, calc(100vw - 16px))">{chip}</SandTooltip> : chip;
}
