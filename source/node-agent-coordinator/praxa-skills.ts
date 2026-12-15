import type { InstalledPlugin, PraxaClient, Procedure } from "@praxa/agent-sdk";
import { IdSchema } from "@praxa/agent-sdk/contracts";

export interface PraxaSkillContext {
  readonly productId: string;
  readonly conversationId?: string;
}

export interface PraxaSkillsOptions {
  readonly client: PraxaClient;
  readonly userId: string;
  /** Read an owned profile/chat scope without allocating or selecting a conversation. */
  readonly resolveContext: (id: string, signal?: AbortSignal) => Promise<PraxaSkillContext>;
  readonly assertCurrent: () => void;
}

export interface PraxaSkillWorkflow {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly source: "managed";
  readonly pluginId: string;
  readonly isEnabledForAgent: true;
  readonly trigger: null;
  readonly version: number;
  readonly revision: number;
  readonly pluginRevision: number;
  readonly pluginContentRevision: number;
  readonly pluginContentDigest: string;
}

type SkillReference = { readonly plugin: InstalledPlugin; readonly reference: InstalledPlugin["procedures"][number] };
const changedCatalog = () => new Error("The installed plugin skills changed while loading. Reopen Skills to read their current versions.");

/** Imported recipes stay read-only here; displaying or invoking one grants no action authority. */
export function projectPraxaSkill(plugin: InstalledPlugin, reference: SkillReference["reference"],
  procedure: Procedure, userId: string, address: PraxaSkillContext): PraxaSkillWorkflow | null {
  if (!plugin.enabled || plugin.unavailableReason || plugin.userId !== userId || plugin.productId !== address.productId
    || procedure.userId !== userId || procedure.productId !== address.productId
    || procedure.conversationId !== undefined && procedure.conversationId !== address.conversationId
    || procedure.audience.kind !== "personal" || procedure.originKind !== "imported" || procedure.status !== "active"
    || procedure.plugin?.id !== plugin.id || procedure.allowedActions.length !== 0) return null;
  if (procedure.id !== reference.id || procedure.version !== reference.version || procedure.revision !== reference.revision
    || procedure.name !== reference.name || procedure.description !== reference.description
    || procedure.plugin.contentDigest !== plugin.contentDigest) throw changedCatalog();
  return { id: procedure.id, name: procedure.name, description: procedure.description, body: procedure.instructions,
    source: "managed", pluginId: plugin.id, isEnabledForAgent: true, trigger: null,
    version: procedure.version, revision: procedure.revision, pluginRevision: plugin.revision,
    // The plugin's enable-state revision and its content revision are different business facts.
    pluginContentRevision: procedure.plugin.revision, pluginContentDigest: procedure.plugin.contentDigest };
}

/** Legacy workflow reads project the public installed-plugin catalog and its exact procedure bodies. */
export function createPraxaSkills(options: PraxaSkillsOptions) {
  let disposed = false;
  function fence(signal?: AbortSignal): void {
    signal?.throwIfAborted(); options.assertCurrent();
    if (disposed) throw new Error("The Praxa skills account was closed.");
  }
  async function call<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
    fence(signal);
    const result = await work();
    fence(signal);
    return result;
  }
  async function references(address: PraxaSkillContext, signal: AbortSignal): Promise<SkillReference[]> {
    const result: SkillReference[] = [];
    const cursors = new Set<string>(), ids = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await call(() => options.client.plugins.list({ limit: 100, ...(cursor ? { cursor } : {}) }, { signal }), signal);
      for (const plugin of page.items) {
        if (!plugin.enabled || plugin.unavailableReason || plugin.userId !== options.userId || plugin.productId !== address.productId) continue;
        for (const reference of plugin.procedures) {
          if (ids.has(reference.id)) throw changedCatalog();
          ids.add(reference.id);
          result.push({ plugin, reference });
        }
      }
      cursor = page.nextCursor;
      if (cursor && (cursors.has(cursor) || cursors.size >= 100)) {
        throw new Error("The installed plugin skill catalog could not finish loading. Reopen Skills to retry.");
      }
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return result;
  }
  return {
    async dispatch(method: string, raw: unknown, signal: AbortSignal): Promise<{ handled: boolean; value?: unknown }> {
      if (method !== "getAgentWorkflows") return { handled: false };
      fence(signal);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Choose a chat before reading its skills.");
      const desktopId = IdSchema.parse((raw as Record<string, unknown>).id);
      const address = await call(() => options.resolveContext(desktopId, signal), signal);
      const selected = await references(address, signal);
      const workflows: PraxaSkillWorkflow[] = [];
      // Bodies come from the owned public reader, never from a guessed file or empty recipe.
      for (let offset = 0; offset < selected.length; offset += 8) {
        const batch = await Promise.all(selected.slice(offset, offset + 8).map(async ({ plugin, reference }) => {
          const procedure = await call(() => options.client.procedures.get(reference.id, { signal }), signal);
          return projectPraxaSkill(plugin, reference, procedure, options.userId, address);
        }));
        workflows.push(...batch.filter((workflow): workflow is PraxaSkillWorkflow => workflow !== null));
      }
      fence(signal);
      return { handled: true, value: workflows };
    },
    dispose() { disposed = true; },
  };
}
