export type PublicRank = {
  slug: string;
  name: string;
  creator: string;
  rank: number;
  score: number;
  estimated: boolean;
  categories: Record<string, number>;
  context?: string | undefined;
  input?: number | undefined;
  output?: number | undefined;
  updated: string;
};

export type BenchmarkDetails = {
  updated: string;
  categories: { name: string; score: number; rank?: number | undefined; total?: number | undefined }[];
  results: { name: string; category: string; value: string; verification: string; bugHunt: boolean }[];
};
