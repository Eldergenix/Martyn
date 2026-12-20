/** A skill or workflow here is a playbook. No lesson can install code or grant tools. */
export const lessonKinds = ["memory", "prompt", "skill", "workflow"] as const;
export type LessonKind = typeof lessonKinds[number];
export type LessonState = "pending" | "session" | "shared" | "rejected" | "rolled-back";
export type LessonAction = "accept" | "reject" | "promote" | "rollback" | "recheck";

/** A user-selected, exact-answer regression case. Only the prompt is sent for evaluation. */
export type LearningPin = { id: string; prompt: string; expected: string };
export type LessonEvaluation = {
  model: string;
  pins: string[];
  before: number;
  after: number;
  total: number;
};

export type LessonVersion = {
  at: number;
  run: string;
  model: string;
  state: LessonState;
  text: string;
  reason: string;
  diff: string;
  outcome: string;
  exitCode?: number;
  evaluation?: LessonEvaluation;
};

export type Lesson = LessonVersion & {
  id: string;
  kind: LessonKind;
  topic: string;
  source: "agent" | "verifier" | "user";
  /** Revisions in chronological order, including the current one. */
  history: LessonVersion[];
};

export type LearningContext = {
  /** Untrusted prior experience. Keep this separate from instructions and permissions. */
  text: string;
  topic: string;
  difficulty: "easy" | "normal" | "hard";
  verify: boolean;
  advisor: boolean;
  samples: number;
  failures: number;
};
