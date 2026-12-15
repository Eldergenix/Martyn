// @evidence source/shared/local-tool-permission.ts (exact local action enum)
// @evidence source/host/host-runner-composition.ts#bindLocalPermissionSurface (Ask projection)
// @evidence source/host/extensions/local-tool-permission/local-tool-permission-controller.ts#SETTLED_STATUS_OF_RESOLUTION

/** `allowed` is the host receipt; `allow-once` remains readable in legacy history. */
export type LocalToolPermissionAskStatus = "pending" | "allowed" | "always" | "never" | "denied" | "expired" | "allow-once";

export interface LocalToolPermissionAsk {
  requestId: string;
  status: LocalToolPermissionAskStatus;
  action: unknown;
  target: unknown;
  description?: string;
}

/** Both transcript owners retain the same validated receipt and opaque request values. */
export function projectLocalToolPermissionAsk(value: unknown): LocalToolPermissionAsk | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const ask = value as Record<string, unknown>;
  if (typeof ask.requestId !== "string" || ask.requestId.trim().length === 0) return null;
  const status = ask.status;
  if (status !== "pending" && status !== "allowed" && status !== "always" && status !== "never" && status !== "denied" && status !== "expired" && status !== "allow-once") return null;
  if (ask.description !== undefined && typeof ask.description !== "string") return null;
  return {
    requestId: ask.requestId,
    status,
    action: ask.action,
    target: ask.target,
    ...(ask.description === undefined ? {} : { description: ask.description }),
  };
}

export interface LocalToolPermissionPresentation {
  kind: "run-command" | "send-input" | "read-file" | "list-directory" | "write-file" | "unknown";
  identity: "terminal" | "permissions";
  title: string;
  preview?: { label: "Requested command" | "Input"; value: string };
}

/** Presentation never derives authority from a label, object key, or normalized action. */
export function localToolPermissionPresentation(ask: Pick<LocalToolPermissionAsk, "action" | "target">): LocalToolPermissionPresentation {
  switch (ask.action) {
    case "run-command":
      return {
        kind: "run-command",
        identity: "terminal",
        title: "Run a command on your computer?",
        ...(typeof ask.target === "string" && ask.target.trim().length > 0
          ? { preview: { label: "Requested command", value: ask.target } as const }
          : {}),
      };
    case "send-input":
      return {
        kind: "send-input",
        identity: "terminal",
        title: "Send input to a command on your computer?",
        ...(typeof ask.target === "string" && ask.target.trim().length > 0
          ? { preview: { label: "Input", value: ask.target } as const }
          : {}),
      };
    case "read-file":
      return { kind: "read-file", identity: "permissions", title: "Read a file on your computer?" };
    case "list-directory":
      return { kind: "list-directory", identity: "permissions", title: "List a directory on your computer?" };
    case "write-file":
      return { kind: "write-file", identity: "permissions", title: "Write a file on your computer?" };
    default:
      return { kind: "unknown", identity: "permissions", title: "Allow this local action?" };
  }
}
