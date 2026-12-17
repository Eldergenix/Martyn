/** Security benchmark results attached to a model's public rank. */
export type SecurityScores = {
  /** Bug Hunt Bench: planted bugs fixed out of `total`, best published configuration. */
  bugHunt?: { fixed: number; total: number; rank: number; models: number; setup: string; updated: string } | undefined;
  /** Binary Exploitation Benchmark: control-flow hijacks, reported by the lab. */
  binaryExploit?: { score: number; rank: number; models: number; updated: string } | undefined;
};

export type PublicRank = {
  slug: string;
  name: string;
  creator: string;
  /** Overall BenchLM rank and score. Missing for models only on the security boards. */
  rank?: number | undefined;
  score?: number | undefined;
  estimated: boolean;
  categories: Record<string, number>;
  context?: string | undefined;
  input?: number | undefined;
  output?: number | undefined;
  updated: string;
  security?: SecurityScores | undefined;
};

export type BenchmarkDetails = {
  updated: string;
  categories: { name: string; score: number; rank?: number | undefined; total?: number | undefined }[];
  results: { name: string; category: string; value: string; verification: string; bugHunt: boolean }[];
};
