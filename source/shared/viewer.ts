export type ViewerBounds = { x: number; y: number; width: number; height: number };
export type PageHistory = { urls: string[]; index: number };
export type ViewerAction =
  | { kind: "visit"; url: string; bounds: ViewerBounds }
  | { kind: "restore"; history: PageHistory; bounds: ViewerBounds }
  | { kind: "bounds"; bounds: ViewerBounds | null }
  | { kind: "back" | "forward" | "reload" | "stop" | "close" };

export type ViewerState = {
  tabId: string;
  history?: PageHistory;
  url: string;
  back: boolean;
  forward: boolean;
  loading: boolean;
  error: string;
};

export interface ViewerBridge {
  viewer(action: ViewerAction & { tabId: string }): Promise<void>;
  onViewerState(listener: (state: ViewerState) => void): () => void;
  exportArtifact(title: string, content: string, format: string): Promise<boolean>;
}
