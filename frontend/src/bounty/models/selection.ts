import { useSyncExternalStore } from "react";
import { names, type Model } from "../../../../source/shared/nullwright";

// The sub-agent model Swarm uses. Empty means automatic.
const subAgentKey = "nullwright:sub-agent", subAgentEvent = "nullwright-sub-agent";
export function subAgentChoice() { return localStorage.getItem(subAgentKey) ?? ""; }
export function setSubAgentChoice(id: string) {
  if (id) localStorage.setItem(subAgentKey, id);
  else localStorage.removeItem(subAgentKey);
  window.dispatchEvent(new Event(subAgentEvent));
}
function watchSubAgent(change: () => void) {
  window.addEventListener(subAgentEvent, change);
  window.addEventListener("storage", change);
  return () => { window.removeEventListener(subAgentEvent, change); window.removeEventListener("storage", change); };
}
export function useSubAgentChoice() { return useSyncExternalStore(watchSubAgent, subAgentChoice); }

// Models that join the orchestrator in Council mode, at most three.
export const councilSeats = 3;
const councilKey = "nullwright:council", councilEvent = "nullwright-council";
let councilRaw: string | null = null, councilIds: string[] = [];
export function councilChoice() {
  const raw = localStorage.getItem(councilKey);
  if (raw !== councilRaw) {
    councilRaw = raw;
    try {
      const parsed: unknown = JSON.parse(raw ?? "[]");
      councilIds = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string").slice(0, councilSeats) : [];
    } catch { councilIds = []; }
  }
  return councilIds;
}
export function setCouncilChoice(ids: string[]) {
  const kept = [...new Set(ids)].slice(0, councilSeats);
  if (kept.length) localStorage.setItem(councilKey, JSON.stringify(kept));
  else localStorage.removeItem(councilKey);
  window.dispatchEvent(new Event(councilEvent));
}
function watchCouncil(change: () => void) {
  window.addEventListener(councilEvent, change);
  window.addEventListener("storage", change);
  return () => { window.removeEventListener(councilEvent, change); window.removeEventListener("storage", change); };
}
export function useCouncilChoice() { return useSyncExternalStore(watchCouncil, councilChoice); }

const effortKey = (model: Model) => "nullwright:effort:" + model.id;
export function modelEffort(model: Model, override?: string) {
  const value = override ?? localStorage.getItem(effortKey(model));
  return value && model.efforts?.includes(value) ? value : undefined;
}
export function setModelEffort(model: Model, value: string) {
  if (!value) localStorage.removeItem(effortKey(model));
  else if (model.efforts?.includes(value)) localStorage.setItem(effortKey(model), value);
}

// Explicit additions for public routers, opt-out for existing dedicated endpoints.
export type Preferences = { added: string[]; hidden: string[] };
export function preferences(raw: string | null, existing: (string | null)[]): Preferences {
  if (raw) {
    try {
      const stored = JSON.parse(raw);
      if (Array.isArray(stored.added) && Array.isArray(stored.hidden)) return stored;
    } catch { /* Ignore corrupt preferences and migrate existing selections. */ }
  }
  return { added: existing.filter((id): id is string => !!id && id.startsWith("openrouter:")), hidden: [] };
}
// A CLI default and the named model it resolves to share one picker preference.
function preferenceId(model: Model) {
  return model.source === "cli" && model.modelId ? model.provider + ":" + model.modelId : model.id;
}
export function included(model: Model, prefs: Preferences) {
  return !prefs.hidden.includes(preferenceId(model)) && (model.source !== "router" || isFree(model) || prefs.added.includes(model.id));
}
export function toggle(model: Model, prefs: Preferences) {
  const added = new Set(prefs.added);
  const hidden = new Set(prefs.hidden);
  const remove = included(model, prefs);
  added.delete(model.id);
  const id = preferenceId(model);
  hidden.delete(id);
  if (remove) hidden.add(id);
  else if (model.source === "router" && !isFree(model)) added.add(model.id);
  return { added: [...added], hidden: [...hidden] };
}

export function matchesModel(model: Model, query: string) {
  if (!query.trim()) return true;
  const terms = [model.id, model.label, model.modelId, names[model.provider], model.aliases?.join(" "),
    model.features?.join(" "), model.defenseAccess && "CVP Defense Access", model.provider === "codex" && "ChatGPT OpenAI",
    model.provider === "claude" && "Anthropic", model.provider === "huggingface" && "HF",
    model.source === "sponsored" && "shared free", model.source === "dedicated" && "dedicated"].filter(Boolean).join(" ").toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every(term => terms.includes(term));
}

export function modelContext(model: Model) {
  return model.context ? new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(model.context) + " context" : "";
}


// The CLI default is a movable alias. Preserve it on existing threads and
// collapse only rows that are known to resolve to the same model.
export function visibleModels(models: Model[], selection?: string) {
  const defaults = models.filter(m => m.source === "cli" && m.id === m.provider + ":default" && m.modelId && m.modelId !== "default");
  return models.filter(m => {
    const auto = defaults.find(d => d.provider === m.provider && d.modelId === m.modelId);
    if (!auto || m.id === selection) return true;
    if (auto !== m) return auto.id !== selection;
    return !models.some(n => n !== m && n.provider === m.provider && n.modelId === m.modelId);
  });
}

// These names can also arrive as a resolved CLI default or a gateway alias.
const excludedRelease = /(?:^|[^a-z0-9])gpt[ _-]?6[._ -](?:1[ _-]+(?:terra|sol)|2[ _-]+astra)(?![a-z0-9])/i;

// Keep the family filter for public suggestions. Once a provider lists a
// route on this account, the account catalog and user preferences take priority.
export function currentModel(model: Model, connected = false): boolean {
  if (!model.id || !model.label) return false;
  if (connected) return true;
  if ([model.id, model.modelId, model.label, ...model.aliases ?? []].some(value => value && excludedRelease.test(value))) return false;
  const identity = [model.modelId, model.label].join(" ").toLowerCase();
  const gpt = identity.match(/\bgpt[ _-]?(\d+)(?:[._-](\d+))?/);
  if (gpt) return gpt[1] === "6" && ["1", "2", "3"].includes(gpt[2]);
  if (model.provider === "codex") return false;
  const family = identity.match(/\b(opus|mythos|fable|sonnet|haiku)[ _-]?(\d+)[._-](\d+)/);
  if (family) return family[2] === "5" && family[3] === (/mythos|fable/.test(family[1]) ? "2" : "5");
  return model.provider !== "claude" && !/\bclaude\b/.test(identity);
}
export const isFree = (model: Model) => model.source === "sponsored" || !!model.features?.includes("Free");
