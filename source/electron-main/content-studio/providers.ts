import { isIP } from "node:net";
import { STUDIO_INFLUENCER_TIERS, studioGenerationSettings, studioModel } from "../../shared/content-studio-models.js";
import type { StudioGenerationSettings, StudioInfluencerOptions, StudioInfluencerTier, StudioMediaKind, StudioModel, StudioPresetPage, StudioProvider } from "../../shared/content-studio.js";

export interface ProviderJobResult {
  status: "queued" | "processing" | "completed" | "failed";
  providerRequestId: string | null;
  outputs: { url: string; kind: StudioMediaKind }[];
  error: string | null;
}

export class StudioProviderError extends Error {
  constructor(message: string, readonly outcomeUnknown: boolean = false) {
    super(message);
    this.name = "StudioProviderError";
  }
}

const API_ORIGINS: Record<StudioProvider, string> = {
  muapi: "https://api.muapi.ai",
  higgsfield: "https://api.higgsfield.ai",
};
const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const MAX_URL_LENGTH = 8192;
const MAX_REFERENCE_URL_LENGTH = 2083;
const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 60_000;

// Paths are fixed here, never constructed from a caller's model ID or a provider response.
// https://open.higgsfield.ai/models/<model-path>/api-reference
const MODEL_PATHS: Readonly<Record<string, string>> = Object.freeze({
  "higgsfield/kling-video/v3.0/pro/text-to-video": "/kling-video/v3.0/pro/text-to-video",
  "higgsfield/kling-video/v3.0/pro/image-to-video": "/kling-video/v3.0/pro/image-to-video",
  "higgsfield/marketing-studio/image": "/marketing-studio/image",
  "higgsfield/higgsfield/ai-influencer": "/higgsfield/ai-influencer",
  "higgsfield/higgsfield/genjutsu/restyle/v1.0": "/higgsfield/genjutsu/restyle/v1.0",
  "higgsfield/bytedance/seedance-2.5/text-to-video": "/bytedance/seedance-2.5/text-to-video",
});

type JsonObject = Record<string, unknown>;
interface ProviderAccess {
  key: string;
  fetch?: typeof fetch;
  assertCurrent: () => Promise<void>;
}
export interface StudioReferenceUrls { product?: string; model?: string; identity?: string; sourceVideo?: string }
interface GenerationInput extends ProviderAccess {
  model: StudioModel;
  prompt: string;
  aspectRatio: string;
  duration: number | null;
  referenceUrls: string[];
  settings?: StudioGenerationSettings;
  roleUrls?: StudioReferenceUrls;
  requestKey?: string;
}

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
}

/** Syntactic public-URL boundary; it deliberately rejects all literal IP addresses. */
export function safeStudioUrl(value: unknown): string {
  const invalid = () => new StudioProviderError("Use a public HTTPS media URL without credentials or a local address.");
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_URL_LENGTH || /[\s\\\u0000-\u001f\u007f]/u.test(value)) throw invalid();
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw invalid(); }
  const host = parsed.hostname.toLowerCase();
  const labels = host.split(".");
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443") || parsed.hash
    || parsed.href.length > MAX_URL_LENGTH || host.length > 253 || host.endsWith(".") || isIP(host.replace(/^\[|\]$/g, "")) !== 0 || labels.length < 2
    || labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
    || !/^[a-z][a-z0-9-]*$/i.test(labels.at(-1) ?? "")
    || /(?:^|\.)(?:localhost|local|localdomain|internal|intranet|lan|home|corp|private|arpa|test|invalid|onion)$/i.test(host)
    || /(?:^|\.)(?:localtest\.me|lvh\.me|nip\.io|sslip\.io)$/i.test(host)) throw invalid();
  return parsed.href;
}

function providerHeaders(provider: StudioProvider, key: string): Record<string, string> {
  const value = key.trim();
  if (!value || value.length > 4096 || /[^\x21-\x7e]/.test(value)) {
    throw new StudioProviderError("Save a valid provider API key before generating content.");
  }
  return provider === "muapi" ? { "x-api-key": value } : { Authorization: `Key ${value}` };
}

function requestId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(value) ? value : null;
}

async function boundedJson(response: Response): Promise<JsonObject> {
  const advertisedLength = response.headers.get("content-length");
  if (advertisedLength && Number(advertisedLength) > MAX_RESPONSE_BYTES) throw new Error("Response too large");
  if (!response.body) throw new Error("Response body missing");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw new Error("Response too large");
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const data = object(JSON.parse(text));
  if (!data) throw new Error("Invalid response object");
  return data;
}

interface RequestOptions extends Pick<ProviderAccess, "fetch" | "assertCurrent"> {
  url: string;
  init: RequestInit;
  submission?: boolean;
  upload?: boolean;
  expectJson?: boolean;
}

/** No automatic retries, redirect following, raw response errors, or credential logging. */
async function providerRequest(options: RequestOptions): Promise<JsonObject> {
  const fetcher = options.fetch ?? globalThis.fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.upload ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
  let dispatched = false;
  try {
    await options.assertCurrent();
    dispatched = true;
    const response = await fetcher(options.url, {
      ...options.init, signal: controller.signal, redirect: "error", credentials: "omit", cache: "no-store",
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      // A timeout/conflict can still leave an accepted request upstream.
      const rejected = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 409;
      throw new StudioProviderError(
        `Provider ${options.upload ? "upload" : "request"} returned HTTP ${response.status}. ${rejected ? "Check the API key, balance, and selected inputs." : "Check the provider dashboard before starting another generation."}`,
        Boolean(options.submission && !rejected),
      );
    }
    if (options.expectJson === false) {
      void response.body?.cancel().catch(() => {});
      return {};
    }
    return await boundedJson(response);
  } catch (error) {
    if (!dispatched || error instanceof StudioProviderError) throw error;
    throw new StudioProviderError(
      options.submission
        ? "The provider did not return a usable submission acknowledgement. Check its dashboard; this generation must not be submitted again automatically."
        : options.upload
          ? "The reference upload did not return a usable response."
          : "The provider status could not be read. Refresh this existing job again later.",
      Boolean(options.submission),
    );
  } finally {
    clearTimeout(timeout);
  }
}

function generationPayload(input: Omit<GenerationInput, keyof ProviderAccess>, model: StudioModel): JsonObject {
  const prompt = input.prompt.trim();
  const promptLimit = model.family === "influencer" ? 4_000 : 10_000;
  if ((!prompt && !model.promptOptional) || prompt.length > promptLimit) throw new StudioProviderError(`Use a prompt between ${model.promptOptional ? 0 : 1} and ${promptLimit} characters, including the campaign brief.`);
  if (!Array.isArray(input.referenceUrls) || input.referenceUrls.length > model.maxReferences
    || (model.reference === "required" && input.referenceUrls.length === 0)) {
    throw new StudioProviderError(model.reference === "none" ? "This model does not accept reference images." : `This model needs between 1 and ${model.maxReferences} reference images.`);
  }
  const references = input.referenceUrls.map((url) => {
    const safe = safeStudioUrl(url);
    if (safe.length > MAX_REFERENCE_URL_LENGTH) throw new StudioProviderError("The reference URL is too long for this provider. Upload the image again.");
    return safe;
  });
  if (model.aspectRatios.length ? !model.aspectRatios.includes(input.aspectRatio) : input.aspectRatio !== "") {
    throw new StudioProviderError("Choose an aspect ratio supported by this model.");
  }
  if (model.durations.length ? !model.durations.includes(input.duration ?? -1) : input.duration !== null) {
    throw new StudioProviderError("Choose a duration supported by this model.");
  }
  const settings = studioGenerationSettings(input.settings), roles = input.roleUrls ?? {};
  for (const url of Object.values(roles)) {
    if (safeStudioUrl(url).length > MAX_REFERENCE_URL_LENGTH) throw new StudioProviderError("The reference URL is too long for this provider. Upload the media again.");
  }
  const marketing = model.id === "higgsfield/marketing-studio/image", influencer = model.family === "influencer", restyle = model.family === "video-edit";
  if (settings.resolution !== undefined && !model.resolutions.includes(settings.resolution)) throw new StudioProviderError("Choose a resolution supported by this model.");
  if (settings.sound !== undefined && !model.supportsSound) throw new StudioProviderError("This model does not have a sound control.");
  if ((settings.presetId !== undefined && !model.supportsPresets) || (settings.quality !== undefined && !marketing)) throw new StudioProviderError("This model does not support the selected campaign settings.");
  if ((settings.productAssetId || settings.modelAssetId || roles.product || roles.model) && !marketing) throw new StudioProviderError("Product and model references are available in Marketing Studio preset mode.");
  if ((settings.identityAssetId || roles.identity || settings.influencer) && !influencer) throw new StudioProviderError("Character identity settings are available with AI Influencer.");
  if ((settings.sourceVideoAssetId || roles.sourceVideo) && !restyle) throw new StudioProviderError("A source video is supported by the video restyle model.");
  for (const [setting, role] of [["productAssetId", "product"], ["modelAssetId", "model"], ["identityAssetId", "identity"], ["sourceVideoAssetId", "sourceVideo"]] as const) {
    if (settings[setting] && !roles[role]) throw new StudioProviderError("A selected reference is unavailable. Select a saved campaign asset.");
  }
  if (settings.presetId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(settings.presetId)) throw new StudioProviderError("Choose an available preset from Higgsfield's catalog.");
  const resolution = settings.resolution ?? model.resolutions[0];
  const payload: JsonObject = { prompt };
  if (model.aspectRatios.length) payload.aspect_ratio = input.aspectRatio;
  if (model.durations.length) payload.duration = input.duration;
  switch (model.id) {
    case "higgsfield/kling-video/v3.0/pro/text-to-video":
    case "higgsfield/kling-video/v3.0/pro/image-to-video":
      payload.sound = settings.sound === false ? "off" : "on";
      payload.cfg_scale = 0.5;
      payload.multi_shots = false;
      if (model.reference === "required") {
        payload.image_url = references[0];
        if (references[1]) payload.last_image_url = references[1];
      }
      break;
    case "higgsfield/bytedance/seedance-2.5/text-to-video":
      payload.resolution = resolution;
      payload.generate_audio = settings.sound !== false;
      payload.output_format = "mp4";
      break;
    case "higgsfield/marketing-studio/image":
      payload.resolution = resolution;
      payload.quality = "high";
      payload.moderation = "auto";
      payload.enhance_prompt = Boolean(settings.presetId);
      if (settings.presetId) {
        if (!roles.product || references.length) throw new StudioProviderError("Preset mode needs one product photo and an optional model photo, without extra direct-edit references.");
        payload.preset_id = settings.presetId;
        payload.image_urls = [roles.product, ...(roles.model ? [roles.model] : [])];
      } else {
        if (roles.product || roles.model) throw new StudioProviderError("Select a campaign preset for the product and model photos.");
        if (references.length) payload.image_urls = references;
      }
      break;
    case "higgsfield/higgsfield/ai-influencer": {
      const character = settings.influencer ?? { tier: "normal" as const };
      return { brief: prompt, tier: character.tier, selection: character.selection ?? {},
        seed: character.seed ?? null, variation_index: character.variationIndex ?? 0,
        image_url: roles.identity ?? null, item_image_urls: references,
        ...(character.bodyColor ? { body_color: character.bodyColor } : {}) };
    }
    case "higgsfield/higgsfield/genjutsu/restyle/v1.0":
      if (!roles.sourceVideo || !settings.presetId) throw new StudioProviderError("Choose a source video and a current Higgsfield restyle preset.");
      payload.video_url = roles.sourceVideo;
      payload.preset_id = settings.presetId;
      payload.image_urls = references;
      payload.resolution = resolution;
      break;
    default: throw new StudioProviderError("Choose a supported Studio model.");
  }
  return payload;
}

/** Validate before the job is claimed so invalid inputs never become a paid attempt. */
export function validateStudioGeneration(input: Omit<GenerationInput, keyof ProviderAccess>): void {
  generationPayload(input, studioModel(input.model.id));
}

function jobResult(data: JsonObject, model: StudioModel, existingId: string | null): ProviderJobResult {
  const returnedId = requestId(data.request_id) ?? requestId(data.id);
  if (existingId && returnedId && returnedId !== existingId) throw new StudioProviderError("The provider returned a different job identifier. Refresh this existing job later.");
  const providerRequestId = returnedId ?? existingId;
  const status = typeof data.status === "string" ? data.status.toLowerCase() : "";
  if (["failed", "error", "nsfw", "moderated", "cancelled", "canceled"].includes(status)) {
    return {
      status: "failed", providerRequestId, outputs: [],
      error: status === "nsfw" || status === "moderated" ? "The provider rejected this generation under its content policy."
        : status === "cancelled" || status === "canceled" ? "The provider canceled this generation."
          : "The provider reported that this generation failed. Check its dashboard for details.",
    };
  }
  const completed = ["completed", "succeeded", "success"].includes(status);
  if (completed) {
    const candidates: unknown[] = model.provider === "higgsfield"
      ? model.kind === "image" ? Array.isArray(data.images) ? data.images : [] : data.video ? [data.video] : []
      : Array.isArray(data.outputs) ? data.outputs : data.output_url ? [data.output_url] : data.url ? [data.url] : data.output ? [data.output] : [];
    try {
      if (candidates.length === 0 || candidates.length > 16) throw new Error("Invalid output count");
      const outputs = candidates.map((entry) => ({ url: safeStudioUrl(typeof entry === "string" ? entry : object(entry)?.url), kind: model.kind }));
      return { status: "completed", providerRequestId, outputs, error: null };
    } catch {
      // Keep the accepted request ID, but never expose unsafe output URLs or call it a usable asset.
      return { status: "failed", providerRequestId, outputs: [], error: "The provider finished but did not return usable public HTTPS media. Check its dashboard for the output." };
    }
  }
  if (!providerRequestId) throw new StudioProviderError("The provider did not return a job identifier. Check its dashboard before starting another generation.", !existingId);
  return { status: ["", "queued", "pending"].includes(status) ? "queued" : "processing", providerRequestId, outputs: [], error: null };
}

export async function startStudioGeneration(input: GenerationInput): Promise<ProviderJobResult> {
  const model = studioModel(input.model.id);
  const path = MODEL_PATHS[model.id];
  if (!path) throw new StudioProviderError("Choose a supported Studio model.");
  const payload = generationPayload(input, model);
  const data = await providerRequest({
    url: `${API_ORIGINS[model.provider]}${path}`,
    init: { method: "POST", headers: { ...providerHeaders(model.provider, input.key), "Content-Type": "application/json",
      ...(model.provider === "higgsfield" && input.requestKey ? { "Idempotency-Key": input.requestKey } : {}) }, body: JSON.stringify(payload) },
    ...(input.fetch ? { fetch: input.fetch } : {}), assertCurrent: input.assertCurrent, submission: true,
  });
  return jobResult(data, model, null);
}

export async function refreshStudioGeneration(input: ProviderAccess & { model: StudioModel; requestId: string }): Promise<ProviderJobResult> {
  const model = studioModel(input.model.id);
  const id = requestId(input.requestId);
  if (!id) throw new StudioProviderError("This generation has no valid provider job identifier.");
  const path = model.provider === "muapi" ? `/api/v1/predictions/${id}/result` : `/requests/${id}/status`;
  const data = await providerRequest({
    url: `${API_ORIGINS[model.provider]}${path}`, init: { method: "GET", headers: providerHeaders(model.provider, input.key) },
    ...(input.fetch ? { fetch: input.fetch } : {}), assertCurrent: input.assertCurrent,
  });
  return jobResult(data, model, id);
}

function catalogText(value: unknown, maximum = 200): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximum || /[\u0000-\u001f\u007f]/.test(value)) throw new StudioProviderError("Higgsfield returned an invalid catalog entry. Refresh the catalog.");
  return value.trim();
}

/** Catalog IDs are read from the current account, never invented or baked into the UI. */
export async function listStudioPresets(input: ProviderAccess & { kind: "marketing" | "video-edit"; cursor?: string }): Promise<StudioPresetPage> {
  if (input.kind !== "marketing" && input.kind !== "video-edit") throw new StudioProviderError("Choose a supported preset catalog.");
  if (input.cursor && (input.kind !== "marketing" || input.cursor.length > 2_000 || /[\u0000-\u001f\u007f]/.test(input.cursor))) throw new StudioProviderError("Refresh the preset catalog.");
  const query = new URLSearchParams({ size: "50", ...(input.cursor ? { cursor: input.cursor } : {}) });
  const path = input.kind === "marketing" ? `/marketing-studio/image/presets?${query}` : "/models/higgsfield/genjutsu/restyle/v1.0/presets";
  const data = await providerRequest({ url: `${API_ORIGINS.higgsfield}${path}`, init: { method: "GET", headers: providerHeaders("higgsfield", input.key) },
    ...(input.fetch ? { fetch: input.fetch } : {}), assertCurrent: input.assertCurrent });
  if (!Array.isArray(data.items) || data.items.length > 2_000) throw new StudioProviderError("Higgsfield returned an invalid preset catalog.");
  const items = data.items.map(value => {
    const entry = object(value);
    if (!entry) throw new StudioProviderError("Higgsfield returned an invalid preset.");
    const id = catalogText(entry.id);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new StudioProviderError("Higgsfield returned an invalid preset identifier.");
    const preview = entry.preview_url ?? entry.image_url;
    return { id, name: catalogText(entry.name), ...(typeof entry.description === "string" && entry.description.trim() ? { description: catalogText(entry.description, 1_000) } : {}),
      ...(preview ? { imageUrl: safeStudioUrl(preview) } : {}) };
  });
  return { items, cursor: input.kind === "marketing" && data.cursor != null ? catalogText(data.cursor, 2_000) : null,
    total: typeof data.total === "number" && Number.isSafeInteger(data.total) && data.total >= items.length ? data.total : items.length };
}

export async function listStudioInfluencerOptions(input: ProviderAccess): Promise<StudioInfluencerOptions> {
  const data = await providerRequest({ url: `${API_ORIGINS.higgsfield}/models/higgsfield/ai-influencer/options`,
    init: { method: "GET", headers: providerHeaders("higgsfield", input.key) },
    ...(input.fetch ? { fetch: input.fetch } : {}), assertCurrent: input.assertCurrent });
  if (!Array.isArray(data.categories) || data.categories.length > 100) throw new StudioProviderError("Higgsfield returned an invalid appearance catalog.");
  const tiers = (value: unknown): StudioInfluencerTier[] => {
    if (!Array.isArray(value) || value.length > STUDIO_INFLUENCER_TIERS.length || value.some(tier => !STUDIO_INFLUENCER_TIERS.includes(tier))) throw new StudioProviderError("Higgsfield returned invalid character types.");
    return value as StudioInfluencerTier[];
  };
  const categories = data.categories.map(value => {
    const category = object(value);
    if (!category || !Number.isSafeInteger(category.max) || Number(category.max) < 1 || Number(category.max) > 100 || !Array.isArray(category.options) || category.options.length > 1_000) throw new StudioProviderError("Higgsfield returned an invalid appearance category.");
    return { key: catalogText(category.key, 100), label: catalogText(category.label), tiers: tiers(category.tiers), max: Number(category.max),
      options: category.options.map(value => {
        const option = object(value);
        if (!option || typeof option.exclusive !== "boolean") throw new StudioProviderError("Higgsfield returned an invalid appearance option.");
        return { key: catalogText(option.key, 100), label: catalogText(option.label), img: option.img == null ? null : safeStudioUrl(option.img),
          color: typeof option.color === "string" && /^#[a-f0-9]{3}(?:[a-f0-9]{3})?(?:[a-f0-9]{2})?$/i.test(option.color) ? option.color : null,
          tiers: option.tiers == null ? null : tiers(option.tiers), slot: option.slot == null ? null : catalogText(option.slot, 100), exclusive: option.exclusive };
      }) };
  });
  return { configRevision: catalogText(typeof data.config_revision === "number" ? String(data.config_revision) : data.config_revision), categories };
}

export function validateInfluencerSelection(settings: StudioGenerationSettings, catalog: StudioInfluencerOptions): void {
  const character = settings.influencer;
  if (!character?.selection) return;
  for (const [key, choices] of Object.entries(character.selection)) {
    const category = catalog.categories.find(candidate => candidate.key === key && candidate.tiers.includes(character.tier));
    if (!category || choices.length > category.max) throw new StudioProviderError("An appearance selection is no longer available for this character type. Refresh its options.");
    const selected = choices.map(choice => category.options.find(option => option.key === choice && (option.tiers === null || option.tiers.includes(character.tier))));
    if (selected.some(option => !option) || selected.length > 1 && selected.some(option => option?.exclusive)) throw new StudioProviderError("Choose compatible options from the current appearance catalog.");
    const slots = selected.flatMap(option => option?.slot ? [option.slot] : []);
    if (new Set(slots).size !== slots.length) throw new StudioProviderError("Choose only one appearance option for each facial feature.");
  }
}

function imageUpload(bytes: Uint8Array, mimeType: string): { blob: Blob; extension: string } {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 12 || bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new StudioProviderError("Upload a JPEG, PNG, or WebP image of at most 10 MB.");
  }
  const prefix = (expected: number[], offset = 0) => expected.every((value, index) => bytes[offset + index] === value);
  const matches = mimeType === "image/jpeg" ? prefix([0xff, 0xd8, 0xff])
    : mimeType === "image/png" ? prefix([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      : mimeType === "image/webp" ? prefix([0x52, 0x49, 0x46, 0x46]) && prefix([0x57, 0x45, 0x42, 0x50], 8) : false;
  if (!matches) throw new StudioProviderError("The file contents must match the selected JPEG, PNG, or WebP image type.");
  return { blob: new Blob([new Uint8Array(bytes).buffer], { type: mimeType }), extension: mimeType === "image/jpeg" ? "jpg" : mimeType.slice(6) };
}

function mediaUpload(bytes: Uint8Array, mimeType: string, provider: StudioProvider): { blob: Blob; extension: string } {
  if (mimeType !== "video/mp4") return imageUpload(bytes, mimeType);
  // MP4's ISO base media header contains its brand box at byte four.
  if (provider !== "higgsfield" || !(bytes instanceof Uint8Array) || bytes.byteLength < 12 || bytes.byteLength > MAX_VIDEO_BYTES
    || ![0x66, 0x74, 0x79, 0x70].every((byte, index) => bytes[index + 4] === byte)) throw new StudioProviderError("Upload an MP4 video of at most 200 MB through Higgsfield.");
  return { blob: new Blob([new Uint8Array(bytes).buffer], { type: mimeType }), extension: "mp4" };
}

function storageHeaders(value: unknown, mimeType: string): Record<string, string> {
  if (value === undefined || value === null) return { "Content-Type": mimeType };
  const headers = object(value);
  if (!headers || Object.keys(headers).length > 32) throw new StudioProviderError("The provider returned invalid reference upload headers.");
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(headers)) {
    // Signed storage headers are allowed; API credentials, cookies, and transport headers are never forwarded.
    if (!/^(?:content-type|content-disposition|cache-control|x-amz-[a-z0-9-]+|x-goog-[a-z0-9-]+|x-ms-[a-z0-9-]+)$/i.test(key)
      || typeof entry !== "string" || entry.length > 4096 || /[\u0000-\u001f\u007f]/u.test(entry)) {
      throw new StudioProviderError("The provider returned unsupported reference upload headers.");
    }
    result[key.toLowerCase()] = entry;
  }
  if (result["content-type"] && result["content-type"] !== mimeType) throw new StudioProviderError("The provider returned a different reference image type.");
  result["content-type"] = mimeType;
  return result;
}

export async function uploadStudioReference(input: ProviderAccess & {
  provider: StudioProvider; mimeType: string; bytes: Uint8Array; name: string;
}): Promise<string> {
  if (input.provider !== "muapi" && input.provider !== "higgsfield") throw new StudioProviderError("Choose a supported upload provider.");
  const { blob, extension } = mediaUpload(input.bytes, input.mimeType, input.provider);
  const auth = providerHeaders(input.provider, input.key);
  const access = { ...(input.fetch ? { fetch: input.fetch } : {}), assertCurrent: input.assertCurrent, upload: true };
  if (input.provider === "muapi") {
    // https://muapi.ai/docs/file-upload — multipart field "file", response { url }.
    const body = new FormData();
    const name = input.name.replace(/[^a-z0-9._ -]/gi, "_").slice(0, 100).replace(/\.[^.]*$/, "") || "reference";
    body.append("file", blob, `${name}.${extension}`);
    const data = await providerRequest({ ...access, url: `${API_ORIGINS.muapi}/api/v1/upload_file`, init: { method: "POST", headers: auth, body } });
    return safeStudioUrl(data.url);
  }
  // https://open.higgsfield.ai/quick-start — signed upload, without API credentials on the PUT.
  const slot = await providerRequest({
    ...access, url: `${API_ORIGINS.higgsfield}/files/generate-upload-url`,
    init: { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ content_type: input.mimeType }) },
  });
  const uploadUrl = safeStudioUrl(slot.upload_url);
  const publicUrl = safeStudioUrl(slot.public_url);
  await providerRequest({
    ...access, url: uploadUrl, init: { method: "PUT", headers: storageHeaders(slot.upload_headers, input.mimeType), body: blob }, expectJson: false,
  });
  return publicUrl;
}
