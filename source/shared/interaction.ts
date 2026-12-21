export type Question = {
  question: string;
  header?: string | undefined;
  options: { label: string; description?: string | undefined; preview?: string | undefined }[];
  multiSelect?: boolean | undefined;
};

export type Interaction = { id: string; actor?: string } & (
  | { kind: "question"; questions: Question[] }
  | { kind: "approval"; message: string; detail: string; label: string; always?: string | undefined; session?: string }
);

export type InteractionAnswer =
  | { action: "answer"; answers: string[][] }
  | { action: "once" | "always" | "session" | "deny" | "dismiss" };
