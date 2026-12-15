export type OpenAIComputerTarget = "isolated" | "local-desktop";
type Point = { readonly x: number; readonly y: number };
type Modifiers = { readonly keys?: readonly string[] };
export type OpenAIComputerAction =
  | ({ readonly type: "click"; readonly button: "left" | "right" | "wheel" | "back" | "forward" } & Point & Modifiers)
  | ({ readonly type: "double_click" } & Point & Modifiers)
  | ({ readonly type: "move" } & Point)
  | ({ readonly type: "drag"; readonly path: readonly Point[] } & Modifiers)
  | ({ readonly type: "scroll"; readonly scroll_x: number; readonly scroll_y: number } & Point & Modifiers)
  | { readonly type: "type"; readonly text: string }
  | { readonly type: "keypress"; readonly keys: readonly string[] }
  | { readonly type: "wait" | "screenshot" };

export interface OpenAIComputerSafetyCheck {
  readonly id: string;
  readonly code?: string;
  readonly message?: string;
}
export interface OpenAIComputerCall {
  readonly callId: string;
  readonly actions: readonly OpenAIComputerAction[];
  readonly pendingSafetyChecks: readonly OpenAIComputerSafetyCheck[];
}
export interface OpenAIComputerScreenshot {
  readonly imageUrl: string;
  readonly width?: number;
  readonly height?: number;
  readonly displayId?: string;
  /** A known pre-input rejection; the screenshot shows the current state for replanning. */
  readonly actionError?: {
    readonly code: "page_changed";
    /** Completed host steps, which can include two steps for one native scroll action. */
    readonly completedActions: number;
    readonly message: string;
  };
}
export interface OpenAIComputerCallResult extends OpenAIComputerScreenshot {
  readonly acknowledgedSafetyChecks?: readonly OpenAIComputerSafetyCheck[];
}
export type OpenAIComputerExecutor = (call: OpenAIComputerCall, signal?: AbortSignal) => Promise<OpenAIComputerCallResult>;

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value == null || Array.isArray(value)) throw new Error("Invalid computer action.");
  return value as Record<string, unknown>;
}
function number(value: unknown, name: string, maximum = 65_536): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > maximum) throw new Error(`Invalid computer action ${name}.`);
  return value;
}
function point(value: unknown): Point {
  const row = record(value);
  return { x: number(row.x, "x"), y: number(row.y, "y") };
}
function keys(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 8 || value.some(key => typeof key !== "string" || key.length === 0 || key.length > 64 || /[\x00-\x1f]/.test(key))) throw new Error("Invalid computer action keys.");
  return [...value] as string[];
}
function modifiers(row: Record<string, unknown>): Modifiers { return row.keys == null ? {} : { keys: keys(row.keys) }; }

/** Validate the entire batch before any action runs; never forward arbitrary model fields. */
export function parseOpenAIComputerActions(value: unknown): OpenAIComputerAction[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 32) throw new Error("Computer calls require between 1 and 32 actions.");
  const actions = value.map((raw): OpenAIComputerAction => {
    const row = record(raw);
    switch (row.type) {
      case "click":
        if (!["left", "right", "wheel", "back", "forward"].includes(String(row.button))) throw new Error("Invalid computer click button.");
        return { type: "click", button: row.button as "left" | "right" | "wheel" | "back" | "forward", ...point(row), ...modifiers(row) };
      case "double_click": return { type: "double_click", ...point(row), ...modifiers(row) };
      case "move": return { type: "move", ...point(row) };
      case "drag":
        if (!Array.isArray(row.path) || row.path.length < 2 || row.path.length > 128) throw new Error("Invalid computer drag path.");
        return { type: "drag", path: row.path.map(point), ...modifiers(row) };
      case "scroll": return { type: "scroll", ...point(row), scroll_x: number(row.scroll_x, "scroll_x", 4_096), scroll_y: number(row.scroll_y, "scroll_y", 4_096), ...modifiers(row) };
      case "type":
        if (typeof row.text !== "string" || row.text.length > 16_000 || row.text.includes("\0")) throw new Error("Invalid computer typing text.");
        return { type: "type", text: row.text };
      case "keypress": return { type: "keypress", keys: keys(row.keys) };
      case "wait": case "screenshot": return { type: row.type };
      default: throw new Error(`Unsupported computer action: ${String(row.type)}.`);
    }
  });
  if (actions.reduce((total, action) => total + (action.type === "type" ? action.text.length : 0), 0) > 32_000) throw new Error("Computer call typing exceeds the batch limit.");
  return actions;
}

export function parseOpenAIComputerCall(value: unknown): OpenAIComputerCall {
  const row = record(value);
  const callId = row.call_id ?? row.callId;
  if (typeof callId !== "string" || !callId || callId.length > 200 || /[\x00-\x1f]/.test(callId)) throw new Error("Invalid computer call ID.");
  const rawChecks = row.pending_safety_checks ?? row.pendingSafetyChecks ?? [];
  if (!Array.isArray(rawChecks) || rawChecks.length > 16) throw new Error("Invalid computer safety checks.");
  const pendingSafetyChecks = rawChecks.map(raw => {
    const check = record(raw);
    if (typeof check.id !== "string" || !check.id || check.id.length > 200) throw new Error("Invalid computer safety check ID.");
    if (check.code != null && (typeof check.code !== "string" || check.code.length > 200)) throw new Error("Invalid computer safety check code.");
    if (check.message != null && (typeof check.message !== "string" || check.message.length > 4_096)) throw new Error("Invalid computer safety check message.");
    return { id: check.id, ...(check.code == null ? {} : { code: check.code as string }), ...(check.message == null ? {} : { message: check.message as string }) };
  });
  if (new Set(pendingSafetyChecks.map(check => check.id)).size !== pendingSafetyChecks.length) throw new Error("Duplicate computer safety check ID.");
  return { callId, actions: parseOpenAIComputerActions(row.actions ?? (row.action == null ? undefined : [row.action])), pendingSafetyChecks };
}

export function assertOpenAIComputerScreenshot(value: unknown): asserts value is OpenAIComputerCallResult {
  const row = record(value);
  if (typeof row.imageUrl !== "string" || row.imageUrl.length > 12_000_000 || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(row.imageUrl)) throw new Error("The computer executor did not return a screenshot.");
  if (row.actionError != null) {
    const error = record(row.actionError);
    if (error.code !== "page_changed" || typeof error.completedActions !== "number" || !Number.isInteger(error.completedActions) || error.completedActions < 0 || error.completedActions > 64 || typeof error.message !== "string" || error.message.length === 0 || error.message.length > 4_096) throw new Error("The computer executor returned an invalid recovery result.");
  }
}

export function describeOpenAIComputerActions(actions: readonly OpenAIComputerAction[]): string {
  return actions.map(action => {
    switch (action.type) {
      case "click": return `${action.button} click at (${action.x}, ${action.y})`;
      case "double_click": return `Double click at (${action.x}, ${action.y})`;
      case "move": return `Move pointer to (${action.x}, ${action.y})`;
      case "drag": return `Drag from (${action.path[0]!.x}, ${action.path[0]!.y}) to (${action.path.at(-1)!.x}, ${action.path.at(-1)!.y})`;
      case "scroll": return `Scroll at (${action.x}, ${action.y}) by (${action.scroll_x}, ${action.scroll_y})`;
      case "type": return `Type ${JSON.stringify(action.text)}`;
      case "keypress": return `Press ${action.keys.join(" + ")}`;
      case "wait": return "Wait briefly";
      case "screenshot": return "Capture the screen";
    }
  }).join("\n");
}
