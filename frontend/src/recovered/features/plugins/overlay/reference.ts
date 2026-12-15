import type { McpServerSummary } from "../../../contracts/desktop-bridge";
import type { PluginBrowserItem } from "./browser";
import { pluginBrowserServerItem } from "./desktop";
import { groupPluginServerAccounts, type PluginPrivateSkill } from "./model";

/** A sent context reference carries machine identity; its visible label is never a lookup key. */
export type PluginsInitialReference =
  | { kind: "plugin"; pluginId: string }
  | ({ kind: "app" } & (
      | { serverId: string; providerIdentifier?: string }
      | { serverId?: string; providerIdentifier: string }
    ))
  | { kind: "skill"; agentId: string; workflowId: string };

export type PluginsReferenceResolution =
  | { status: "ready"; item: PluginBrowserItem; skill?: never }
  | { status: "ready"; skill: PluginPrivateSkill; item?: never }
  | { status: "loading" | "error" | "unavailable"; message: string };

export interface PluginsReferenceData {
  items: readonly PluginBrowserItem[];
  servers?: readonly McpServerSummary[];
  catalog?: readonly { id: string; name?: string; iconUrl?: string }[];
  catalogLoading?: boolean;
  catalogError?: string | null;
  privateSkills?: readonly PluginPrivateSkill[];
  privateSkillsAgentId?: string | null;
  privateSkillsLoading?: boolean;
  privateSkillsError?: string | null;
}

export function pluginsReferenceKey(reference: PluginsInitialReference): string {
  return JSON.stringify(reference.kind === "plugin" ? [reference.kind, reference.pluginId]
    : reference.kind === "skill" ? [reference.kind, reference.agentId, reference.workflowId]
      : [reference.kind, reference.serverId ?? null, reference.providerIdentifier ?? null]);
}

export function pluginsReferenceIdentity(reference: PluginsInitialReference): string {
  return reference.kind === "plugin" ? reference.pluginId
    : reference.kind === "skill" ? `${reference.workflowId} · Chat ${reference.agentId}`
      : reference.serverId ?? reference.providerIdentifier ?? "";
}

function missingCatalogReference(data: PluginsReferenceData, kind: "app" | "plugin"): PluginsReferenceResolution {
  if (data.catalogLoading) return { status: "loading", message: `Loading ${kind} details…` };
  if (data.catalogError) return { status: "error", message: data.catalogError };
  return { status: "unavailable", message: kind === "app"
    ? "This app reference is unavailable among your connected apps."
    : "This plugin reference is unavailable in your current catalog." };
}

// Codex plugin-detail-page#pa/Oa resolves an explicit identity before rendering
// the shared detail and keeps loading, failed, missing, and ready states distinct.
export function resolvePluginsReference(reference: PluginsInitialReference, data: PluginsReferenceData): PluginsReferenceResolution {
  if (reference.kind === "skill") {
    if (data.privateSkillsAgentId !== reference.agentId) {
      return { status: "unavailable", message: "This skill's source chat is unavailable." };
    }
    if (data.privateSkillsLoading) return { status: "loading", message: "Loading this chat’s skill…" };
    if (data.privateSkillsError) return { status: "error", message: data.privateSkillsError };
    const skill = data.privateSkills?.find((entry) => entry.id === reference.workflowId);
    return skill == null
      ? { status: "unavailable", message: "This skill reference is unavailable in its source chat." }
      : { status: "ready", skill };
  }
  if (reference.kind === "plugin") {
    const item = data.items.find((entry) => entry.kind === "plugin" && entry.id === reference.pluginId);
    return item == null ? missingCatalogReference(data, "plugin") : { status: "ready", item };
  }

  const servers = data.servers ?? [];
  let server: McpServerSummary | undefined;
  if (reference.serverId != null) {
    // An account-qualified reference must never fall back to another account.
    server = servers.find((entry) => entry.id === reference.serverId);
  } else {
    const direct = servers.filter((entry) => entry.id === reference.providerIdentifier || entry.serverIdentifier === reference.providerIdentifier);
    const matches = direct.length > 0 ? direct : servers.filter((entry) => entry.rowServerIdentifier === reference.providerIdentifier);
    const groups = groupPluginServerAccounts(matches);
    if (groups.size === 1) server = [...groups.values()][0][0];
  }
  if (server == null) return missingCatalogReference(data, "app");
  const accounts = groupPluginServerAccounts(servers).get(server.rowServerIdentifier || server.id) ?? [server];
  const metadata = data.catalog?.find((entry) => entry.id === (server.pluginId ?? server.id));
  const groupItem = data.items.find((entry) => entry.kind === "server" && accounts.some((account) => account.id === entry.id));
  return { status: "ready", item: { ...pluginBrowserServerItem(server, accounts, metadata), ...(groupItem?.busy ? { busy: true } : {}) } };
}
