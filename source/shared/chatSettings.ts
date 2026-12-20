/** Choices that change what replies may send, kept by the main process so it enforces them, not just the window. */
export const localEfforts = ["default", "model", "low", "medium", "high"] as const;
export type LocalEffort = typeof localEfforts[number];

export type ChatSettings = {
  /** Replies, councils, swarms and proofreading use only models on this computer, with no web or cloud tools. */
  privateMode: boolean;
  /** Each request to an API or local model is shown, exactly as it will be sent, before it leaves Martyn. */
  previewRequests: boolean;
  /** "default" uses Martyn's recommendation. "model" always leaves the choice to the runtime. */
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
