export type PublicRank = {
  slug: string;
  name: string;
  creator: string;
  rank: number;
  score: number;
  estimated: boolean;
  categories: Record<string, number>;
  context?: string;
  input?: number;
  output?: number;
  updated: string;
};

export type BenchmarkDetails = {
  updated: string;
  categories: { name: string; score: number; rank?: number; total?: number }[];
  results: { name: string; category: string; value: string; verification: string; bugHunt: boolean }[];
};
