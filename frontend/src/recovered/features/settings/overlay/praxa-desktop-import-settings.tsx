import { useEffect, useRef, useState } from "react";
import type { ProductionCoordinatorClient } from "../../../../production/coordinator-client";
import type { PraxaDesktopImportStatus } from "../../../../../../source/shared/praxa-desktop-import";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { SettingsGroup } from "./computer-view-internals";

function importStatus(value: unknown): PraxaDesktopImportStatus {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The desktop import status is unavailable.");
  const status = value as PraxaDesktopImportStatus;
  if (!["disabled", "pending", "capturing", "importing", "complete", "no-source", "failed"].includes(status.phase)
    || typeof status.retryable !== "boolean" || status.legacyDataRetained !== true
    || typeof status.updatedAt !== "string" || !Number.isFinite(Date.parse(status.updatedAt))
    || !status.acknowledged || typeof status.acknowledged !== "object") {
    throw new Error("The desktop import status is unavailable.");
  }
  for (const key of ["aliases", "preferredConversations", "agents", "conversations", "messages", "batches"] as const) {
    const count = status.acknowledged[key];
    if (count === null && key !== "aliases" && key !== "preferredConversations") continue;
    if (!Number.isSafeInteger(count) || (count as number) < 0) throw new Error("The desktop import counts are unavailable.");
  }
  if (status.error && (typeof status.error.message !== "string" || status.error.message.length > 4_096)) {
    throw new Error("The desktop import error is unavailable.");
  }
  return status;
}

const phaseText: Record<PraxaDesktopImportStatus["phase"], string> = {
  disabled: "Praxa starts with fresh conversations. Saved local history is retained.",
  pending: "Checking saved desktop agents and chats…",
  capturing: "Reading saved desktop agents and chats…",
  importing: "Adding saved desktop agents and chats to your Praxa account…",
  complete: "Your saved desktop agents and chats are available to this Praxa account.",
  "no-source": "There are no saved desktop agents or chats to import.",
  failed: "The import has not finished. Your saved local data is retained, and your cloud workspace remains available.",
};

export function PraxaDesktopImportSettings({ client }: { client: ProductionCoordinatorClient | null }) {
  const [status, setStatus] = useState<PraxaDesktopImportStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const owner = useRef(0);
  useEffect(() => {
    owner.current++;
    let live = true, revision = 0;
    setStatus(null); setError(null); setBusy(false);
    if (!client) return () => { live = false; owner.current++; };
    const refresh = () => {
      const epoch = owner.current;
      const request = ++revision;
      void client.call("getPraxaDesktopImportStatus").then(value => {
        if (live && request === revision && owner.current === epoch) { setStatus(importStatus(value)); setError(null); }
      }).catch(reason => {
        if (live && request === revision && owner.current === epoch) setError(reason instanceof Error ? reason.message : String(reason));
      });
    };
    const stopStatus = client.subscribe("praxa-desktop-import", value => {
      if (!live) return;
      revision++;
      try { setStatus(importStatus(value)); setError(null); }
      catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    });
    const stopTransport = client.subscribeTransport(state => {
      owner.current++;
      revision++; setStatus(null); setError(null); setBusy(false);
      if (state === "connected") refresh();
    });
    refresh();
    return () => { live = false; owner.current++; stopStatus(); stopTransport(); };
  }, [client]);

  const retry = async () => {
    if (!client || busy || !status?.retryable) return;
    const epoch = owner.current;
    setBusy(true); setError(null);
    try {
      const next = importStatus(await client.call("retryPraxaDesktopImport"));
      if (owner.current === epoch) setStatus(next);
    } catch (reason) {
      if (owner.current === epoch) setError(reason instanceof Error ? reason.message : String(reason));
    } finally { if (owner.current === epoch) setBusy(false); }
  };

  return <SettingsGroup title="Saved desktop agents and chats">
    <p role="status" className="sand-settings-description">{status ? phaseText[status.phase] : "Connect to your Praxa account to check saved desktop data."}</p>
    {status?.phase === "importing" && status.acknowledged.messages !== null ? <p className="sand-settings-description">{status.acknowledged.messages.toLocaleString()} messages confirmed.</p> : null}
    {status?.error ? <p role="alert" className="sand-settings-error">{status.error.message}</p> : null}
    {error ? <p role="alert" className="sand-settings-error">{error}</p> : null}
    {status?.retryable ? <SandButton disabled={busy || !client} onClick={() => void retry()} size="md" variant="secondary">{busy ? "Retrying…" : "Retry"}</SandButton> : null}
  </SettingsGroup>;
}
