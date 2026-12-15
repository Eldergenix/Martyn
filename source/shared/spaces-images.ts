/** Native Spaces images. Credentials, paths, and image bytes are never included in a snapshot. */
export const SPACES_IMAGE_MODEL = {
  id: "gpt-image-2.5-flare",
  label: "GPT Image 2.5 Flare (OpenAI)",
  sizes: ["1024x1024", "1536x1024", "1024x1536", "auto"],
  backgrounds: ["auto", "opaque", "transparent"],
  supportsEdits: true,
} as const;

export const SPACES_IMAGE_LIMITS = {
  images: 500,
  jobs: 500,
  promptCharacters: 16_000,
  imageBytes: 12 * 1024 * 1024,
  uploadBytes: 10 * 1024 * 1024,
  dimension: 4096,
} as const;

export type SpacesNativeImageSize = typeof SPACES_IMAGE_MODEL.sizes[number];
export type SpacesNativeImageBackground = typeof SPACES_IMAGE_MODEL.backgrounds[number];
export type SpacesNativeImageMimeType = "image/png" | "image/jpeg" | "image/webp";
export type SpacesImageStatus = "submitting" | "completed" | "failed" | "outcome_unknown";

export interface SpacesNativeImage {
  readonly id: string;
  readonly name: string;
  readonly mimeType: SpacesNativeImageMimeType;
  readonly bytes: number;
  readonly width: number;
  readonly height: number;
  readonly origin: "generated" | "upload";
  readonly jobId: string | null;
  readonly createdAt: number;
}

export interface SpacesNativeImageJob {
  readonly id: string;
  readonly requestKey: string;
  readonly modelId: typeof SPACES_IMAGE_MODEL.id;
  readonly prompt: string;
  readonly size: SpacesNativeImageSize;
  readonly background: SpacesNativeImageBackground;
  readonly sourceImageId: string | null;
  readonly status: SpacesImageStatus;
  readonly imageId: string | null;
  readonly error: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface SpacesNativeImageSnapshot {
  readonly model: typeof SPACES_IMAGE_MODEL;
  /** A local credential is present; this does not assert provider acceptance or available credit. */
  readonly configured: boolean;
  readonly images: readonly SpacesNativeImage[];
  readonly jobs: readonly SpacesNativeImageJob[];
}

export interface SpacesNativeImageGenerateInput {
  readonly requestKey: string;
  readonly prompt: string;
  readonly sourceImageId?: string;
  readonly size?: SpacesNativeImageSize;
  readonly background?: SpacesNativeImageBackground;
}

export interface SpacesImageActionArgs {
  snapshot: Record<never, never>;
  generate: SpacesNativeImageGenerateInput;
  /** Reads the original local receipt only. It never resends a provider request. */
  check: { readonly jobId?: string; readonly requestKey?: string };
  read: { readonly imageId: string };
  /** Identical bytes and MIME type share an account-owned content identity. */
  upload: { readonly name: string; readonly mimeType: SpacesNativeImageMimeType; readonly base64: string };
}

export interface SpacesImageActionResults {
  snapshot: SpacesNativeImageSnapshot;
  generate: SpacesNativeImageJob;
  check: SpacesNativeImageJob | null;
  read: { readonly image: SpacesNativeImage; readonly dataUrl: string };
  upload: SpacesNativeImage;
}

export type SpacesImageAction = keyof SpacesImageActionArgs;
export type SpacesNativeImageRequest<Action extends SpacesImageAction = SpacesImageAction> = {
  [Key in Action]: { readonly accountScope: string; readonly action: Key } & SpacesImageActionArgs[Key];
}[Action];

export interface SpacesImagesBridge {
  dispatch<Action extends SpacesImageAction>(request: SpacesNativeImageRequest<Action>): Promise<SpacesImageActionResults[Action]>;
}
