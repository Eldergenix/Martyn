import type { SandSettingsStore } from "../shared/node/settings/sand-settings-store.js";
import { isSandAgentModelSelection } from "../shared/agents/sand-agent-model.js";
import { isValidIanaTimeZone } from "../shared/timezone.js";
import { normalizeSandAutoReviewInstructions } from "../shared/sand-auto-review-instructions.js";
import { normalizeSandLocalToolPermission } from "../shared/local-tool-permission.js";

/** Desktop presentation settings remain local; cloud grants are owned by Praxa. */
export function createPraxaHostPreferences(settings: SandSettingsStore, canonicalId: (id: string) => string) {
  const read = () => ({
    mcpCustomInstructionsAccountScope: settings.getMcpCustomInstructionsAccountScope(),
    agentDefaultModel: settings.getAgentDefaultModel() ?? null,
    computerUseModel: settings.getComputerUseModel() ?? null,
    pinnedAgentIds: settings.getPinnedAgentIds()?.map(canonicalId) ?? null,
    sidebarSections: settings.getSidebarSections()?.map(section => ({ ...section, agentIds: section.agentIds.map(canonicalId) })) ?? null,
    autoReviewInstructions: settings.getAutoReviewInstructions(),
    localToolPermission: settings.getLocalToolPermission(),
    localToolPermissionCeiling: settings.getLocalToolPermissionCeiling(),
    userTimeZone: settings.getDetectedUserTimeZone(), userTimeZoneOverride: settings.getUserTimeZoneOverride() ?? "",
    mcpBoxServers: [], mcpCustomInstructions: {}, mcpCustomInstructionsByServerId: {}, mcpDisabledToolsByServerId: {},
    managedBy: "praxa", boxRuntime: "e2b",
  });
  return {
    dispatch(method: string, raw: unknown): { handled: boolean; value?: unknown } {
      if (method !== "getHostSettings" && method !== "setHostSettings" && method !== "setBoxSecrets") return { handled: false };
      if (method === "setBoxSecrets") return { handled: true, value: { synced: false, managedBy: "praxa" } };
      const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
      if (method === "setHostSettings") {
        if (isSandAgentModelSelection(value.agentDefaultModel)) settings.setAgentDefaultModel(value.agentDefaultModel);
        if (isSandAgentModelSelection(value.computerUseModel)) settings.setComputerUseModel(value.computerUseModel);
        if (Array.isArray(value.pinnedAgentIds) && value.pinnedAgentIds.every(id => typeof id === "string")) settings.setPinnedAgentIds(value.pinnedAgentIds.map(canonicalId));
        if (Array.isArray(value.sidebarSections)) settings.setSidebarSections(value.sidebarSections);
        if (value.autoReviewInstructions && typeof value.autoReviewInstructions === "object") settings.setAutoReviewInstructions(normalizeSandAutoReviewInstructions(value.autoReviewInstructions));
        if (value.localToolPermission !== undefined) settings.setLocalToolPermission(normalizeSandLocalToolPermission(value.localToolPermission));
        if (typeof value.userTimeZone === "string" && isValidIanaTimeZone(value.userTimeZone)) settings.setUserTimeZone(value.userTimeZone);
        if (typeof value.userTimeZoneOverride === "string" && (!value.userTimeZoneOverride || isValidIanaTimeZone(value.userTimeZoneOverride))) settings.setUserTimeZoneOverride(value.userTimeZoneOverride || undefined);
      }
      return { handled: true, value: read() };
    },
  };
}
