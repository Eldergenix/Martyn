// Only public text and lifecycle state cross this boundary. Thinking content is never retained.
export interface ChatActivity {
  thinking(active: boolean): void;
  text(delta: string): void;
  boundary(): void;
  reset(): void;
  tool(name: string, args: unknown): {
    child?: ChatActivity;
    start(): void;
    finish(output: string): void;
    fail(stopped?: boolean): void;
  };
}
