import { useEffect, useState } from "react";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import type { PraxaDesktopImportStatus } from "../../../../source/shared/praxa-desktop-import";

function readAliases(value: unknown): ReadonlyMap<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid imported agent identities.");
  const aliases = Reflect.get(value, "aliases");
  if (!aliases || typeof aliases !== "object" || Array.isArray(aliases)) throw new Error("Invalid imported agent identities.");
  const entries = Object.entries(aliases);
  if (entries.length > 20_000 || entries.some(([source, target]) => !source || source.length > 1_024
    || typeof target !== "string" || !target || target.length > 1_024)) throw new Error("Invalid imported agent identities.");
  return new Map(entries as [string, string][]);
}

function readPhase(value: unknown): PraxaDesktopImportStatus["phase"] {
  const phase = value && typeof value === "object" ? Reflect.get(value, "phase") : undefined;
  if (!["disabled", "pending", "capturing", "importing", "complete", "no-source", "failed"].includes(phase)) throw new Error("Invalid desktop import phase.");
  return phase as PraxaDesktopImportStatus["phase"];
}

/** Resolve retained local selections only after their acknowledged cloud record is visible. */
export function usePraxaImportSelection(options: {
  client: ProductionCoordinatorClient | null;
  enabled: boolean;
  accountKey: string | null;
  selectedId: string;
  agents: readonly { id: string }[];
  readyToResolve: boolean;
  onResolve(sourceId: string, canonicalId: string): void;
}) {
  const [snapshot, setSnapshot] = useState<{ accountKey: string; aliases: ReadonlyMap<string, string>; phase: PraxaDesktopImportStatus["phase"] | null } | null>(null);
  const { client, enabled, accountKey, selectedId, agents, readyToResolve, onResolve } = options;
  useEffect(() => {
    let live = true, aliasRevision = 0, phaseRevision = 0;
    setSnapshot(null);
    if (!enabled || !client || !accountKey) return () => { live = false; };
    const merge = (patch: Partial<NonNullable<typeof snapshot>>) => setSnapshot(previous => ({
      aliases: new Map(), phase: null, ...(previous?.accountKey === accountKey ? previous : {}), ...patch, accountKey,
    }));
    const refresh = () => {
      const request = ++aliasRevision, phaseRequest = ++phaseRevision;
      void client.call("getPraxaDesktopImportAliases").then(value => {
        if (live && request === aliasRevision) merge({ aliases: readAliases(value) });
      }).catch(() => { /* The import status panel reports unavailable or unconfirmed data. */ });
      void client.call("getPraxaDesktopImportStatus").then(value => {
        if (live && phaseRequest === phaseRevision) merge({ phase: readPhase(value) });
      }).catch(() => { if (live && phaseRequest === phaseRevision) merge({ phase: "failed" }); });
    };
    const stopAliases = client.subscribe("praxa-desktop-import-aliases", value => {
      if (!live) return;
      aliasRevision++;
      try { merge({ aliases: readAliases(value) }); }
      catch { merge({ aliases: new Map() }); }
    });
    const stopStatus = client.subscribe("praxa-desktop-import", value => {
      if (!live) return;
      phaseRevision++;
      try { merge({ phase: readPhase(value) }); }
      catch { merge({ phase: "failed" }); }
    });
    const stopTransport = client.subscribeTransport(state => {
      aliasRevision++; phaseRevision++; setSnapshot(null);
      if (state === "connected") refresh();
    });
    refresh();
    return () => { live = false; aliasRevision++; phaseRevision++; stopAliases(); stopStatus(); stopTransport(); };
  }, [client, enabled, accountKey]);
  useEffect(() => {
    if (!enabled || !readyToResolve || !accountKey || snapshot?.accountKey !== accountKey || !selectedId
      || snapshot.phase == null || snapshot.phase === "disabled") return;
    if (agents.some(agent => agent.id === selectedId)) return;
    const target = snapshot.aliases.get(selectedId);
    if (target && target !== selectedId && agents.some(agent => agent.id === target)) onResolve(selectedId, target);
  }, [enabled, readyToResolve, accountKey, snapshot, selectedId, agents, onResolve]);
  return enabled && Boolean(accountKey) && (!readyToResolve || snapshot == null || snapshot.accountKey !== accountKey
    || snapshot.phase == null
    || ["pending", "capturing", "importing"].includes(snapshot.phase)
    || snapshot.phase !== "disabled" && snapshot.aliases.has(selectedId) && !agents.some(agent => agent.id === selectedId)
      && agents.some(agent => agent.id === snapshot.aliases.get(selectedId)));
}
