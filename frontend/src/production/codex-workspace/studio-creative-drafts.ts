import type { StudioAsset, StudioGenerationSettings, StudioInfluencerTier, StudioModel } from "../../../../source/shared/content-studio";

/** Local creative plans only. Provider request IDs, credentials and post approvals never belong here. */
export interface StudioCreativeDraft {
  id: string;
  projectId: string;
  name: string;
  modelId: string;
  prompt: string;
  aspectRatio: string;
  duration: number | null;
  references: string[];
  settings: StudioGenerationSettings;
  presetMode: boolean;
  updatedAt: number;
}
export type StudioCreation = Pick<StudioCreativeDraft, "modelId" | "prompt" | "aspectRatio" | "duration" | "references" | "settings" | "presetMode">;
const TIERS: StudioInfluencerTier[] = ["normal", "freak", "total", "insects", "frogs", "cats", "dogs", "capybaras", "birds"];
const record = (value: unknown): value is Record<string, unknown> => value != null && typeof value === "object" && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 512;
const integer = (value: unknown, min: number, max: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

export const creativeDraftStorageKey = (accountKey: string) => `praxa.studio.creative-drafts.v1:${JSON.stringify(accountKey)}`;

function readSettings(value: unknown): StudioGenerationSettings {
  if (!record(value)) return {};
  const settings: StudioGenerationSettings = {};
  for (const key of ["resolution", "presetId", "productAssetId", "modelAssetId", "identityAssetId", "sourceVideoAssetId"] as const) {
    if (identifier(value[key])) settings[key] = value[key];
  }
  if (typeof value.sound === "boolean") settings.sound = value.sound;
  if (value.quality === "high") settings.quality = "high";
  const character = value.influencer;
  if (record(character) && TIERS.includes(character.tier as StudioInfluencerTier)) {
    settings.influencer = { tier: character.tier as StudioInfluencerTier };
    if (integer(character.seed, 1, 1000000)) settings.influencer.seed = character.seed;
    if (integer(character.variationIndex, 0, 2147483647)) settings.influencer.variationIndex = character.variationIndex;
    if (typeof character.bodyColor === "string" && /^#[0-9a-fA-F]{6}$/.test(character.bodyColor)) settings.influencer.bodyColor = character.bodyColor;
    if (record(character.selection)) settings.influencer.selection = Object.fromEntries(Object.entries(character.selection).slice(0, 18).filter(([key, choices]) => identifier(key) && Array.isArray(choices)).map(([key, choices]) => [key, (choices as unknown[]).filter(identifier).slice(0, 64)]));
  }
  return settings;
}

export function parseCreativeDrafts(raw: string | null): StudioCreativeDraft[] {
  if (!raw) return [];
  const store: unknown = JSON.parse(raw);
  if (!record(store) || store.version !== 1 || !Array.isArray(store.drafts)) throw new Error("The saved creative drafts could not be read on this device.");
  const seen = new Set<string>();
  return store.drafts.flatMap((item: unknown): StudioCreativeDraft[] => {
    if (!record(item) || !identifier(item.id) || seen.has(item.id) || !identifier(item.projectId) || !identifier(item.modelId) || typeof item.name !== "string" || !item.name.trim() || typeof item.prompt !== "string" || !integer(item.updatedAt, 0, 8640000000000000)) return [];
    seen.add(item.id);
    return [{ id: item.id, projectId: item.projectId, name: item.name.slice(0, 100), modelId: item.modelId, prompt: item.prompt.slice(0, 8000), aspectRatio: typeof item.aspectRatio === "string" ? item.aspectRatio.slice(0, 20) : "", duration: integer(item.duration, 1, 600) ? item.duration : null, references: Array.isArray(item.references) ? [...new Set(item.references.filter(identifier))].slice(0, 16) : [], settings: readSettings(item.settings), presetMode: item.presetMode === true, updatedAt: item.updatedAt }];
  });
}

export function readCreativeDrafts(accountKey: string): { drafts: StudioCreativeDraft[]; error: string | null } {
  try { return { drafts: parseCreativeDrafts(typeof localStorage === "undefined" ? null : localStorage.getItem(creativeDraftStorageKey(accountKey))), error: null }; }
  catch { return { drafts: [], error: "Saved creative drafts could not be loaded from this device. New drafts can still be prepared in the creator." }; }
}

export function creationFingerprint(creation: StudioCreation): string {
  // Sort object keys so restoring an equivalent snapshot does not mark it dirty.
  const { modelId, prompt, aspectRatio, duration, references, settings, presetMode } = creation;
  return JSON.stringify({ modelId, prompt, aspectRatio, duration, references, settings, presetMode }, (_key, value: unknown) => record(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
}

export function restoreCreativeDraft(draft: StudioCreativeDraft, projectId: string, models: readonly StudioModel[], assets: readonly StudioAsset[]): { creation: StudioCreation; notices: string[] } | { error: string } {
  if (draft.projectId !== projectId) return { error: "This creative draft belongs to a different campaign." };
  const model = models.find(item => item.id === draft.modelId);
  if (!model) return { error: "This draft’s model is no longer available. Copy its direction into a new creation with a current model." };
  const notices: string[] = [];
  const validAsset = (id: string | undefined, kind: "image" | "video") => id && assets.some(asset => asset.id === id && asset.projectId === projectId && asset.kind === kind) ? id : undefined;
  let references = model.reference === "none" ? [] : draft.references.filter(id => validAsset(id, "image")).slice(0, model.maxReferences);
  // An unavailable start frame must not silently promote the end frame.
  if (model.reference === "required" && draft.references[0] && !validAsset(draft.references[0], "image")) references = [];
  const source = readSettings(draft.settings);
  const settings: StudioGenerationSettings = {};
  const presetMode = model.family === "image" && model.supportsPresets === true && draft.presetMode;
  if (model.resolutions.length) settings.resolution = model.resolutions.includes(source.resolution ?? "") ? source.resolution : model.resolutions[0];
  if (model.supportsSound) settings.sound = source.sound !== false;
  if (model.family === "video-edit" || presetMode) settings.presetId = source.presetId;
  if (model.family === "video-edit") {
    settings.sourceVideoAssetId = validAsset(source.sourceVideoAssetId, "video");
    if (source.quality) settings.quality = source.quality;
  }
  if (presetMode) {
    settings.productAssetId = validAsset(source.productAssetId, "image");
    settings.modelAssetId = validAsset(source.modelAssetId, "image");
    references = [];
  }
  if (model.family === "influencer") {
    settings.identityAssetId = validAsset(source.identityAssetId, "image");
    settings.influencer = source.influencer ?? { tier: "normal" };
    if (["normal", "freak", "total"].includes(settings.influencer.tier)) {
      const { bodyColor: _color, ...human } = settings.influencer;
      settings.influencer = { ...human, variationIndex: 0 };
    }
  }
  const removedRole = (["productAssetId", "modelAssetId", "identityAssetId", "sourceVideoAssetId"] as const).some(key => source[key] && source[key] !== settings[key]);
  if (draft.references.some(id => !references.includes(id)) || removedRole) notices.push("Some saved references are unavailable or no longer apply. Review the reference inputs before generating.");
  const aspectRatio = model.aspectRatios.includes(draft.aspectRatio) ? draft.aspectRatio : model.aspectRatios[0] ?? "";
  const duration = draft.duration != null && model.durations.includes(draft.duration) ? draft.duration : model.durations[0] ?? null;
  if (aspectRatio !== draft.aspectRatio || duration !== draft.duration || source.resolution && source.resolution !== settings.resolution) notices.push("Unsupported format settings were reset to the current model’s defaults.");
  return { creation: { modelId: model.id, prompt: draft.prompt.slice(0, model.family === "influencer" ? 4000 : 8000), aspectRatio, duration, references, settings, presetMode }, notices };
}
