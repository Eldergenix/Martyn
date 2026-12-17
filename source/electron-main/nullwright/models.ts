import type { Local, Model, Provider } from "../../shared/nullwright.js";

export function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}
export const validID = (x: unknown): x is string =>
  typeof x === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.:/@+-]{0,240}$/.test(x);
// Cloudflare uses @cf/... and OpenRouter publishes ~vendor/... aliases.
export const validModelID = (x: unknown): x is string =>
  typeof x === "string" && validID(x.replace(/^[@~]/, ""));

function title(x: unknown) {
  return typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, 140) : "";
}
function strings(items: unknown) {
  return Array.isArray(items) ? items.filter(validID) : [];
}
function context(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}
// A generic CVP tag alone does not establish a Defense Access designation.
function designation(model: Record<string, unknown>) {
  const cap = object(model.capabilities);
  const tier = title(object(model.cvp).tier ?? model.cvpTier ?? model.cvp_tier ?? cap.cvp_tier ?? model.cvp);
  const tags = Array.isArray(model.tags) ? model.tags.map(title) : [];
  const defenseAccess = /^defense[ _-]access$/i.test(tier) || tags.some(tag => /^cvp[ _:-]+defense[ _-]access$/i.test(tag));
  return {
    cvp: defenseAccess || model.cvp === true || cap.cvp === true || tags.some(t => t.toUpperCase() === "CVP"),
    defenseAccess,
  };
}

// Only return the initialization metadata needed by the picker. CLI responses may also include account details.
function claudeModels(output: string): unknown[] {
  for (const line of output.split("\n")) {
    if (!line.startsWith("{")) continue;
    const msg = JSON.parse(line);
    if (msg.type !== "control_response" || msg.response?.request_id !== "models") continue;
    const models = msg.response.response?.models;
    if (Array.isArray(models)) return models;
  }
  return [];
}

export function cliModels(provider: Local, output: string): Model[] {
  const rows = provider === "claude" ? claudeModels(output) : JSON.parse(output);
  const list = Array.isArray(rows) ? rows : rows.models;
  if (!Array.isArray(list)) return [];
  const models = new Map<string, Model>();
  for (const entry of list) {
    const item = object(entry);
    const alias = provider === "claude" ? item.value : item.slug;
    if (provider === "codex" && item.visibility !== "list") continue;
    if (typeof alias !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,150}(?:\[1m\])?$/.test(alias)) continue;
    const id = provider + ":" + alias;
    const resolved = title(item.resolvedModel) || alias;
    const name = title(item.displayName) || title(item.display_name) || alias;
    const description = title(item.description);
    const detail = description.split(" · ")[0] || "";
    const label = alias === "default" ? "Default" :
      provider === "claude" && detail.startsWith(name + " ") && /\d/.test(detail) ? detail : name;
    const size = context(item.context_window);
    const levels = Array.isArray(item.supported_reasoning_levels)
      ? item.supported_reasoning_levels.map(option => object(option).effort) : item.supportedEffortLevels;
    const efforts = strings(levels).filter(level => ["low", "medium", "high", "xhigh", "max"].includes(level));
    models.set(id, { id, provider, label, modelId: resolved, source: "cli", ...designation(item),
      ...(size && { context: size }), ...(description && { description }), ...(efforts.length && { efforts }),
    });
    if (provider === "codex" && item.isDefault === true) {
      const model = models.get(id)!;
      models.set("codex:default", { ...model, id:"codex:default" });
    }
  }
  const result = [...models.values()];
  const auto = models.get(provider + ":default");
  if (auto?.modelId && auto.modelId !== "default") {
    const named = result.find(m => m !== auto && m.modelId === auto.modelId);
    auto.label = named?.label || auto.modelId;
  }
  return result;
}

function zero(value: unknown) {
  return value === 0 || (typeof value === "string" && /^0+(?:\.0+)?$/.test(value));
}

// Free credits, a model name and a zero prompt price alone do not establish free text chat.
function freeText(pricing: Record<string, unknown>): boolean {
  return zero(pricing.prompt ?? pricing.input) && zero(pricing.completion ?? pricing.output) &&
    ["request", "input_cache_read", "input_cache_write", "internal_reasoning"].every(k => !(k in pricing) || zero(pricing[k])) &&
    (!pricing.overrides || (Array.isArray(pricing.overrides) && pricing.overrides.every(p => freeText(object(p)))));
}

// Normalize base text prices to USD per million tokens. A routed HF model
// can have several prices. Use the highest published live rate for a cap.
function prices(provider: Provider, item: Record<string, unknown>, live: Record<string, unknown>[]) {
  if (provider === "hinoki") {
    // Hinoki already publishes USD per million tokens.
    const pricing = object(item.pricing);
    const rate = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
    return { inputPrice: rate(pricing.input_per_million_tokens), outputPrice: rate(pricing.output_per_million_tokens) };
  }
  if (provider === "notholy") {
    // NotHoly publishes USD per million tokens as decimal strings, e.g. { input: "0.140000", unit: "1M tokens" }.
    const pricing = object(item.pricing);
    if ((pricing.currency !== undefined && pricing.currency !== "USD") || (pricing.unit !== undefined && pricing.unit !== "1M tokens")) return {};
    const rate = (value: unknown) => {
      const n = typeof value === "number" ? value : typeof value === "string" && /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    return { inputPrice: rate(pricing.input), outputPrice: rate(pricing.output) };
  }
  const hf = provider === "huggingface";
  if (!hf && provider !== "openrouter" && provider !== "vercel") return {};
  const rates = hf ? live.map(p => object(p.pricing)) : [object(item.pricing)];
  function rate(side: "input" | "output") {
    const values = rates.map(p => {
      const raw = p[side] ?? p[side === "input" ? "prompt" : "completion"];
      return typeof raw === "number" || (typeof raw === "string" && /^\d+(\.\d+)?([eE]-?\d+)?$/.test(raw))
        ? Number(raw) : NaN;
    });
    if (!values.length || values.some(x => !Number.isFinite(x) || x < 0)) return;
    return Number((Math.max(...values) * (hf ? 1 : 1_000_000)).toPrecision(12));
  }
  return { inputPrice: rate("input"), outputPrice: rate("output") };
}

export function hostedModel(provider: Exclude<Provider, Local>, entry: unknown): Model | undefined {
  const item = object(entry);
  const { id, type, capabilities, architecture } = item;
  if (!validModelID(id) || object(capabilities).chat === false ||
      /embed|rerank|text-to-image|speech|transcri|moderation/i.test(String(type ?? item.mode ?? id))) return;
  if (/^(?:image|image_generation|video|audio|tts|realtime|evaluation|extraction)$/i.test(String(type ?? item.mode))) return;
  if (provider === "vercel" && type && type !== "language") return;
  // NVIDIA's /models response includes non-conversational services without type or modality fields.
  if (provider === "nvidia" && /gliner|detector|calibration|nemoguard|safety|nvclip|riva-translate|decider|-decision-/i.test(id)) return;
  if (Array.isArray(item.endpoints) && item.endpoints.length && item.endpoints.every(e => typeof e === "string") &&
      !item.endpoints.some(e => e.endsWith("/chat/completions"))) return;
  const inputs = object(architecture).input_modalities ?? object(item.modalities).input;
  const outputs = object(architecture).output_modalities ?? object(item.modalities).output;
  if ([inputs, outputs].some(values => Array.isArray(values) && !values.includes("text"))) return;

  const live = Array.isArray(item.providers) ? item.providers.map(object).filter(p => p.status === "live") : [];
  if (provider === "huggingface" && live.length === 0) return;
  const contextSize = context(item.context_length) || context(item.context_window) ||
    Math.max(0, ...live.map(p => context(p.context_length)));
  const parameters = new Set([...strings(item.supported_parameters), ...live.flatMap(p => strings(p.supported_parameters))]);
  const tags = strings(item.tags);
  const features = [];
  if (strings(inputs).includes("image") || tags.includes("vision")) features.push("Vision");
  if (item.reasoning === true || tags.includes("reasoning") || parameters.has("reasoning") || parameters.has("reasoning_effort")) features.push("Reasoning");
  if (parameters.has("tools") || tags.includes("tool-use") || live.some(p => p.supports_tools === true)) features.push("Tools");
  const free = provider === "huggingface"
    ? live.every(p => p.is_free === true && (!p.pricing || freeText(object(p.pricing))))
    : freeText(object(item.pricing));
  if (free) features.push("Free");
  const aliases = [...new Set([item.hugging_face_id, item.canonical_slug, item.owned_by,
    ...live.flatMap(p => [p.provider, p.provider_name])].filter(validID))];
  return {
    id: provider + (provider === "huggingface" ? ":router:" : ":") + id, provider, modelId: id,
    label: title(item.name) || id, ...designation(item), aliases, features, ...prices(provider, item, live),
    ...(provider === "hinoki" && title(item.description) && { description: title(item.description) }),
    ...(contextSize && { context: contextSize }),
    ...((provider === "openrouter" || provider === "huggingface") && { source: "router" as const }),
  };
}
