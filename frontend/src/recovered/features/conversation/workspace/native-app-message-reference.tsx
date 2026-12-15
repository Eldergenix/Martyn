import { useSyncExternalStore } from "react";
import { ContextReferenceChip } from "./context-reference-chip";
import { messageAppPluginReference, type ContextReferenceChipMetadata, type ResolveContextReferenceNavigation } from "./context-reference-model";
import type { EditorMcpReferenceProvider } from "./editor-mcp-reference-provider";
import { nativeReferencePath, parseNativeReferenceMetadata } from "./native-reference-metadata";

export function isNativeAppMessageReference(attrs: ContextReferenceChipMetadata): boolean {
  return attrs.kind === "app" && (parseNativeReferenceMetadata(attrs.nativeMetadata)?.family === "app" || messageAppPluginReference(attrs) != null);
}

/** Native RUc resolves metadata first; EUc resolves its actual navigation owner
 * separately. Only the registered current catalog supplies either override. */
export function NativeAppMessageReference({ attrs, provider, accountKey, sourceAgentId, sourceConversationId, resolveNavigation }: {
  readonly attrs: ContextReferenceChipMetadata;
  readonly provider: EditorMcpReferenceProvider;
  readonly accountKey: string | null;
  readonly sourceAgentId?: string;
  readonly sourceConversationId?: string;
  readonly resolveNavigation: ResolveContextReferenceNavigation;
}) {
  const snapshot = useSyncExternalStore(provider.subscribe, provider.getAppCatalogSnapshot, provider.getAppCatalogSnapshot);
  const native = parseNativeReferenceMetadata(attrs.nativeMetadata);
  const linked = messageAppPluginReference(attrs);
  const path = native?.family === "app" ? nativeReferencePath(native) : linked?.href;
  const appId = path?.startsWith("app://") ? path.slice(6) : "";
  const name = native?.attributes["app-mention-name"] ?? linked?.label;
  const entries = accountKey != null && snapshot.accountKey === accountKey ? snapshot.entries : [];
  const app = entries.find(entry => appId.length > 0 && entry.id === appId)
    ?? entries.find(entry => entry.name === name);
  const navigationAttrs = app?.navigationAttrs;
  // Canonical account details belong to their source conversation. Shared
  // metadata never attaches another chat's selected mailbox to a copied chip.
  const ownsNavigation = navigationAttrs != null && (navigationAttrs.providerId !== "praxa-connected-account"
    || sourceAgentId != null && navigationAttrs.conversationId === sourceAgentId
    || sourceConversationId != null && navigationAttrs.conversationId === sourceConversationId);
  const navigation = ownsNavigation ? resolveNavigation(navigationAttrs, sourceAgentId) : undefined;
  return <ContextReferenceChip attrs={attrs} resolvedReference={app ? { ...app, kind: "app" } : undefined} navigation={navigation} />;
}
