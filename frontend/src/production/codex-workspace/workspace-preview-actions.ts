import { useEffect, useRef, useState } from "react";
import { workspaceFileError } from "./workspace-files";

export interface WorkspacePreviewOwner { active: boolean }
interface ActionResult { owner: WorkspacePreviewOwner; status: "pending" | "succeeded" | "failed"; error?: string }

/** Single-flight actions retain the exact preview owner through async settlement. */
export function useWorkspacePreviewAction(owner: WorkspacePreviewOwner) {
  const renderedOwner = useRef(owner);
  renderedOwner.current = owner;
  const request = useRef<{ owner: WorkspacePreviewOwner } | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);
  const current = result?.owner === owner ? result : null;
  useEffect(() => {
    if (current?.status !== "succeeded") return;
    const timeout = window.setTimeout(() => {
      if (owner.active && renderedOwner.current === owner) setResult(previous => previous === current ? null : previous);
    }, 2_000);
    return () => window.clearTimeout(timeout);
  }, [current, owner]);

  const run = async (operation: (assertCurrent: () => void) => unknown | Promise<unknown>) => {
    if (!owner.active || renderedOwner.current !== owner || request.current?.owner === owner) return;
    const flight = { owner };
    request.current = flight;
    setResult({ owner, status: "pending" });
    const assertCurrent = () => {
      if (!owner.active || renderedOwner.current !== owner || request.current !== flight) throw new Error("The file preview changed.");
    };
    try {
      assertCurrent();
      const value = await operation(assertCurrent);
      assertCurrent();
      if (value === false) throw new Error("The action was not completed.");
      setResult({ owner, status: "succeeded" });
    } catch (cause) {
      if (owner.active && renderedOwner.current === owner && request.current === flight) setResult({ owner, status: "failed", error: workspaceFileError(cause) });
    } finally {
      if (request.current === flight) request.current = null;
    }
  };
  return { status: current?.status ?? "idle", error: current?.error, run };
}
