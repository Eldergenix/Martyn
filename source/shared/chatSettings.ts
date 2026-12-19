/** Choices that change what replies may send, kept by the main process so it enforces them, not just the window. */
export type LocalEffort = "default" | "low" | "medium" | "high";
export const localEfforts: readonly LocalEffort[] = ["default", "low", "medium", "high"];

export type ChatSettings = {
  /** Replies, councils, swarms and proofreading use only models on this computer, with no web or cloud tools. */
  privateMode: boolean;
  /** Each request to an API or local model is shown, exactly as it will be sent, before it leaves Martyn. */
  previewRequests: boolean;
  /** Reasoning effort sent to local runtimes, in the form each one reads. "default" sends none. */
  localEffort: LocalEffort;
};
export const defaultChatSettings: ChatSettings = { privateMode: false, previewRequests: false, localEffort: "default" };

/** One request as Martyn is about to send it. */
export type RequestPreview = {
  id: string;
  destination: string;
  model: string;
  label: string;
  /** Extra fields such as reasoning effort. */
  fields: Record<string, unknown>;
  system: string;
  messages: { role: string; content: string }[];
  tools: { name: string; description: string; parameters: unknown }[];
};
