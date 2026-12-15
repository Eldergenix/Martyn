/** Desktop IPC for the visible browser in the current conversation. */
export const CHAT_BROWSER_CHANNEL = "sand:chat-browser";

export interface ChatBrowserRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ChatBrowserElement {
  readonly id: string;
  readonly tag: string;
  readonly label: string;
  readonly text: string;
  /** Context only. This selector is never accepted as an executable input. */
  readonly selector: string;
  readonly rect?: ChatBrowserRect;
}

export interface ChatBrowserSelection {
  readonly snapshotId: string;
  readonly elementId: string;
  readonly url: string;
  readonly title: string;
  readonly tag: string;
  readonly label: string;
  readonly text: string;
  readonly selector: string;
  readonly rect?: ChatBrowserRect;
}

export interface ChatBrowserSession {
  readonly sessionId: string;
  readonly conversationId: string;
  readonly browserId: string;
  readonly guestId: number;
  readonly url: string;
  readonly title: string;
}

export interface ChatBrowserSnapshot {
  readonly sessionId: string;
  readonly conversationId: string;
  readonly snapshotId: string;
  readonly url: string;
  readonly title: string;
  /** Untrusted website text, excluding form values and credential fields. */
  readonly textContent: string;
  readonly elements: readonly ChatBrowserElement[];
  readonly selection: ChatBrowserSelection | null;
}

export type ChatBrowserAction =
  | { readonly type: "navigate"; readonly url: string }
  | { readonly type: "click"; readonly snapshotId: string; readonly elementId: string }
  | { readonly type: "fill"; readonly snapshotId: string; readonly elementId: string; readonly value: string }
  | { readonly type: "press"; readonly snapshotId: string; readonly elementId: string; readonly key: string }
  | { readonly type: "scroll"; readonly direction: "up" | "down"; readonly amount?: number }
  | { readonly type: "back" | "forward" | "reload" };

export interface ChatBrowserApprovalRequest {
  readonly sessionId: string;
  readonly conversationId: string;
  readonly browserId: string;
  readonly guestId: number;
  readonly toolCallId: string;
  readonly taskPrompt: string;
  readonly url: string;
  readonly title: string;
  readonly action: ChatBrowserAction;
  readonly target?: ChatBrowserElement;
  readonly reason?: string;
}

export interface ChatBrowserRequests {
  readonly register: { readonly conversationId: string; readonly guestId: number; readonly browserId: string };
  readonly unregister: { readonly sessionId: string };
  readonly setSelectionMode: { readonly sessionId: string; readonly enabled: boolean };
  readonly getSelectionMode: { readonly sessionId: string };
  readonly getSelection: { readonly sessionId: string };
  readonly snapshot: { readonly conversationId: string; readonly sessionId: string };
  readonly readChatBrowser: { readonly conversationId: string; readonly sessionId: string };
  readonly executeChatBrowserAction: {
    readonly conversationId: string;
    readonly sessionId: string;
    readonly toolCallId: string;
    readonly taskPrompt: string;
    readonly action: ChatBrowserAction;
  };
  readonly cancelChatBrowserAction: { readonly toolCallId: string };
}

export interface ChatBrowserReplies {
  readonly register: ChatBrowserSession;
  readonly unregister: void;
  readonly setSelectionMode: { readonly enabled: boolean };
  readonly getSelectionMode: { readonly enabled: boolean };
  readonly getSelection: ChatBrowserSelection | null;
  readonly snapshot: ChatBrowserSnapshot;
  readonly readChatBrowser: ChatBrowserSnapshot;
  readonly executeChatBrowserAction: ChatBrowserSnapshot;
  readonly cancelChatBrowserAction: void;
}

export interface ChatBrowserBridge {
  dispatch<Action extends keyof ChatBrowserRequests>(action: Action, args: ChatBrowserRequests[Action]): Promise<ChatBrowserReplies[Action]>;
}
