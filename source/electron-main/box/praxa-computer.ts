import type { ComputerOperationContext, PraxaClient } from "@praxa/agent-sdk";
import { BrowserActionSchema, BrowserHumanInputRequestSchema, BrowserResumeRequestSchema,
  ComputerSchema, IdSchema, IdempotencyKeySchema, OperationRequestSchema, OperationSchema, SandboxOperationArgumentsSchemas,
  type Computer, type JsonObject, type Operation } from "@praxa/agent-sdk/contracts";
import { readPraxaComputerFrame } from "./praxa-computer-frame.js";

export type { PraxaComputerFrame } from "./praxa-computer-frame.js";
export interface PraxaComputerSession { readonly userId: string; readonly epoch: string | number }
export interface PraxaComputerAdapterOptions {
  /** The client must bind token acquisition to this captured owner. */
  readonly getClient: (userId: string) => PraxaClient;
  readonly getSession: () => PraxaComputerSession | undefined;
}
interface CallScope {
  readonly client: PraxaClient;
  readonly assertCurrent: () => void;
  readonly signal?: AbortSignal;
}
type Arguments = Readonly<Record<string, unknown>>;

function argumentsRecord(value: unknown): Arguments {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Computer arguments must be an object.");
  return value as Arguments;
}

function readyComputer(value: unknown): Computer & { generation: string } {
  const computer = ComputerSchema.parse(value);
  if (computer.state !== "running" || !computer.generation) throw new Error("Wake your Praxa Computer before using it.");
  return { ...computer, generation: computer.generation };
}

function operationContext(value: unknown): ComputerOperationContext {
  const record = argumentsRecord(value);
  const idempotencyKey = IdempotencyKeySchema.parse(record.idempotencyKey);
  const conversationId = record.conversationId === undefined ? undefined : IdSchema.parse(record.conversationId);
  return { idempotencyKey, ...(conversationId ? { conversationId } : {}) };
}

/** Files from both products use the canonical /workspace; this is not an isolation grant. */
export function praxaWorkspacePath(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 4096 || value.includes("\0")) throw new Error("Choose a valid Computer workspace path.");
  const input = value.startsWith("/") ? value : `/workspace/${value}`;
  const parts: string[] = [];
  for (const part of input.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop(); else parts.push(part);
  }
  const path = `/${parts.join("/")}`;
  if (path !== "/workspace" && !path.startsWith("/workspace/")) throw new Error("Choose a path inside your Praxa Computer workspace.");
  return path;
}

function actionInput(action: string, value: unknown): JsonObject {
  if (action === "browser" || action === "desktop") return BrowserActionSchema.parse(value);
  if (!Object.hasOwn(SandboxOperationArgumentsSchemas, action)) throw new Error("This Praxa Computer action is unavailable.");
  const name = action as keyof typeof SandboxOperationArgumentsSchemas;
  const input = argumentsRecord(value);
  const scoped = name === "exec" ? { ...input, cwd: praxaWorkspacePath(input.cwd ?? "/workspace") }
    : { ...input, path: praxaWorkspacePath(input.path) };
  return SandboxOperationArgumentsSchemas[name].parse(scoped);
}

function resource(computer: Computer & { generation: string }) {
  return { kind: "computer" as const, id: computer.id, revision: computer.revision, generation: computer.generation };
}

async function execute(scope: CallScope, args: Arguments): Promise<Operation> {
  const computer = readyComputer(args.computer);
  const action = typeof args.action === "string" ? args.action : "";
  const input = OperationRequestSchema.parse({ ...operationContext(args.context), resource: resource(computer),
    capability: "computer", action, arguments: actionInput(action, args.input) });
  scope.assertCurrent();
  return scope.client.operations.execute(input, { signal: scope.signal });
}

async function control(scope: CallScope, method: string, args: Arguments): Promise<Operation> {
  const computer = readyComputer(args.computer);
  const context = operationContext(args.context);
  scope.assertCurrent();
  if (method === "takePraxaComputerControl") return scope.client.computer.takeover(resource(computer), context, { signal: scope.signal });
  if (method === "inputPraxaComputer") {
    const input = BrowserHumanInputRequestSchema.parse({ leaseId: args.leaseId, event: args.event });
    return scope.client.computer.input(resource(computer), input, context, { signal: scope.signal });
  }
  const input = BrowserResumeRequestSchema.parse({ leaseId: args.leaseId });
  return scope.client.computer.resume(resource(computer), input, context, { signal: scope.signal });
}

async function frame(scope: CallScope, args: Arguments) {
  const computer = readyComputer(args.computer);
  const operation = await scope.client.operations.get(IdSchema.parse(args.operationId), { signal: scope.signal });
  scope.assertCurrent();
  return readPraxaComputerFrame({ ...scope, computer, operation });
}

function assertSameOperation(original: Operation, current: Operation) {
  const fields = ["id", "capability", "action", "conversationId", "submissionId", "humanIntent",
    "selectedAccountId", "accountRevision", "grantId", "approvalId", "idempotencyKey", "actionFingerprint", "snapshotFingerprint"] as const;
  const sameResource = original.resource?.kind === "computer" && current.resource?.kind === "computer"
    && original.resource.id === current.resource.id && original.resource.revision === current.resource.revision
    && original.resource.generation === current.resource.generation;
  const sameNativeSource = original.resource === undefined && current.resource === undefined
    && typeof original.conversationId === "string" && original.conversationId.trim().length > 0
    && typeof original.submissionId === "string" && original.submissionId.trim().length > 0;
  if (fields.some(field => original[field] !== current[field]) || current.capability !== "computer"
    || (!sameResource && !sameNativeSource)) {
    throw new Error("The saved operation does not match this Computer request.");
  }
}

async function reconcile(scope: CallScope, args: Arguments): Promise<Operation> {
  const original = OperationSchema.parse(args.operation);
  const saved = await scope.client.operations.get(original.id, { signal: scope.signal });
  scope.assertCurrent();
  assertSameOperation(original, saved);
  if (saved.state !== "needs_reconciliation" && saved.state !== "outcome_unknown") return saved;
  const captured = readyComputer(args.computer);
  const assertComputer = async () => {
    const current = readyComputer(await scope.client.computer.get({ signal: scope.signal }));
    scope.assertCurrent();
    if (current.id !== captured.id || current.generation !== captured.generation ||
      (saved.resource !== undefined && (saved.resource.kind !== "computer" || saved.resource.id !== current.id ||
        saved.resource.generation !== current.generation))) {
      throw new Error("The saved operation belongs to a different Computer generation.");
    }
  };
  await assertComputer();
  // This observes the original protected journal; it never executes the action again.
  // Native sources have no public resource: the authenticated server resolves and validates
  // the ORIGINAL submission runtimeBinding/generation before reading its journal.
  const reconciled = await scope.client.operations.reconcile(saved.id, { signal: scope.signal });
  scope.assertCurrent();
  assertSameOperation(saved, reconciled);
  await assertComputer();
  return reconciled;
}

/** E2B is reached through Praxa's canonical owner and governed SDK, never an E2B key or a second VM. */
export function createPraxaComputerAdapter(options: PraxaComputerAdapterOptions) {
  const run = async <T>(action: (scope: CallScope) => Promise<T>, signal?: AbortSignal): Promise<T> => {
    const session = options.getSession();
    if (!session) throw new Error("Sign in to your Praxa account to use its Computer.");
    const { userId, epoch } = session;
    const assertCurrent = () => {
      signal?.throwIfAborted();
      const current = options.getSession();
      if (!current || current.userId !== userId || current.epoch !== epoch) throw new Error("The signed-in Praxa account changed.");
    };
    assertCurrent();
    const result = await action({ client: options.getClient(userId), assertCurrent, signal });
    assertCurrent();
    return result;
  };
  return {
    dispatch(method: string, rawArgs?: unknown, signal?: AbortSignal): Promise<unknown> {
      const args = argumentsRecord(rawArgs);
      return run(async (scope) => {
        switch (method) {
          case "getPraxaComputerStatus": return scope.client.computer.get({ signal });
          case "wakePraxaComputer": return scope.client.computer.wake({ signal });
          case "executePraxaComputerAction": return execute(scope, args);
          case "navigatePraxaComputer": return execute(scope, { ...args, action: "browser", input: { action: "navigate", url: args.url } });
          case "takePraxaComputerControl": case "inputPraxaComputer": case "resumePraxaComputer": return control(scope, method, args);
          case "getPraxaComputerOperation": return scope.client.operations.get(IdSchema.parse(args.operationId), { signal });
          case "reconcilePraxaComputerOperation": return reconcile(scope, args);
          case "getPraxaComputerFrame": return frame(scope, args);
          default: throw new Error("This Praxa Computer method is unavailable.");
        }
      }, signal);
    },
  };
}
