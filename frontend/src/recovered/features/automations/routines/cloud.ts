import type { Grant, Routine } from "@praxa/agent-sdk";

export interface CloudRoutineFields {
  readonly harness?: 'platform';
  readonly conversationId: string;
  readonly grantId?: string | undefined;
  readonly timezone: string;
  readonly expiresAt: string;
  readonly selectedAccountIds?: readonly string[];
  readonly attachmentIds?: readonly string[];
  readonly dataScope?: readonly string[];
  readonly notificationPolicy?: Routine["notificationPolicy"];
  readonly budget?: Routine["budget"];
  readonly expectedRevision?: number;
  readonly status?: Routine["status"];
  readonly intentId?: string;
  readonly consent?: { readonly readContext: true; readonly maxOperations: number };
  readonly maxOperations?: number;
}

export interface CloudRoutineSources {
  readonly harness?: 'platform';
  readonly managedBy: "praxa-cloud";
  readonly conversationId: string;
  readonly timezone: string;
  readonly grants: readonly Grant[];
  readonly subscriptions: readonly { id: string; grantId: string; accountId: string; label: string;
    source: "calendar" | "connector"; eventType: string }[];
  readonly accounts?: readonly { id: string; label: string }[];
  readonly accountsUnavailable?: boolean;
}

export interface CloudRoutineClient {
  call(method: string, args?: unknown): Promise<unknown>;
}

export function parseCloudRoutineFields(value: unknown): CloudRoutineFields | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  if (typeof row.conversationId !== "string" || typeof row.timezone !== "string" || typeof row.expiresAt !== "string") return undefined;
  return value as CloudRoutineFields;
}
