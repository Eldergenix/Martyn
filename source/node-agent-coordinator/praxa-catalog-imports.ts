import type { PraxaDesktopImportProjection } from "./praxa-migration.js";

function canonicalIdentity(value: string): void {
  if (!value || value.length > 200) throw new Error("The acknowledged desktop identity is invalid.");
}

/** Acknowledged aliases and session-only DM bindings; canonical resources remain authoritative. */
export function createPraxaCatalogImports<Row>(options: {
  readonly aliases?: ReadonlyMap<string, string>;
  readonly preferredConversations?: ReadonlyMap<string, string>;
  readonly assertCurrent: (signal?: AbortSignal) => void;
  readonly isCanonicalId: (id: string) => boolean;
  readonly refresh: (signal?: AbortSignal) => Promise<unknown>;
  readonly getRoster: () => Row[];
  readonly publish: () => Row[];
}) {
  const aliases = new Map(options.aliases);
  const preferredConversations = new Map(options.preferredConversations);
  const openedConversations = new Map<string, string>();

  async function adoptImports(imported: PraxaDesktopImportProjection, signal?: AbortSignal): Promise<Row[]> {
    options.assertCurrent(signal);
    const aliasEntries = [...imported.aliases];
    const preferredEntries = [...imported.preferredConversations];
    for (const [source, target] of aliasEntries) {
      if (!source || source.length > 32768) throw new Error("The acknowledged desktop alias is invalid.");
      canonicalIdentity(target);
      if (aliases.has(source) && aliases.get(source) !== target) {
        throw new Error("An acknowledged desktop agent identity changed. The current cloud chat has been kept.");
      }
    }
    for (const [profile, conversation] of preferredEntries) {
      canonicalIdentity(profile);
      canonicalIdentity(conversation);
      if (preferredConversations.has(profile) && preferredConversations.get(profile) !== conversation) {
        throw new Error("An acknowledged desktop chat identity changed. The current cloud chat has been kept.");
      }
    }
    const changed = aliasEntries.some(([source, target]) => aliases.get(source) !== target)
      || preferredEntries.some(([profile, conversation]) => preferredConversations.get(profile) !== conversation);
    if (!changed) return options.getRoster();
    await options.refresh(signal);
    options.assertCurrent(signal);
    for (const [source, target] of aliasEntries) aliases.set(source, target);
    for (const [profile, conversation] of preferredEntries) preferredConversations.set(profile, conversation);
    return options.publish();
  }

  return {
    preferredConversations: preferredConversations as ReadonlyMap<string, string>,
    openedConversations: openedConversations as ReadonlyMap<string, string>,
    canonicalId(value: string) {
      options.assertCurrent();
      return options.isCanonicalId(value) ? value : aliases.get(value) ?? value;
    },
    bindOpenedProfile(profileId: string, conversationId: string) {
      options.assertCurrent();
      openedConversations.set(profileId, conversationId);
    },
    adoptImports,
    dispose() { aliases.clear(); preferredConversations.clear(); openedConversations.clear(); },
  };
}
