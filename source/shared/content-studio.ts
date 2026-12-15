/** Shared Studio records. Credentials and local filesystem paths never cross this boundary. */
export type StudioProvider = "muapi" | "higgsfield";
export type StudioMediaKind = "image" | "video" | "audio";
export type StudioJobStatus = "submitting" | "queued" | "processing" | "completed" | "failed" | "outcome_unknown";
export type StudioInfluencerTier = "normal" | "freak" | "total" | "insects" | "frogs" | "cats" | "dogs" | "capybaras" | "birds";
export type StudioCampaignStatus = "planning" | "active" | "completed";
export interface StudioModel {
  id: string;
  label: string;
  provider: StudioProvider;
  kind: StudioMediaKind;
  description: string;
  aspectRatios: readonly string[];
  durations: readonly number[];
  reference: "none" | "optional" | "required";
  maxReferences: number;
  family: "image" | "video" | "influencer" | "video-edit";
  resolutions: readonly string[];
  supportsSound?: boolean;
  supportsPresets?: boolean;
  promptOptional?: boolean;
}
export interface StudioGenerationSettings {
  resolution?: string;
  sound?: boolean;
  quality?: "high";
  presetId?: string;
  productAssetId?: string;
  modelAssetId?: string;
  identityAssetId?: string;
  sourceVideoAssetId?: string;
  influencer?: {
    tier: StudioInfluencerTier;
    seed?: number;
    variationIndex?: number;
    bodyColor?: string;
    selection?: Record<string, string[]>;
  };
}
export interface StudioPreset { id: string; name: string; description?: string; imageUrl?: string }
export interface StudioPresetPage { items: StudioPreset[]; cursor: string | null; total: number }
export interface StudioInfluencerOption {
  key: string; label: string; img: string | null; color: string | null;
  tiers: StudioInfluencerTier[] | null; slot: string | null; exclusive: boolean;
}
export interface StudioInfluencerCategory {
  key: string; label: string; tiers: StudioInfluencerTier[]; max: number; options: StudioInfluencerOption[];
}
export interface StudioInfluencerOptions { configRevision: string; categories: StudioInfluencerCategory[] }
export interface StudioProject {
  id: string;
  name: string;
  brandBrief: string;
  referenceAssetIds: string[];
  agentId: string | null;
  automationEnabled: boolean;
  dailyGenerationLimit: number;
  objective?: string;
  status?: StudioCampaignStatus;
  startsAt?: number | null;
  endsAt?: number | null;
  createdAt: number;
  updatedAt: number;
}
export interface StudioAsset {
  id: string;
  projectId: string;
  jobId: string | null;
  kind: StudioMediaKind;
  name: string;
  url: string;
  createdAt: number;
}
export interface StudioJob {
  id: string;
  projectId: string;
  requestKey: string;
  modelId: string;
  prompt: string;
  referenceAssetIds: string[];
  aspectRatio: string;
  duration: number | null;
  settings?: StudioGenerationSettings;
  status: StudioJobStatus;
  providerRequestId: string | null;
  assetIds: string[];
  error: string | null;
  createdAt: number;
  updatedAt: number;
}
export type StudioDraftStatus = "draft" | "approved" | "scheduled" | "publishing" | "published" | "failed" | "outcome_unknown";
export interface StudioDraft {
  id: string;
  projectId: string;
  caption: string;
  assetIds: string[];
  connectionId: string;
  revision: number;
  approvedRevision: number | null;
  scheduledAt: number | null;
  status: StudioDraftStatus;
  publicationRequestId: string | null;
  publication: { id: string; url: string | null; publishedAt: number } | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}
export interface StudioConnection { id: string; label: string; platform: "x" | "instagram"; supportsImages: boolean; supportsVideo?: boolean }
export interface StudioSnapshot {
  projects: StudioProject[];
  assets: StudioAsset[];
  jobs: StudioJob[];
  drafts: StudioDraft[];
  models: readonly StudioModel[];
  providers: { id: StudioProvider; configured: boolean }[];
  connections: StudioConnection[];
  connectionError: string | null;
}
export interface StudioGenerateInput {
  projectId: string;
  requestKey: string;
  modelId: string;
  prompt: string;
  referenceAssetIds?: string[];
  aspectRatio?: string;
  duration?: number;
  settings?: StudioGenerationSettings;
}
export interface StudioActionArgs {
  snapshot: undefined;
  saveProject: { id?: string; name: string; brandBrief: string; referenceAssetIds: string[]; agentId: string | null; automationEnabled: boolean; dailyGenerationLimit: number;
    objective?: string; status?: StudioCampaignStatus; startsAt?: number | null; endsAt?: number | null };
  listPresets: { kind: "marketing" | "video-edit"; cursor?: string };
  listInfluencerOptions: undefined;
  setProviderKey: { provider: StudioProvider; key: string };
  connectSocial: { platform: "instagram" };
  addReference: { projectId: string; name: string; url: string; kind?: "image" | "video" };
  uploadReference: { projectId: string; name: string; mimeType: string; base64: string; provider: StudioProvider };
  generate: StudioGenerateInput;
  refreshJob: { jobId: string };
  saveDraft: { id?: string; projectId: string; caption: string; assetIds: string[]; connectionId: string };
  approveDraft: { draftId: string; revision: number; scheduledAt?: number };
  revokeDraft: { draftId: string; revision: number };
  publishDraft: { draftId: string; revision: number };
}
export interface StudioActionResults {
  snapshot: StudioSnapshot;
  saveProject: StudioProject;
  listPresets: StudioPresetPage;
  listInfluencerOptions: StudioInfluencerOptions;
  setProviderKey: { configured: boolean };
  connectSocial: { url: string };
  addReference: StudioAsset;
  uploadReference: StudioAsset;
  generate: StudioJob;
  refreshJob: StudioJob;
  saveDraft: StudioDraft;
  approveDraft: StudioDraft;
  revokeDraft: StudioDraft;
  publishDraft: StudioDraft;
}
export type StudioAction = keyof StudioActionArgs;
export interface ContentStudioBridge {
  dispatch<Action extends StudioAction>(action: Action, args: StudioActionArgs[Action]): Promise<StudioActionResults[Action]>;
}
/** Authority is supplied by the coordinator, never inferred from tool arguments. */
export interface StudioAgentContext { agentId: string; accountScope: string; unattended: boolean; toolCallId: string }
