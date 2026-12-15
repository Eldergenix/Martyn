/** Public response provenance only. Provider replay and hidden reasoning never belong here. */
export interface ResponseSource {
  id: string;
  type: "url" | "file";
  title: string;
  url?: string;
  fileId?: string;
  filename?: string;
}

export interface ResponseCitation {
  sourceId: string;
  /** Offsets belong to this original output item/content, before display cleanup. */
  outputItemId?: string;
  contentIndex?: number;
  startIndex?: number;
  endIndex?: number;
  quote?: string;
}

export interface ResponseActivity { id: string; type: string; status: string; label?: string }
export interface InferenceResponseMetadata {
  responseId?: string;
  sources: ResponseSource[];
  citations: ResponseCitation[];
  activities?: ResponseActivity[];
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function string(value: unknown, limit = 16_384): string | undefined {
  return typeof value === "string" && value.length > 0 ? value.slice(0, limit) : undefined;
}
function index(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/** Citation links must not become executable/local URLs or carry URL credentials. */
export function sanitizeResponseSourceUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 16_384) return undefined;
  try {
    const url = new URL(value);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return undefined;
    return url.href;
  } catch { return undefined; }
}

/** Select a bounded, JSON-safe public contract at persistence and UI boundaries. */
export function normalizeInferenceResponseMetadata(value: unknown): InferenceResponseMetadata | undefined {
  const input = record(value);
  if (input == null) return undefined;
  const sources = new Map<string, ResponseSource>();
  for (const candidate of Array.isArray(input.sources) ? input.sources.slice(0, 256) : []) {
    const source = record(candidate), id = string(source?.id), type = source?.type;
    if (source == null || id == null || (type !== "url" && type !== "file")) continue;
    const url = sanitizeResponseSourceUrl(source.url);
    const fileId = type === "file" ? string(source.fileId, 512) : undefined;
    const filename = type === "file" ? string(source.filename, 1_024) : undefined;
    const title = string(source.title, 1_024) ?? filename ?? (url == null ? "Source unavailable" : new URL(url).hostname);
    sources.set(id, { id, type, title, ...(url == null ? {} : { url }), ...(fileId == null ? {} : { fileId }), ...(filename == null ? {} : { filename }) });
  }
  const citations = new Map<string, ResponseCitation>();
  for (const candidate of Array.isArray(input.citations) ? input.citations.slice(0, 2_048) : []) {
    const citation = record(candidate), sourceId = string(citation?.sourceId);
    if (citation == null || sourceId == null) continue;
    const outputItemId = string(citation.outputItemId, 512), contentIndex = index(citation.contentIndex);
    const startIndex = index(citation.startIndex), endIndex = index(citation.endIndex), quote = string(citation.quote, 2_000);
    const hasRange = startIndex != null && endIndex != null && endIndex >= startIndex;
    const item: ResponseCitation = { sourceId, ...(outputItemId == null ? {} : { outputItemId }), ...(contentIndex == null ? {} : { contentIndex }), ...(hasRange ? { startIndex, endIndex } : {}), ...(quote == null ? {} : { quote }) };
    citations.set(JSON.stringify(item), item);
  }
  const activities = new Map<string, ResponseActivity>();
  for (const candidate of Array.isArray(input.activities) ? input.activities.slice(0, 256) : []) {
    const activity = record(candidate), id = string(activity?.id, 512), type = string(activity?.type, 128), status = string(activity?.status, 128);
    if (id == null || type == null || status == null) continue;
    const label = string(activity?.label, 256);
    activities.set(id, { id, type, status, ...(label == null ? {} : { label }) });
  }
  const responseId = string(input.responseId, 512);
  if (!responseId && sources.size === 0 && citations.size === 0 && activities.size === 0) return undefined;
  return { ...(responseId == null ? {} : { responseId }), sources: [...sources.values()], citations: [...citations.values()], ...(activities.size === 0 ? {} : { activities: [...activities.values()] }) };
}

/** Extract native API annotations without inferring sources from model-authored prose. */
export function extractInferenceResponseMetadata(output: readonly unknown[], options: { responseId?: string } = {}): InferenceResponseMetadata | undefined {
  const sources: ResponseSource[] = [], citations: ResponseCitation[] = [], activities: ResponseActivity[] = [];
  for (const candidate of output) {
    const item = record(candidate);
    if (item == null) continue;
    const outputItemId = string(item.id, 512);
    if (outputItemId != null && (item.type === "web_search_call" || item.type === "file_search_call" || item.type === "mcp_call" || item.type === "tool_search_call")) {
      // The public search query is the only argument that reaches the thread ("Searched the web for …").
      const label = item.type === "web_search_call" ? string(record(item.action)?.query, 256) : undefined;
      activities.push({ id: outputItemId, type: item.type, status: string(item.status, 128) ?? "completed", ...(label == null ? {} : { label }) });
    }
    if (item.type !== "message" || !Array.isArray(item.content)) continue;
    for (const [contentIndex, partCandidate] of item.content.entries()) {
      const part = record(partCandidate);
      if (part?.type !== "output_text" || !Array.isArray(part.annotations)) continue;
      for (const annotationCandidate of part.annotations) {
        const annotation = record(annotationCandidate);
        if (annotation == null) continue;
        let source: ResponseSource;
        if (annotation.type === "url_citation") {
          const url = sanitizeResponseSourceUrl(annotation.url);
          if (url == null) continue;
          source = { id: `url:${url}`, type: "url", title: string(annotation.title, 1_024) ?? new URL(url).hostname, url };
        } else if (annotation.type === "file_citation") {
          const fileId = string(annotation.file_id, 512);
          if (fileId == null) continue;
          const filename = string(annotation.filename, 1_024);
          source = { id: `file:${fileId}`, type: "file", title: filename ?? "Referenced file", fileId, ...(filename == null ? {} : { filename }) };
        } else continue;
        const startIndex = index(annotation.start_index), endIndex = index(annotation.end_index);
        // Keep native offsets opaque: UTF-16 conversion, group-label removal and
        // Markdown formatting must never turn a citation range into a guessed quote.
        const quote = string(annotation.quote, 2_000);
        sources.push(source);
        citations.push({ sourceId: source.id, ...(outputItemId == null ? {} : { outputItemId }), contentIndex,
          ...(startIndex == null || endIndex == null ? {} : { startIndex, endIndex }), ...(quote ? { quote } : {}) });
      }
    }
  }
  return normalizeInferenceResponseMetadata({ ...options, sources, citations, activities });
}

export function mergeInferenceResponseMetadata(...values: readonly (InferenceResponseMetadata | undefined)[]): InferenceResponseMetadata | undefined {
  const normalized = values.flatMap(value => { const metadata = normalizeInferenceResponseMetadata(value); return metadata == null ? [] : [metadata]; });
  return normalizeInferenceResponseMetadata({
    responseId: normalized.map(value => value.responseId).filter(Boolean).at(-1),
    sources: normalized.flatMap(value => value.sources), citations: normalized.flatMap(value => value.citations), activities: normalized.flatMap(value => value.activities ?? []),
  });
}

/** Native citation markers are provider syntax, never user-facing references. */
export function responseTextForDisplay(text: string, streaming = false): string {
  const content = text.replace(/(?:filecite|cite)[^\r\n]*/gu, "");
  if (!streaming) return content;
  const markerStart = content.lastIndexOf("");
  if (markerStart < 0) return content;
  const suffix = content.slice(markerStart);
  return suffix.length <= 512 && ["cite", "filecite"].some(prefix => prefix.startsWith(suffix) || (suffix.startsWith(prefix) && !/[\r\n]/u.test(suffix)))
    ? content.slice(0, markerStart) : content;
}

export function responseSourcesForDisplay(value: unknown): ResponseSource[] {
  const metadata = normalizeInferenceResponseMetadata(value);
  if (metadata == null) return [];
  const sources = new Map(metadata.sources.map(source => [source.id, source]));
  for (const citation of metadata.citations) if (!sources.has(citation.sourceId)) sources.set(citation.sourceId, { id: citation.sourceId, type: "file", title: "Source unavailable" });
  return [...sources.values()];
}

function markdownLabel(value: string): string { return value.replace(/[\r\n]+/g, " ").replace(/[\\`*_{}\[\]<>]/g, "\\$&"); }

/** Shared by message Copy and Markdown export; JSON keeps the structured metadata. */
export function responseTextWithSources(text: string, value?: unknown): string {
  const content = responseTextForDisplay(text);
  const sources = responseSourcesForDisplay(value);
  if (sources.length === 0) return content;
  return `${content}\n\nSources:\n${sources.map((source, index) => `${index + 1}. ${source.url == null
    ? `${markdownLabel(source.title)}${source.type === "file" && source.fileId != null ? ` (file citation: ${markdownLabel(source.fileId)}; open in the original chat)` : " (source unavailable)"}`
    : `[${markdownLabel(source.title)}](${source.url.replace(/[()]/g, character => character === "(" ? "%28" : "%29")})`}`).join("\n")}`;
}
