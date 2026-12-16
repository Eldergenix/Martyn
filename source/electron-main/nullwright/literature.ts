import type { JournalIndex, SourceExcerpt } from "../../shared/nullwright.js";

type Paper = {
  DOI?: string; title?: string[]; "container-title"?: string[]; abstract?: string;
  author?: { given?: string; family?: string }[];
  published?: { "date-parts"?: number[][] };
};
type Work = {
  doi?: string; title?: string; primary_location?: { source?: {display_name?: string} };
  publication_year?: number; authorships?: { author?: {display_name?: string} }[];
  abstract_inverted_index?: Record<string, number[]>;
};

function clean(value: unknown, limit: number) {
  return typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, limit) : "";
}

function abstract(words: Work["abstract_inverted_index"]) {
  const tokens: string[] = [];
  for (const [word, positions] of Object.entries(words ?? {})) {
    if (!Array.isArray(positions)) continue;
    for (const i of positions) if (Number.isInteger(i) && i >= 0 && i < 240) tokens[i] = word;
  }
  return tokens.join(" ");
}

function excerpt(index: JournalIndex, rawDOI: string | undefined, heading: unknown, publication: unknown,
                 year: number | undefined, people: string[], description: unknown): SourceExcerpt[] {
  const doi = rawDOI?.replace(/^https?:\/\/doi\.org\//i, "");
  const title = clean(heading, 220);
  if (!doi || !title || !/^10\.\d{4,9}\/\S{1,240}$/i.test(doi)) return [];
  const journal = clean(publication, 110);
  const authors = clean(people.slice(0, 3).join(", ") + (people.length > 3 ? " et al." : ""), 120);
  const text = clean(description, 830) || "Metadata only";
  return [{title, text, url: "https://doi.org/" + doi, index, journal, authors, year}];
}

// Only the explicitly submitted query goes to the selected index. Never follow record URLs.
export async function literature(query: string, index: JournalIndex = "Crossref"): Promise<SourceExcerpt[]> {
  if (typeof query !== "string" || !query.trim() || query.length > 300) throw new Error("Enter a short article search.");
  if (index !== "Crossref" && index !== "OpenAlex") throw new Error("Choose a journal index.");
  const crossref = index === "Crossref";
  const url = new URL(crossref ? "https://api.crossref.org/works" : "https://api.openalex.org/works");
  url.searchParams.set(crossref ? "query.bibliographic" : "search", query.trim());
  url.searchParams.set(crossref ? "rows" : "per_page", "8");
  url.searchParams.set("select", crossref ? "DOI,title,abstract,container-title,published,author"
    : "title,doi,primary_location,publication_year,authorships,abstract_inverted_index");
  const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "Nullwright/1.0" },
    signal: AbortSignal.timeout(15000), redirect: "error" });
  if (!res.ok) throw new Error(index + " returned HTTP " + res.status + ". Try another index.");
  const data = await res.json() as { message?: { items: Paper[] }; results?: Work[] };
  if (crossref) return (data.message?.items ?? []).flatMap(p => excerpt(index, p.DOI, p.title?.[0], p["container-title"]?.[0],
    p.published?.["date-parts"]?.[0]?.[0], (p.author ?? []).map(a => [a.given, a.family].filter(Boolean).join(" ")), p.abstract));
  return (data.results ?? []).flatMap(p => excerpt(index, p.doi, p.title, p.primary_location?.source?.display_name,
    p.publication_year, (p.authorships ?? []).map(a => a.author?.display_name || ""), abstract(p.abstract_inverted_index)));
}
