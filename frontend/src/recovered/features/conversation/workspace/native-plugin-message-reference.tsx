import { useSyncExternalStore } from "react";
import type { PluginReferenceCatalogResource } from "../../plugins/overlay/plugin-reference-catalog";
import { ContextReferenceChip } from "./context-reference-chip";
import { contextReferenceTarget, messageAppPluginReference, type ContextReferenceChipMetadata, type ResolveContextReferenceNavigation } from "./context-reference-model";
import { nativeReferenceDisplayLabel, nativeReferencePath, parseNativeReferenceMetadata } from "./native-reference-metadata";

export function isNativePluginMessageReference(attrs: ContextReferenceChipMetadata): boolean {
  return attrs.kind === "plugin" && (parseNativeReferenceMetadata(attrs.nativeMetadata)?.family === "plugin" || messageAppPluginReference(attrs) != null);
}

/** Native zUc/cEc keeps missing or disabled-install metadata separate from a
 * valid details route. The absent host-wide setting defaults to enabled. */
export function NativePluginMessageReference({ attrs, catalog, scopeKey, sourceAgentId, resolveNavigation }: {
  readonly attrs: ContextReferenceChipMetadata;
  readonly catalog: PluginReferenceCatalogResource;
  readonly scopeKey: string | null;
  readonly sourceAgentId?: string;
  readonly resolveNavigation: ResolveContextReferenceNavigation;
}) {
  const snapshot = useSyncExternalStore(catalog.subscribe, catalog.getSnapshot, catalog.getSnapshot);
  const native = parseNativeReferenceMetadata(attrs.nativeMetadata);
  const linked = messageAppPluginReference(attrs);
  const path = native == null ? linked?.href : nativeReferencePath(native);
  const label = nativeReferenceDisplayLabel(native) ?? linked?.label ?? attrs.label ?? "";
  const target = contextReferenceTarget(attrs);
  const current = scopeKey != null && snapshot.scopeKey === scopeKey;
  const entries = current ? snapshot.entries : [];
  // Nonempty paths match exact registered IDs. A display label cannot repair
  // an unregistered URI or import another app's reference aliases.
  const query = label.trim().toLowerCase();
  const entry = path ? target?.kind === "plugin" ? entries.find(value => value.id === target.id) : undefined
    : entries.find(value => [value.id, value.name, value.displayName].some(name => name?.toLowerCase() === query));
  const appBacked = label.startsWith("app-") && path?.startsWith(`plugin://${label}@`) === true;
  const loading = entry == null && appBacked && current && snapshot.status === "loading";
  const navigation = scopeKey != null ? resolveNavigation(attrs, sourceAgentId) : undefined;
  return <ContextReferenceChip attrs={attrs} navigation={navigation} loadingAppMetadata={loading}
    resolvedReference={entry ? { kind: "plugin", name: entry.displayName || entry.name, iconUrl: entry.iconUrl } : undefined} />;
}
