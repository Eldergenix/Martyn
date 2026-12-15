import type { StudioGenerationSettings, StudioInfluencerTier, StudioModel } from "./content-studio.js";

/**
 * A deliberately small catalog with model-specific controls. Empty aspectRatios
 * means the API has no aspect-ratio input; the model/source image decides it.
 * Contracts checked against MuAPI OpenAPI and Higgsfield model docs 2026-10-05.
 */
const legacyModels: Omit<StudioModel, "family" | "resolutions">[] = [
  {
    id: "muapi/nano-banana-2", label: "Nano Banana 2", provider: "muapi", kind: "image",
    description: "Create a 1K image from a prompt.",
    aspectRatios: ["1:1", "9:16", "16:9", "4:5", "5:4", "3:4", "4:3", "2:3", "3:2", "21:9"],
    durations: [], reference: "none", maxReferences: 0,
  },
  {
    id: "muapi/nano-banana-2-edit", label: "Nano Banana 2 · reference edit", provider: "muapi", kind: "image",
    description: "Create or edit a 1K image using up to four ordered image references.",
    aspectRatios: ["Auto", "1:1", "9:16", "16:9", "4:5", "5:4", "3:4", "4:3", "2:3", "3:2", "21:9"],
    durations: [], reference: "required", maxReferences: 4,
  },
  {
    id: "muapi/wan2.2-text-to-video", label: "Wan 2.2 · text to video", provider: "muapi", kind: "video",
    description: "Create a 720p video from a prompt.",
    aspectRatios: ["16:9", "9:16"], durations: [5, 8], reference: "none", maxReferences: 0,
  },
  {
    id: "muapi/wan2.2-image-to-video", label: "Wan 2.2 · image to video", provider: "muapi", kind: "video",
    description: "Animate one reference image into a 720p video.",
    aspectRatios: ["16:9", "9:16"], durations: [5, 8], reference: "required", maxReferences: 1,
  },
  {
    id: "higgsfield/z-image/turbo", label: "Z-Image Turbo", provider: "higgsfield", kind: "image",
    description: "Create a 1K PNG from a prompt of up to 800 characters.",
    aspectRatios: ["1:1", "9:16", "16:9", "3:4", "4:3", "2:3", "3:2", "7:9", "9:7", "21:9"],
    durations: [], reference: "none", maxReferences: 0,
  },
  {
    id: "higgsfield/higgsfield-ai/soul/v2/image-to-image", label: "Soul 2 · reference image", provider: "higgsfield", kind: "image",
    description: "Create a 720p image from one reference image and a prompt.",
    aspectRatios: ["4:3", "1:1", "9:16", "16:9", "3:4", "2:3", "3:2"],
    durations: [], reference: "required", maxReferences: 1,
  },
  {
    id: "higgsfield/kling-video/v2.5-turbo/pro/text-to-video", label: "Kling 2.5 Turbo Pro · text to video", provider: "higgsfield", kind: "video",
    description: "Create a video from a prompt. This API does not expose an aspect-ratio control.",
    aspectRatios: [], durations: [5, 10], reference: "none", maxReferences: 0,
  },
  {
    id: "higgsfield/kling-video/v2.5-turbo/pro/image-to-video", label: "Kling 2.5 Turbo Pro · image to video", provider: "higgsfield", kind: "video",
    description: "Animate one reference image; the source image determines the shape.",
    aspectRatios: [], durations: [5, 10], reference: "required", maxReferences: 1,
  },
];

const models: StudioModel[] = [
  {
    id: "higgsfield/kling-video/v3.0/pro/text-to-video", label: "Kling 3.0 Pro · text to video", provider: "higgsfield", kind: "video", family: "video",
    description: "Create a 3–15 second video from a prompt, with optional native sound.",
    aspectRatios: ["16:9", "9:16", "1:1"], durations: [5, 10, 15, 3, 4, 6, 7, 8, 9, 11, 12, 13, 14],
    resolutions: [], reference: "none", maxReferences: 0, supportsSound: true,
  },
  {
    id: "higgsfield/kling-video/v3.0/pro/image-to-video", label: "Kling 3.0 Pro · image to video", provider: "higgsfield", kind: "video", family: "video",
    description: "Animate a start image, optionally guiding the ending with a second image. Source images determine framing.",
    aspectRatios: [], durations: [5, 10, 15, 3, 4, 6, 7, 8, 9, 11, 12, 13, 14],
    resolutions: [], reference: "required", maxReferences: 2, supportsSound: true,
  },
  {
    id: "higgsfield/marketing-studio/image", label: "Marketing Studio Image", provider: "higgsfield", kind: "image", family: "image",
    description: "Generate or edit campaign images from text and up to 16 images. Presets use a product photo and optional model reference.",
    aspectRatios: ["auto", "1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16", "21:9"], durations: [],
    resolutions: ["2k", "1k", "4k"], reference: "optional", maxReferences: 16, supportsPresets: true,
  },
  {
    id: "higgsfield/higgsfield/ai-influencer", label: "AI Influencer", provider: "higgsfield", kind: "image", family: "influencer",
    description: "Create one human or animal character sheet. Fixed 2K, 16:9, medium quality; optional identity and up to three item references.",
    aspectRatios: ["16:9"], durations: [], resolutions: ["2k"], reference: "optional", maxReferences: 3, promptOptional: true,
  },
  {
    id: "higgsfield/higgsfield/genjutsu/restyle/v1.0", label: "Genjutsu · video restyle", provider: "higgsfield", kind: "video", family: "video-edit",
    description: "Restyle a video with a live Higgsfield preset and up to five character images. Keeps source audio and framing; uses the first 30 seconds.",
    aspectRatios: [], durations: [], resolutions: ["720p", "480p", "1080p"], reference: "optional", maxReferences: 5, supportsPresets: true, promptOptional: true,
  },
  {
    id: "higgsfield/bytedance/seedance-2.5/text-to-video", label: "Seedance 2.5 · text to video", provider: "higgsfield", kind: "video", family: "video",
    description: "Create a 4–30 second video from text, with optional generated audio.",
    aspectRatios: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"], durations: [5, 10, 15, 20, 30, 4, 6, 7, 8, 9, 11, 12, 13, 14, 16, 17, 18, 19, 21, 22, 23, 24, 25, 26, 27, 28, 29],
    resolutions: ["720p", "480p", "1080p"], reference: "none", maxReferences: 0, supportsSound: true,
  },
];

export const STUDIO_MODELS: readonly StudioModel[] = Object.freeze(models.map((model) => Object.freeze({
  ...model,
  aspectRatios: Object.freeze([...model.aspectRatios]),
  durations: Object.freeze([...model.durations]),
  resolutions: Object.freeze([...model.resolutions]),
})));

const retiredModels: StudioModel[] = legacyModels.map(model => ({ ...model, family: model.kind === "video" ? "video" : "image", resolutions: [] }));

export function studioModel(id: string): StudioModel {
  // Persisted jobs keep their original provider contract even after catalog changes.
  const model = STUDIO_MODELS.find((candidate) => candidate.id === id) ?? retiredModels.find(candidate => candidate.id === id);
  if (!model) throw new Error("Choose a supported Studio model.");
  return model;
}

export const STUDIO_INFLUENCER_TIERS: readonly StudioInfluencerTier[] = ["normal", "freak", "total", "insects", "frogs", "cats", "dogs", "capybaras", "birds"];

/** Bound the renderer/tool settings before storing or passing them to a provider. */
export function studioGenerationSettings(value: unknown): StudioGenerationSettings {
  if (value === undefined) return {};
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid generation settings.");
  const source = value as Record<string, unknown>, result: StudioGenerationSettings = {};
  const allowed = ["resolution", "sound", "quality", "presetId", "productAssetId", "modelAssetId", "identityAssetId", "sourceVideoAssetId", "influencer"];
  if (Object.keys(source).some(key => !allowed.includes(key))) throw new Error("Unsupported generation setting.");
  for (const key of ["resolution", "presetId", "productAssetId", "modelAssetId", "identityAssetId", "sourceVideoAssetId"] as const) {
    if (source[key] === undefined) continue;
    if (typeof source[key] !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(source[key])) throw new Error("Invalid generation option identifier.");
    result[key] = source[key];
  }
  if (source.sound !== undefined) {
    if (typeof source.sound !== "boolean") throw new Error("Choose whether sound is enabled.");
    result.sound = source.sound;
  }
  if (source.quality !== undefined) {
    if (source.quality !== "high") throw new Error("Marketing Studio uses the documented high quality setting.");
    result.quality = "high";
  }
  if (source.influencer !== undefined) {
    if (!source.influencer || typeof source.influencer !== "object" || Array.isArray(source.influencer)) throw new Error("Invalid influencer settings.");
    const input = source.influencer as Record<string, unknown>;
    if (Object.keys(input).some(key => !["tier", "seed", "variationIndex", "bodyColor", "selection"].includes(key)) || !STUDIO_INFLUENCER_TIERS.includes(input.tier as StudioInfluencerTier)) throw new Error("Choose a supported character type.");
    const influencer: NonNullable<StudioGenerationSettings["influencer"]> = { tier: input.tier as StudioInfluencerTier };
    for (const [key, minimum, maximum] of [["seed", 1, 1_000_000], ["variationIndex", 0, 2_147_483_647]] as const) {
      const number = input[key];
      if (number === undefined) continue;
      if (typeof number !== "number" || !Number.isSafeInteger(number) || number < minimum || number > maximum) throw new Error(`Choose a valid influencer ${key}.`);
      influencer[key] = number;
    }
    if (input.bodyColor !== undefined) {
      if (typeof input.bodyColor !== "string" || !/^#[a-f0-9]{6}$/i.test(input.bodyColor)) throw new Error("Use a six-digit character body color.");
      influencer.bodyColor = input.bodyColor;
    }
    if (["normal", "freak", "total"].includes(influencer.tier) && (influencer.bodyColor !== undefined || (influencer.variationIndex ?? 0) !== 0)) throw new Error("Human characters do not support animal color or variation settings.");
    if (input.selection !== undefined) {
      if (!input.selection || typeof input.selection !== "object" || Array.isArray(input.selection)) throw new Error("Invalid influencer appearance selection.");
      const entries = Object.entries(input.selection);
      if (entries.length > 18) throw new Error("Choose at most 18 appearance categories.");
      influencer.selection = Object.fromEntries(entries.map(([key, choices]) => {
        if (!/^[a-zA-Z0-9_-]{1,100}$/.test(key) || !Array.isArray(choices) || choices.length > 100
          || choices.some(choice => typeof choice !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(choice)) || new Set(choices).size !== choices.length) throw new Error("Invalid influencer appearance selection.");
        return [key, [...choices]];
      }));
    }
    result.influencer = influencer;
  }
  return result;
}
