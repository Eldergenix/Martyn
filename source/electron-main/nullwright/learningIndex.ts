/** Small local, sparse search index. Keep CPU and the number of extra prompt tokens bounded. */
const common = new Set(("the and was were why when where can will would please should help tell what how who have had has get which " +
  "give with this that those these need using does did into for you your our from are use make want about more under " +
  "some just any only like its their here there they also explain could answer question brief short reply exactly what " +
  "write list show one two three sentence sentences summarize notes note vault obsidian say says remember based " +
  "again find describe provide detail details return word words glimmer martyn").split(" "));

// A tiny concept vocabulary for recurring task types. Exact names, numbers and identifiers stay distinct.
const concepts = new Map<string, string>();
for (const group of ["latency delay lag", "speed faster performance", "slow sluggish", "eval evaluation evaluations benchmark benchmarks",
  "retrieve retrieval retrieving", "optimize optimization optimising optimizing", "recall memory memories",
  "forecast forecasting prediction", "deploy deployment deploying", "train training trained", "failure failed failures",
  "fix repair resolve resolved", "method procedure workflow", "result outcome finding", "correction corrected feedback"]) {
  for (const word of group.split(" ")) concepts.set(word, group.split(" ")[0]!);
}

function terms(text: string, limit: number) {
  const parts = text.toLowerCase().match(/[\p{L}\p{N}]{2,48}/gu) ?? [];
  const result = new Set<string>();
  for (const word of parts) {
    if (common.has(word) || (word.length < 3 && !/\d|^ai$|^ml$|^ui$/.test(word))) continue;
    result.add(concepts.get(word) ?? (word.length > 5 && /[^s]s$/.test(word) ? word.slice(0, -1) : word));
    if (result.size >= limit) break;
  }
  return result;
}

export type Source = {
  id: string; project?: string; title: string; text: string; label: string;
  kind: "finding" | "example" | "procedure" | "approved" | "correction";
};
type Document = { source: Source; title: Set<string>; words: Set<string> };
export type Match = { source: Source; score: number };

export class LearningIndex {
  private docs = new Map<string, Document>();
  private postings = new Map<string, Set<Document>>();
  get size() { return this.docs.size; }

  remove(id: string) {
    const doc = this.docs.get(id);
    if (!doc) return;
    for (const term of doc.words) {
      const bucket = this.postings.get(term);
      bucket?.delete(doc);
      if (!bucket?.size) this.postings.delete(term);
    }
    this.docs.delete(id);
  }

  add(source: Source) {
    this.remove(source.id);
    const title = terms(source.title, 24);
    const words = new Set([...title, ...terms(source.text, 60)]);
    const doc = { source, title, words };
    this.docs.set(source.id, doc);
    for (const term of words) {
      let bucket = this.postings.get(term);
      if (!bucket) this.postings.set(term, bucket = new Set());
      bucket.add(doc);
    }
  }

  best(prompt: string, project: string, votes: Map<string, number>): Match | undefined {
    const query = terms(prompt, 16);
    if (!query.size) return;
    // Rare terms anchor the search. Never walk the entire corpus for a common word.
    const buckets = [...query].map(q => this.postings.get(q)).filter(b => b !== undefined)
      .sort((a, b) => a.size - b.size).slice(0, 4);
    const checked = new Set<Document>();
    let best: Match | undefined;
    for (const bucket of buckets) {
      if (bucket.size > 256) continue;
      for (const doc of bucket) {
        if (checked.has(doc)) continue;
        checked.add(doc);
        const { source, title, words } = doc;
        if (source.project !== undefined && source.project !== project) continue;
        const vote = votes.get(source.id) ?? 0;
        if (vote < 0) continue;
        let hits = 0, anchors = 0;
        for (const q of query) {
          if (words.has(q)) hits++;
          if (title.has(q)) anchors++;
        }
        if (hits < 2 && !(hits === 1 && anchors === 1 && query.size === 1 && bucket.size <= 2 &&
          [...query][0]!.length >= 6)) continue;
        const coverage = hits / query.size;
        const focus = anchors / Math.max(1, Math.min(6, title.size));
        if (anchors === 0 || (coverage < 0.5 && (focus < 0.67 || anchors < 2))) continue;
        const trust = source.kind === "correction" ? 0.38 : source.kind === "approved" ? 0.23 :
          source.kind === "finding" ? 0.06 : 0;
        const score = 0.55 * coverage + 0.30 * focus + Math.min(0.15, anchors * 0.05) + trust + Math.min(0.1, vote * 0.04);
        if (!best || score >= best.score) best = { source, score };
      }
    }
    return best;
  }
}
