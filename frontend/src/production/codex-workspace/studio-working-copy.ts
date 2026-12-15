import type { StudioAsset, StudioGenerationSettings, StudioInfluencerTier, StudioModel } from "../../../../source/shared/content-studio";
import { restoreCreativeDraft, type StudioCreation } from "./studio-creative-drafts";

/** A device-local editor snapshot, never a generation request or publishing approval. */
export interface StudioWorkingCopyScope { accountKey: string; campaignId: string }
export interface StudioWorkingCopyContext extends StudioWorkingCopyScope {
  models: readonly StudioModel[];
  assets: readonly StudioAsset[];
}
export interface StudioWorkingCopyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export interface StudioWorkingCopy { creation: StudioCreation; savedAt: number }
export type StudioWorkingCopyRead =
  | { kind: "empty"; revision: null }
  | { kind: "ready"; copy: StudioWorkingCopy; notices: string[]; revision: string }
  | { kind: "blocked"; message: string; revision: string | null; recoverablePrompt?: string }
  | { kind: "error"; message: string; revision: null };
export type StudioWorkingCopyWrite =
  | { kind: "saved"; savedAt: number; revision: string; notices: string[] }
  | { kind: "blocked"; message: string; revision: string | null }
  | { kind: "error"; message: string; revision: null };

const VERSION = 1;
const MAX_RECORD_LENGTH = 131072;
const TIERS: StudioInfluencerTier[] = ["normal", "freak", "total", "insects", "frogs", "cats", "dogs", "capybaras", "birds"];
const record = (value: unknown): value is Record<string, unknown> => value != null && typeof value === "object" && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 512;
const integer = (value: unknown, min: number, max: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
const CORRUPT = "This editor’s saved working copy could not be read. It has been kept on this device. Retry loading it or discard only this working copy to save again.";
const UNAVAILABLE = "Studio could not access this device’s saved working copy. Your current editor is still available; retry to save it.";
const CONFLICT = "This working copy changed in another window. Your current editor has been kept. Discard the saved copy to keep and save this version.";

// JSON encoding prevents a campaign/account delimiter from crossing storage scopes.
export const studioWorkingCopyStorageKey = ({ accountKey, campaignId }: StudioWorkingCopyScope) => `praxa.studio.working-copy.v1:${JSON.stringify([accountKey, campaignId])}`;

function storageOrDefault(storage?: StudioWorkingCopyStorage): StudioWorkingCopyStorage {
  if (storage) return storage;
  if (typeof localStorage === "undefined") throw new Error("Local storage is unavailable.");
  return localStorage;
}

function readCreation(value: unknown): StudioCreation | null {
  if (!record(value) || !identifier(value.modelId) || typeof value.prompt !== "string" || value.prompt.length > 8000 || typeof value.aspectRatio !== "string" || value.aspectRatio.length > 20 || value.duration !== null && !integer(value.duration, 1, 600) || !Array.isArray(value.references) || value.references.length > 16 || !value.references.every(identifier) || typeof value.presetMode !== "boolean" || !record(value.settings)) return null;
  const source = value.settings;
  const settings: StudioGenerationSettings = {};
  for (const key of ["resolution", "presetId", "productAssetId", "modelAssetId", "identityAssetId", "sourceVideoAssetId"] as const) {
    if (source[key] === undefined) continue;
    if (!identifier(source[key])) return null;
    settings[key] = source[key];
  }
  if (source.sound !== undefined) {
    if (typeof source.sound !== "boolean") return null;
    settings.sound = source.sound;
  }
  if (source.quality !== undefined) {
    if (source.quality !== "high") return null;
    settings.quality = source.quality;
  }
  if (source.influencer !== undefined) {
    const character = source.influencer;
    if (!record(character) || !TIERS.includes(character.tier as StudioInfluencerTier)) return null;
    settings.influencer = { tier: character.tier as StudioInfluencerTier };
    if (character.seed !== undefined) {
      if (!integer(character.seed, 1, 1000000)) return null;
      settings.influencer.seed = character.seed;
    }
    if (character.variationIndex !== undefined) {
      if (!integer(character.variationIndex, 0, 2147483647)) return null;
      settings.influencer.variationIndex = character.variationIndex;
    }
    if (character.bodyColor !== undefined) {
      if (typeof character.bodyColor !== "string" || !/^#[0-9a-fA-F]{6}$/.test(character.bodyColor)) return null;
      settings.influencer.bodyColor = character.bodyColor;
    }
    if (character.selection !== undefined) {
      if (!record(character.selection) || Object.keys(character.selection).length > 18) return null;
      const entries = Object.entries(character.selection);
      if (entries.some(([key, choices]) => !identifier(key) || !Array.isArray(choices) || choices.length > 64 || !choices.every(identifier))) return null;
      settings.influencer.selection = Object.fromEntries(entries.map(([key, choices]) => [key, [...new Set(choices as string[])]]));
    }
  }
  // Pick every persisted property explicitly. Unrecognized runtime fields never enter storage.
  return { modelId: value.modelId, prompt: value.prompt, aspectRatio: value.aspectRatio, duration: value.duration, references: [...new Set(value.references as string[])], settings, presetMode: value.presetMode };
}

function restore(creation: StudioCreation, context: StudioWorkingCopyContext, savedAt: number) {
  return restoreCreativeDraft({ ...creation, id: "working-copy", projectId: context.campaignId, name: "Working copy", updatedAt: savedAt }, context.campaignId, context.models, context.assets);
}

/** revision is an opaque comparison token; do not display or log it. */
export function parseStudioWorkingCopy(raw: string | null, context: StudioWorkingCopyContext): StudioWorkingCopyRead {
  if (raw === null) return { kind: "empty", revision: null };
  try {
    if (raw.length > MAX_RECORD_LENGTH) return { kind: "blocked", message: CORRUPT, revision: raw };
    const value: unknown = JSON.parse(raw);
    if (!record(value) || value.version !== VERSION || value.accountKey !== context.accountKey || value.campaignId !== context.campaignId || !integer(value.savedAt, 0, 8640000000000000)) return { kind: "blocked", message: CORRUPT, revision: raw };
    const creation = readCreation(value.creation);
    if (!creation) return { kind: "blocked", message: CORRUPT, revision: raw };
    const restored = restore(creation, context, value.savedAt);
    if ("error" in restored) return { kind: "blocked", message: `${restored.error} The saved working copy has been kept.`, revision: raw, recoverablePrompt: creation.prompt };
    return { kind: "ready", copy: { creation: restored.creation, savedAt: value.savedAt }, notices: restored.notices, revision: raw };
  } catch { return { kind: "blocked", message: CORRUPT, revision: raw }; }
}

export function readStudioWorkingCopy(context: StudioWorkingCopyContext, storage?: StudioWorkingCopyStorage): StudioWorkingCopyRead {
  try { return parseStudioWorkingCopy(storageOrDefault(storage).getItem(studioWorkingCopyStorageKey(context)), context); }
  catch { return { kind: "error", message: UNAVAILABLE, revision: null }; }
}

/** Refuses stale, unreadable and incompatible saved work, including on the first save. */
export function saveStudioWorkingCopy(context: StudioWorkingCopyContext, creation: StudioCreation, expectedRevision: string | null, storage?: StudioWorkingCopyStorage, savedAt = Date.now()): StudioWorkingCopyWrite {
  try {
    const target = storageOrDefault(storage);
    const existing = readStudioWorkingCopy(context, target);
    if (existing.kind === "blocked" || existing.kind === "error") return existing;
    if (existing.revision !== expectedRevision) return { kind: "blocked", message: CONFLICT, revision: existing.revision };
    const safeCreation = readCreation(creation);
    if (!safeCreation || !integer(savedAt, 0, 8640000000000000)) return { kind: "blocked", message: "This creation has unsupported editor values. Review its prompt, references and settings before saving.", revision: existing.revision };
    const restored = restore(safeCreation, context, savedAt);
    if ("error" in restored) return { kind: "blocked", message: restored.error, revision: existing.revision };
    const revision = JSON.stringify({ version: VERSION, accountKey: context.accountKey, campaignId: context.campaignId, savedAt, creation: restored.creation });
    if (revision.length > MAX_RECORD_LENGTH) return { kind: "blocked", message: "This working copy is too large to save. Shorten the prompt or simplify character settings.", revision: existing.revision };
    target.setItem(studioWorkingCopyStorageKey(context), revision);
    return { kind: "saved", savedAt, revision, notices: restored.notices };
  } catch { return { kind: "error", message: UNAVAILABLE, revision: null }; }
}

/** Explicit recovery only; never removes saved drafts, another campaign or another account. */
export function discardStudioWorkingCopy(scope: StudioWorkingCopyScope, expectedRevision: string | null, storage?: StudioWorkingCopyStorage): { kind: "discarded" } | Exclude<StudioWorkingCopyWrite, { kind: "saved" }> {
  try {
    const target = storageOrDefault(storage);
    const key = studioWorkingCopyStorageKey(scope);
    const actual = target.getItem(key);
    if (actual !== expectedRevision) return { kind: "blocked", message: CONFLICT, revision: actual };
    target.removeItem(key);
    return { kind: "discarded" };
  } catch { return { kind: "error", message: UNAVAILABLE, revision: null }; }
}
