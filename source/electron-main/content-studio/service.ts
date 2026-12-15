import { createHash, randomUUID } from "node:crypto";
import type {
  ContentStudioBridge, StudioAction, StudioActionArgs, StudioActionResults, StudioAgentContext, StudioAsset,
  StudioConnection, StudioDraft, StudioJob, StudioPresetPage, StudioProject, StudioProvider, StudioSnapshot,
} from "../../shared/content-studio.js";
import { STUDIO_MODELS, studioGenerationSettings, studioModel } from "../../shared/content-studio-models.js";
import { listStudioInfluencerOptions, listStudioPresets, refreshStudioGeneration, safeStudioUrl, startStudioGeneration, StudioProviderError, uploadStudioReference,
  validateInfluencerSelection, validateStudioGeneration, type ProviderJobResult, type StudioReferenceUrls } from "./providers.js";
import { createStudioStore, STUDIO_LIMITS, studioIdentifier, studioIds, studioObject, studioText, studioTimestamp,
  type StoredStudioDraft, type StoredStudioJob, type StudioAccountFence, type StudioData } from "./store.js";

export interface StudioPublisher {
  listConnections(): Promise<StudioConnection[]>;
  assertDraft(draft: StudioDraft, assets: StudioAsset[]): Promise<void>;
  publish(input: { draft: StudioDraft; assets: StudioAsset[]; agentId: string | null; attemptId: string;
    assertCurrent(): Promise<void> }): Promise<{ id: string; url: string | null } | { requestId: string }>;
  refreshPublication?(input: { draft: StudioDraft; assets: StudioAsset[]; agentId: string | null; attemptId: string;
    assertCurrent(): Promise<void> }): Promise<{ id: string; url: string | null } | { pending: true }>;
  connectSocial?(input: { platform: "instagram" }): Promise<{ url: string }>;
}
export interface ContentStudioDependencies {
  dataDir: string;
  getAccountKey(): string | null;
  getProviderKey(provider: StudioProvider): Promise<string | null>;
  setProviderKey(provider: StudioProvider, key: string): Promise<void>;
  assertAgentAccess(agentId: string): Promise<void>;
  publisher: StudioPublisher;
  fetch?: typeof fetch;
  now?: () => number;
}
export interface ContentStudio extends ContentStudioBridge {
  dispatchForAgent<Action extends StudioAction>(action: Action, args: StudioActionArgs[Action], context: StudioAgentContext): Promise<StudioActionResults[Action]>;
  reset(): void;
  start(): void;
  tick(): Promise<void>;
  dispose(): void;
}

const agentActions = new Set<StudioAction>(["snapshot", "listPresets", "listInfluencerOptions", "generate", "refreshJob", "saveDraft", "publishDraft"]);
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const publicJob = (job: StoredStudioJob): StudioJob => {
  const { fingerprint: _f, effectivePrompt: _p, referenceUrls: _r, roleUrls: _u, initiatingAgentId: _a, projectDigest: _d, ...result } = job;
  return result;
};
const publicDraft = (draft: StoredStudioDraft): StudioDraft => { const { publishAttemptId: _a, ...result } = draft; return result; };
function provider(value: unknown): StudioProvider {
  if (value !== "muapi" && value !== "higgsfield") throw new Error("Choose a supported media provider.");
  return value;
}
function positiveInteger(value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max) throw new Error(`Choose a whole number from 1 to ${max}.`);
  return value;
}
function outcomeUnknown(error: unknown): boolean {
  return !(error instanceof Error && "outcomeUnknown" in error && error.outcomeUnknown === false);
}
function providerMessage(error: unknown, fallback: string): string {
  return error instanceof StudioProviderError ? error.message.slice(0, 500) : fallback;
}

/** Main-process owner for the same content jobs used by the Studio page and bots. */
export function createContentStudio(deps: ContentStudioDependencies): ContentStudio {
  const store = createStudioStore(deps), now = deps.now ?? Date.now;
  const initialized = new Map<number, Promise<void>>();
  const refreshing = new Map<string, Promise<StudioJob>>();
  const refreshingPublications = new Map<string, Promise<StudioDraft>>();
  let timer: ReturnType<typeof setInterval> | undefined, ticking = false, disposed = false;
  const transport = deps.fetch ? { fetch: deps.fetch } : {};

  async function assertAuthority(account: StudioAccountFence, context?: StudioAgentContext) {
    store.assertCurrent(account);
    if (disposed) throw new Error("Content Studio is closed.");
    if (context) {
      if (context.accountScope !== account.key) throw new Error("The bot belongs to another account.");
      studioIdentifier(context.agentId);
      await deps.assertAgentAccess(context.agentId);
      store.assertCurrent(account);
    }
  }
  async function begin(context?: StudioAgentContext): Promise<StudioAccountFence> {
    const account = store.capture();
    await assertAuthority(account, context);
    let initialization = initialized.get(account.generation);
    if (!initialization) {
      initialization = store.transact(account, data => {
        for (const job of data.jobs) if (job.status === "submitting") {
          job.status = "outcome_unknown"; job.error = "Submission was interrupted before the provider acknowledgement was saved. Check the provider before generating again."; job.updatedAt = now();
        }
        for (const draft of data.drafts) if (draft.status === "publishing" && !draft.publicationRequestId) {
          draft.status = "outcome_unknown"; draft.error = "Publication was interrupted. Check the connected account before creating another post."; draft.updatedAt = now();
        }
      });
      initialized.set(account.generation, initialization);
      initialization.catch(() => { if (initialized.get(account.generation) === initialization) initialized.delete(account.generation); });
    }
    await initialization;
    await assertAuthority(account, context);
    return account;
  }
  function project(data: StudioData, id: unknown, context?: StudioAgentContext): StudioProject {
    const found = data.projects.find(v => v.id === studioIdentifier(id));
    if (!found || context && found.agentId !== context.agentId) throw new Error("This Studio project is not available to you.");
    return found;
  }
  function selectedAssets(data: StudioData, owner: StudioProject, ids: string[]): StudioAsset[] {
    return ids.map(id => {
      const asset = data.assets.find(v => v.id === id && v.projectId === owner.id);
      if (!asset) throw new Error("A selected asset is not in this Studio project.");
      return asset;
    });
  }
  async function keyFor(account: StudioAccountFence, id: StudioProvider): Promise<string> {
    store.assertCurrent(account);
    const key = await deps.getProviderKey(id);
    store.assertCurrent(account);
    if (!key?.trim()) throw new Error(id === "higgsfield" ? "Configure HF_CREDENTIALS in this project's local .env.local file to use Higgsfield. Never paste the key into chat." : "The original MuAPI key is required to refresh this older job.");
    return key;
  }

  async function snapshot(account: StudioAccountFence, context?: StudioAgentContext): Promise<StudioSnapshot> {
    const data = await store.read(account);
    const projects = data.projects.filter(v => !context || v.agentId === context.agentId), ids = new Set(projects.map(v => v.id));
    const providers = await Promise.all((["higgsfield"] as const).map(async id => ({ id, configured: Boolean(await deps.getProviderKey(id)) })));
    let connections: StudioConnection[] = [], connectionError: string | null = null;
    try { connections = await deps.publisher.listConnections(); }
    catch { connectionError = "Connected social accounts could not be loaded. Reconnect the account in Connectors and try again."; }
    await assertAuthority(account, context);
    return { projects, assets: data.assets.filter(v => ids.has(v.projectId)), jobs: data.jobs.filter(v => ids.has(v.projectId)).map(publicJob),
      drafts: data.drafts.filter(v => ids.has(v.projectId)).map(publicDraft), models: STUDIO_MODELS, providers, connections, connectionError };
  }

  async function presets(account: StudioAccountFence, raw: unknown, context?: StudioAgentContext): Promise<StudioPresetPage> {
    const a = studioObject(raw);
    if (a.kind !== "marketing" && a.kind !== "video-edit") throw new Error("Choose a supported preset catalog.");
    const cursor = a.cursor === undefined ? undefined : studioText(a.cursor, 2_000);
    const key = await keyFor(account, "higgsfield");
    return listStudioPresets({ key, kind: a.kind, ...(cursor ? { cursor } : {}), assertCurrent: () => assertAuthority(account, context), ...transport });
  }

  async function influencerOptions(account: StudioAccountFence, context?: StudioAgentContext) {
    const key = await keyFor(account, "higgsfield");
    return listStudioInfluencerOptions({ key, assertCurrent: () => assertAuthority(account, context), ...transport });
  }

  async function assertPreset(account: StudioAccountFence, kind: "marketing" | "video-edit", id: string, context?: StudioAgentContext) {
    let cursor: string | undefined;
    const seen = new Set<string>();
    for (let page = 0; page < 100; page += 1) {
      const catalog = await presets(account, { kind, ...(cursor ? { cursor } : {}) }, context);
      if (catalog.items.some(item => item.id === id)) return;
      if (!catalog.cursor || seen.has(catalog.cursor)) break;
      seen.add(catalog.cursor); cursor = catalog.cursor;
    }
    throw new Error("This Higgsfield preset is no longer available. Refresh the catalog and choose another preset.");
  }

  async function saveProject(account: StudioAccountFence, raw: unknown) {
    const a = studioObject(raw), name = studioText(a.name, 120), brandBrief = studioText(a.brandBrief, 4_000, true);
    const referenceAssetIds = studioIds(a.referenceAssetIds), agentId = a.agentId === null ? null : studioIdentifier(a.agentId);
    if (typeof a.automationEnabled !== "boolean") throw new Error("Choose whether bot generation is enabled.");
    const automationEnabled = a.automationEnabled, dailyGenerationLimit = positiveInteger(a.dailyGenerationLimit, 20);
    if (automationEnabled && !agentId) throw new Error("Assign a bot before enabling automated generation.");
    if (agentId) { await deps.assertAgentAccess(agentId); store.assertCurrent(account); }
    return store.transact(account, data => {
      const previous = a.id === undefined ? null : project(data, a.id);
      if (!previous && data.projects.length >= STUDIO_LIMITS.projects) throw new Error("The Studio project limit has been reached.");
      if (!previous && referenceAssetIds.length) throw new Error("Create the project before adding its references.");
      if (previous) selectedAssets(data, previous, referenceAssetIds);
      const objective = a.objective === undefined ? previous?.objective ?? "" : studioText(a.objective, 2_000, true);
      const status = a.status === undefined ? previous?.status ?? "planning" : a.status;
      if (status !== "planning" && status !== "active" && status !== "completed") throw new Error("Choose a campaign status.");
      const startsAt = a.startsAt === undefined ? previous?.startsAt ?? null : a.startsAt === null ? null : studioTimestamp(a.startsAt);
      const endsAt = a.endsAt === undefined ? previous?.endsAt ?? null : a.endsAt === null ? null : studioTimestamp(a.endsAt);
      if (startsAt !== null && endsAt !== null && endsAt < startsAt) throw new Error("The campaign end date must follow its start date.");
      const value: StudioProject = { id: previous?.id ?? randomUUID(), name, brandBrief, referenceAssetIds, agentId, automationEnabled, objective, status, startsAt, endsAt,
        dailyGenerationLimit, createdAt: previous?.createdAt ?? now(), updatedAt: now() };
      if (previous) data.projects[data.projects.indexOf(previous)] = value; else data.projects.push(value);
      return value;
    });
  }
  async function addReference(account: StudioAccountFence, raw: unknown) {
    const a = studioObject(raw), name = studioText(a.name, 160), url = safeStudioUrl(a.url);
    const kind = a.kind ?? "image";
    if (kind !== "image" && kind !== "video") throw new Error("Add an image or video reference.");
    return store.transact(account, data => {
      const owner = project(data, a.projectId);
      if (data.assets.length >= STUDIO_LIMITS.assets) throw new Error("The Studio asset limit has been reached.");
      const asset: StudioAsset = { id: randomUUID(), projectId: owner.id, jobId: null, kind, name, url, createdAt: now() };
      data.assets.push(asset); return asset;
    });
  }
  async function uploadReference(account: StudioAccountFence, raw: unknown) {
    const a = studioObject(raw), projectId = studioIdentifier(a.projectId), name = studioText(a.name, 160), id = provider(a.provider);
    const mimeType = studioText(a.mimeType, 80);
    if (!["image/png", "image/jpeg", "image/webp", "video/mp4"].includes(mimeType) || mimeType === "video/mp4" && id !== "higgsfield") throw new Error("Upload a PNG, JPEG, WebP image or Higgsfield MP4 video reference.");
    const maxBytes = (mimeType === "video/mp4" ? 200 : 10) * 1024 * 1024;
    if (typeof a.base64 !== "string" || a.base64.length > Math.ceil(maxBytes / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(a.base64) || a.base64.length % 4 !== 0) throw new Error("Upload an image up to 10 MB or an MP4 video up to 200 MB.");
    const bytes = Buffer.from(a.base64, "base64");
    if (!bytes.length || bytes.length > maxBytes) throw new Error("Upload an image up to 10 MB or an MP4 video up to 200 MB.");
    const assertCurrent = async () => { await assertAuthority(account); project(await store.read(account), projectId); };
    await assertCurrent();
    if ((await store.read(account)).assets.length >= STUDIO_LIMITS.assets) throw new Error("The Studio asset limit has been reached.");
    const key = await keyFor(account, id);
    let url: string;
    try { url = await uploadStudioReference({ provider: id, key, mimeType, bytes, name, assertCurrent, ...transport }); }
    catch (error) { throw new Error(providerMessage(error, "Reference upload was not confirmed. Try a public image URL or upload again.")); }
    await assertCurrent();
    return addReference(account, { projectId, name, url, kind: mimeType === "video/mp4" ? "video" : "image" });
  }

  function applyResult(data: StudioData, job: StoredStudioJob, result: ProviderJobResult) {
    if (result.providerRequestId) job.providerRequestId = studioText(result.providerRequestId, 512);
    if (result.status === "completed") {
      if (!result.outputs.length || result.outputs.length > 8) throw new Error("The provider returned no usable media.");
      if (data.assets.length + result.outputs.length > STUDIO_LIMITS.assets) throw new Error("The Studio asset limit has been reached.");
      const assets = result.outputs.map((output, index): StudioAsset => ({ id: randomUUID(), projectId: job.projectId, jobId: job.id,
        kind: output.kind, name: `${(job.prompt || studioModel(job.modelId).label).slice(0, 130)}${index ? ` (${index + 1})` : ""}`, url: safeStudioUrl(output.url), createdAt: now() }));
      data.assets.push(...assets); job.assetIds = assets.map(v => v.id);
    } else if (result.status !== "failed" && !job.providerRequestId) throw new Error("The provider did not acknowledge this job.");
    job.status = result.status; job.error = result.error?.slice(0, 500) ?? null; job.updatedAt = now();
  }
  async function generate(account: StudioAccountFence, raw: unknown, context?: StudioAgentContext): Promise<StudioJob> {
    const a = studioObject(raw), requestKey = studioIdentifier(a.requestKey), model = studioModel(studioText(a.modelId, 200));
    if (!STUDIO_MODELS.some(active => active.id === model.id)) throw new Error("This older model is available for existing job status only. Choose a current Higgsfield model.");
    const prompt = studioText(a.prompt, 8_000, Boolean(model.promptOptional)), projectId = studioIdentifier(a.projectId), settings = studioGenerationSettings(a.settings);
    const aspectRatio = a.aspectRatio === undefined ? model.aspectRatios[0] ?? "" : studioText(a.aspectRatio, 32, true);
    if (model.aspectRatios.length ? !model.aspectRatios.includes(aspectRatio) : aspectRatio !== "") throw new Error("Choose an aspect ratio supported by this model.");
    const duration = a.duration === undefined ? model.durations[0] ?? null : positiveInteger(a.duration, 600);
    if (model.durations.length ? duration === null || !model.durations.includes(duration) : duration !== null) throw new Error("Choose a duration supported by this model.");
    const key = await keyFor(account, model.provider);
    await assertAuthority(account, context);
    // Catalog lookups are read-only. Check selectable IDs before claiming a new billable request.
    const saved = await store.read(account);
    project(saved, projectId, context);
    const existingRequest = saved.jobs.some(job => job.projectId === projectId && job.requestKey === requestKey);
    if (!existingRequest && settings.presetId) await assertPreset(account, model.family === "video-edit" ? "video-edit" : "marketing", settings.presetId, context);
    if (!existingRequest && settings.influencer?.selection && Object.keys(settings.influencer.selection).length) validateInfluencerSelection(settings, await influencerOptions(account, context));
    const claimed = await store.transact(account, data => {
      const owner = project(data, projectId, context);
      const referenceAssetIds = a.referenceAssetIds === undefined ? model.reference === "none" || settings.presetId || model.family === "influencer" ? [] : [...owner.referenceAssetIds] : studioIds(a.referenceAssetIds);
      const references = selectedAssets(data, owner, referenceAssetIds);
      if (references.some(v => v.kind !== "image") || references.length > model.maxReferences || model.reference === "required" && references.length === 0 || model.reference === "none" && references.length) throw new Error("Choose image references supported by this model.");
      const referenceUrls = references.map(v => safeStudioUrl(v.url));
      const roleUrls: StudioReferenceUrls = {};
      for (const [setting, role, kind] of [["productAssetId", "product", "image"], ["modelAssetId", "model", "image"], ["identityAssetId", "identity", "image"], ["sourceVideoAssetId", "sourceVideo", "video"]] as const) {
        const id = settings[setting];
        if (!id) continue;
        const asset = selectedAssets(data, owner, [id])[0]!;
        if (asset.kind !== kind) throw new Error(`Choose a ${kind} for the ${role === "sourceVideo" ? "source video" : role} reference.`);
        roleUrls[role] = safeStudioUrl(asset.url);
      }
      const effectivePrompt = owner.brandBrief ? `${prompt}\n\nBrand guidance:\n${owner.brandBrief}` : prompt;
      validateStudioGeneration({ model, prompt: effectivePrompt, aspectRatio, duration, referenceUrls, settings, roleUrls });
      const fingerprint = hash({ projectId, modelId: model.id, prompt, effectivePrompt, referenceAssetIds, referenceUrls, aspectRatio, duration,
        ...(Object.keys(settings).length ? { settings } : {}), ...(Object.keys(roleUrls).length ? { roleUrls } : {}) });
      const existing = data.jobs.find(v => v.projectId === projectId && v.requestKey === requestKey);
      if (existing) {
        if (existing.fingerprint !== fingerprint || context && existing.initiatingAgentId !== context.agentId) throw new Error("This request key already belongs to a different generation.");
        return { job: existing, fresh: false };
      }
      if (context) {
        if (!owner.automationEnabled) throw new Error("Enable automated generation for this project in Content Studio first.");
        const day = new Date(now()).toISOString().slice(0, 10);
        if (data.jobs.filter(v => v.projectId === projectId && new Date(v.createdAt).toISOString().slice(0, 10) === day).length >= owner.dailyGenerationLimit) throw new Error("This project's daily generation limit has been reached. It resets at 00:00 UTC.");
      }
      if (data.jobs.length >= STUDIO_LIMITS.jobs || data.assets.length >= STUDIO_LIMITS.assets) throw new Error("The Studio storage limit has been reached.");
      const job: StoredStudioJob = { id: randomUUID(), projectId, requestKey, modelId: model.id, prompt, referenceAssetIds, aspectRatio, duration,
        settings, roleUrls,
        status: "submitting", providerRequestId: null, assetIds: [], error: null, createdAt: now(), updatedAt: now(),
        fingerprint, effectivePrompt, referenceUrls, initiatingAgentId: context?.agentId ?? null, projectDigest: hash(owner) };
      data.jobs.push(job); return { job, fresh: true };
    });
    if (!claimed.fresh) return publicJob(claimed.job);
    const assertCurrent = async () => {
      await assertAuthority(account, context); const data = await store.read(account), owner = project(data, projectId, context);
      const current = data.jobs.find(v => v.id === claimed.job.id);
      if (hash(owner) !== claimed.job.projectDigest || current?.status !== "submitting" || current.fingerprint !== claimed.job.fingerprint || context && !owner.automationEnabled) throw new Error("The project changed before generation started.");
    };
    try {
      const result = await startStudioGeneration({ model, prompt: claimed.job.effectivePrompt, aspectRatio, duration,
        referenceUrls: claimed.job.referenceUrls, settings, roleUrls: claimed.job.roleUrls ?? {}, requestKey: claimed.job.id, key, assertCurrent, ...transport });
      store.assertCurrent(account);
      return await store.transact(account, data => {
        const job = data.jobs.find(v => v.id === claimed.job.id);
        if (!job || job.status !== "submitting") throw new Error("The generation state changed.");
        applyResult(data, job, result); return publicJob(job);
      });
    } catch (error) {
      store.assertCurrent(account);
      return store.transact(account, data => {
        const job = data.jobs.find(v => v.id === claimed.job.id);
        if (!job) throw new Error("The generation is no longer available.");
        job.status = outcomeUnknown(error) ? "outcome_unknown" : "failed";
        job.error = providerMessage(error, "The generation outcome could not be confirmed. Check the provider before submitting another request."); job.updatedAt = now();
        return publicJob(job);
      });
    }
  }

  async function refreshJob(account: StudioAccountFence, raw: unknown, context?: StudioAgentContext): Promise<StudioJob> {
    const jobId = studioIdentifier(studioObject(raw).jobId), data = await store.read(account), job = data.jobs.find(v => v.id === jobId);
    if (!job) throw new Error("This generation is not available.");
    project(data, job.projectId, context);
    if (context && job.initiatingAgentId !== context.agentId) throw new Error("This generation was not created by this bot.");
    if (["completed", "failed"].includes(job.status)) return publicJob(job);
    if (!job.providerRequestId) throw new Error("The provider did not acknowledge this request. Check the provider before generating again.");
    const identity = `${account.generation}:${jobId}`, active = refreshing.get(identity);
    if (active) return active;
    const run = async (): Promise<StudioJob> => {
      const model = studioModel(job.modelId);
      try {
        const key = await keyFor(account, model.provider);
        const result = await refreshStudioGeneration({ model, requestId: job.providerRequestId!, key,
          assertCurrent: () => assertAuthority(account, context), ...transport });
        await assertAuthority(account, context);
        return await store.transact(account, latest => {
          const current = latest.jobs.find(v => v.id === jobId);
          if (!current || current.providerRequestId !== job.providerRequestId) throw new Error("The generation state changed.");
          project(latest, current.projectId, context);
          if (current.status !== "completed" && current.status !== "failed") applyResult(latest, current, result);
          return publicJob(current);
        });
      } catch (error) {
        await assertAuthority(account, context);
        return store.transact(account, latest => {
          const current = latest.jobs.find(v => v.id === jobId);
          if (!current) throw new Error("This generation is not available.");
          if (current.status !== "completed" && current.status !== "failed") {
            current.error = providerMessage(error, "The provider status is temporarily unavailable. Studio will check the original job again."); current.updatedAt = now();
          }
          return publicJob(current);
        });
      }
    };
    const result = run().finally(() => { if (refreshing.get(identity) === result) refreshing.delete(identity); });
    refreshing.set(identity, result); return result;
  }

  async function saveDraft(account: StudioAccountFence, raw: unknown, context?: StudioAgentContext) {
    const a = studioObject(raw), caption = studioText(a.caption, 4_000, true), assetIds = studioIds(a.assetIds, 4), connectionId = studioText(a.connectionId, 300, true);
    if (!caption && !assetIds.length) throw new Error("Add a caption or an asset to the draft.");
    await assertAuthority(account, context);
    return store.transact(account, data => {
      const owner = project(data, a.projectId, context); selectedAssets(data, owner, assetIds);
      const previous = a.id === undefined ? null : data.drafts.find(v => v.id === studioIdentifier(a.id) && v.projectId === owner.id);
      if (a.id !== undefined && !previous) throw new Error("This draft is not available.");
      if (previous && ["publishing", "published", "outcome_unknown"].includes(previous.status)) throw new Error("This draft has already reached publication. Keep its receipt and create a new draft instead.");
      if (!previous && data.drafts.length >= STUDIO_LIMITS.drafts) throw new Error("The Studio draft limit has been reached.");
      const draft: StoredStudioDraft = { id: previous?.id ?? randomUUID(), projectId: owner.id, caption, assetIds, connectionId,
        revision: (previous?.revision ?? 0) + 1, approvedRevision: null, scheduledAt: null, status: "draft", publication: null,
        error: null, createdAt: previous?.createdAt ?? now(), updatedAt: now(), publishAttemptId: null, publicationRequestId: null };
      if (previous) data.drafts[data.drafts.indexOf(previous)] = draft; else data.drafts.push(draft);
      return publicDraft(draft);
    });
  }
  async function approval(account: StudioAccountFence, raw: unknown, revoke: boolean) {
    const a = studioObject(raw), draftId = studioIdentifier(a.draftId), revision = positiveInteger(a.revision, Number.MAX_SAFE_INTEGER);
    const scheduledAt = a.scheduledAt === undefined ? null : studioTimestamp(a.scheduledAt);
    if (!revoke && scheduledAt !== null && scheduledAt <= now()) throw new Error("Choose a future publication time, or approve without a schedule.");
    const read = await store.read(account), draft = read.drafts.find(v => v.id === draftId);
    if (!draft || draft.revision !== revision) throw new Error("This draft changed. Review its latest revision first.");
    if (!revoke) {
      if (["publishing", "published", "outcome_unknown", "failed"].includes(draft.status)) throw new Error("This publication cannot be approved again. Edit a failed draft, or check an uncertain post first.");
      await deps.publisher.assertDraft(publicDraft(draft), selectedAssets(read, project(read, draft.projectId), draft.assetIds));
      await assertAuthority(account);
    }
    return store.transact(account, data => {
      const current = data.drafts.find(v => v.id === draftId);
      if (!current || current.revision !== revision || current.status !== draft.status) throw new Error("This draft changed. Review its latest revision first.");
      if (current.status === "published") throw new Error("This post has already been published.");
      if (revoke) {
        const uncertain = current.status === "publishing" || current.status === "outcome_unknown";
        current.approvedRevision = null; current.scheduledAt = null; current.status = uncertain ? "outcome_unknown" : "draft";
        current.error = uncertain ? "Approval was revoked while publication may have been in progress. Check the connected account before posting again." : null;
      } else {
        current.approvedRevision = revision; current.scheduledAt = scheduledAt; current.status = scheduledAt === null ? "approved" : "scheduled"; current.error = null;
      }
      current.updatedAt = now(); return publicDraft(current);
    });
  }
  async function publishDraft(account: StudioAccountFence, raw: unknown, context?: StudioAgentContext): Promise<StudioDraft> {
    const a = studioObject(raw), draftId = studioIdentifier(a.draftId), revision = positiveInteger(a.revision, Number.MAX_SAFE_INTEGER);
    await assertAuthority(account, context);
    const claimed = await store.transact(account, data => {
      const draft = data.drafts.find(v => v.id === draftId);
      if (!draft) throw new Error("This draft is not available.");
      const owner = project(data, draft.projectId, context);
      if (draft.revision !== revision) throw new Error("This draft changed. Review its latest revision first.");
      if (draft.status === "published" || draft.status === "publishing" && draft.publicationRequestId) return { draft, assets: selectedAssets(data, owner, draft.assetIds), fresh: false, agentId: owner.agentId };
      if (draft.approvedRevision !== revision || !["approved", "scheduled"].includes(draft.status)) throw new Error("The current draft revision needs your approval in Content Studio before publication.");
      if (draft.scheduledAt !== null && draft.scheduledAt > now()) throw new Error("This post is scheduled for a later time.");
      draft.status = "publishing"; draft.publishAttemptId = randomUUID(); draft.updatedAt = now(); draft.error = null;
      return { draft, assets: selectedAssets(data, owner, draft.assetIds), fresh: true, agentId: owner.agentId };
    });
    if (!claimed.fresh) return publicDraft(claimed.draft);
    const attemptId = claimed.draft.publishAttemptId!;
    const assertCurrent = async () => {
      await assertAuthority(account, context);
      if (claimed.agentId) { await deps.assertAgentAccess(claimed.agentId); store.assertCurrent(account); }
      const data = await store.read(account), draft = data.drafts.find(v => v.id === draftId);
      if (!draft || draft.status !== "publishing" || draft.revision !== revision || draft.approvedRevision !== revision || draft.publishAttemptId !== attemptId || draft.scheduledAt !== null && draft.scheduledAt > now()) throw new Error("Publication approval or ownership changed.");
      const owner = project(data, draft.projectId, context);
      if (owner.agentId !== claimed.agentId) throw new Error("The project bot assignment changed.");
    };
    try {
      const result = await deps.publisher.publish({ draft: publicDraft(claimed.draft), assets: claimed.assets, agentId: claimed.agentId, attemptId, assertCurrent });
      store.assertCurrent(account);
      return await store.transact(account, data => {
        const draft = data.drafts.find(v => v.id === draftId);
        if (!draft || draft.revision !== revision || draft.publishAttemptId !== attemptId) throw new Error("Publication receipt ownership changed.");
        if ("requestId" in result) {
          draft.publicationRequestId = studioText(result.requestId, 512);
          // A revoke after dispatch cannot cancel the remote request; retain its handle for read-only recovery.
          if (draft.approvedRevision === revision) { draft.status = "publishing"; draft.error = null; }
        } else {
          draft.publication = { id: studioText(result.id, 512), url: result.url === null ? null : safeStudioUrl(result.url), publishedAt: now() };
          draft.status = "published"; draft.error = null;
        }
        draft.updatedAt = now(); return publicDraft(draft);
      });
    } catch (error) {
      store.assertCurrent(account);
      return store.transact(account, data => {
        const draft = data.drafts.find(v => v.id === draftId);
        if (!draft || draft.revision !== revision || draft.publishAttemptId !== attemptId) throw new Error("Publication receipt ownership changed.");
        const unknown = outcomeUnknown(error);
        draft.status = unknown ? "outcome_unknown" : "failed";
        // Only the publisher's own errors are safe summaries; never retain raw connector responses.
        draft.error = error instanceof Error && error.name === "PublicationError" ? error.message.slice(0, 500) : unknown
          ? "Publication could not be confirmed. Check the connected account before creating another post."
          : "Publication was not accepted. Edit and approve the draft before trying again.";
        draft.updatedAt = now(); return publicDraft(draft);
      });
    }
  }

  async function refreshPublication(account: StudioAccountFence, draftId: string): Promise<StudioDraft> {
    const data = await store.read(account), draft = data.drafts.find(v => v.id === draftId);
    if (!draft || !draft.publicationRequestId || !draft.publishAttemptId || !["publishing", "outcome_unknown"].includes(draft.status)) throw new Error("This publication has no pending provider request.");
    const owner = project(data, draft.projectId), refresh = deps.publisher.refreshPublication;
    if (!refresh) throw new Error("This connection does not support publication status refresh.");
    const identity = `${account.generation}:${draftId}`, active = refreshingPublications.get(identity);
    if (active) return active;
    const run = async (): Promise<StudioDraft> => {
      const assertCurrent = async () => {
        await assertAuthority(account);
        const current = (await store.read(account)).drafts.find(v => v.id === draftId);
        if (!current || current.publicationRequestId !== draft.publicationRequestId || current.publishAttemptId !== draft.publishAttemptId || current.revision !== draft.revision) throw new Error("The publication request changed.");
      };
      try {
        const result = await refresh({ draft: publicDraft(draft), assets: selectedAssets(data, owner, draft.assetIds), agentId: owner.agentId,
          attemptId: draft.publishAttemptId!, assertCurrent });
        await assertCurrent();
        return await store.transact(account, latest => {
          const current = latest.drafts.find(v => v.id === draftId)!;
          if (!("pending" in result)) {
            current.publication = { id: studioText(result.id, 512), url: result.url === null ? null : safeStudioUrl(result.url), publishedAt: now() };
            current.status = "published"; current.error = null;
          }
          current.updatedAt = now(); return publicDraft(current);
        });
      } catch (error) {
        store.assertCurrent(account);
        return store.transact(account, latest => {
          const current = latest.drafts.find(v => v.id === draftId);
          if (!current || current.publicationRequestId !== draft.publicationRequestId) throw new Error("The publication request changed.");
          // Read failures leave the original remote request available for another status check.
          if (current.status !== "published") {
            if (error instanceof Error && error.name === "PublicationError" && "terminal" in error && error.terminal === true) current.status = "failed";
            current.error = error instanceof Error && error.name === "PublicationError" ? error.message.slice(0, 500)
              : "Publication status is temporarily unavailable. Studio will check the original request again.";
            current.updatedAt = now();
          }
          return publicDraft(current);
        });
      }
    };
    const result = run().finally(() => { if (refreshingPublications.get(identity) === result) refreshingPublications.delete(identity); });
    refreshingPublications.set(identity, result); return result;
  }

  async function dispatch<Action extends StudioAction>(action: Action, args: StudioActionArgs[Action], context?: StudioAgentContext): Promise<StudioActionResults[Action]> {
    if (context && !agentActions.has(action)) throw new Error("Only you can change Studio settings, credentials, references or publication approval.");
    const account = await begin(context);
    let result: unknown;
    switch (action) {
      case "snapshot": result = await snapshot(account, context); break;
      case "saveProject": result = await saveProject(account, args); break;
      case "listPresets": result = await presets(account, args, context); break;
      case "listInfluencerOptions": result = await influencerOptions(account, context); break;
      case "setProviderKey": {
        const a = studioObject(args), id = provider(a.provider);
        if (typeof a.key !== "string" || a.key.length > 4_096 || /[\s\u0000-\u001f\u007f]/.test(a.key.trim())) throw new Error("Enter a valid provider key.");
        const key = a.key.trim(); await assertAuthority(account); await deps.setProviderKey(id, key); await assertAuthority(account);
        result = { configured: Boolean(key) }; break;
      }
      case "connectSocial": {
        const a = studioObject(args);
        if (a.platform !== "instagram" || !deps.publisher.connectSocial) throw new Error("Instagram connection is unavailable.");
        await assertAuthority(account); const connected = await deps.publisher.connectSocial({ platform: "instagram" }); await assertAuthority(account);
        result = { url: safeStudioUrl(connected.url) }; break;
      }
      case "addReference": result = await addReference(account, args); break;
      case "uploadReference": result = await uploadReference(account, args); break;
      case "generate": result = await generate(account, args, context); break;
      case "refreshJob": result = await refreshJob(account, args, context); break;
      case "saveDraft": result = await saveDraft(account, args, context); break;
      case "approveDraft": result = await approval(account, args, false); break;
      case "revokeDraft": result = await approval(account, args, true); break;
      case "publishDraft": result = await publishDraft(account, args, context); break;
      default: throw new Error("Unsupported Studio action.");
    }
    await assertAuthority(account, context); return result as StudioActionResults[Action];
  }
  const service: ContentStudio = {
    dispatch: (action, args) => dispatch(action, args), dispatchForAgent: (action, args, context) => dispatch(action, args, context),
    reset() { store.reset(); initialized.clear(); refreshing.clear(); refreshingPublications.clear(); },
    start() {
      if (timer || disposed) return;
      timer = setInterval(() => { void service.tick().catch(() => undefined); }, 15_000); timer.unref?.();
      void service.tick().catch(() => undefined);
    },
    async tick() {
      if (ticking || disposed || !deps.getAccountKey()) return;
      ticking = true;
      try {
        const account = await begin(), data = await store.read(account);
        // Due approved posts must not sit behind slow, read-only media status calls.
        for (const draft of data.drafts.filter(v => v.status === "scheduled" && v.scheduledAt !== null && v.scheduledAt <= now())
          .sort((a, b) => (a.scheduledAt ?? 0) - (b.scheduledAt ?? 0)).slice(0, 5)) {
          store.assertCurrent(account); await publishDraft(account, { draftId: draft.id, revision: draft.revision }).catch(() => undefined);
        }
        for (const draft of data.drafts.filter(v => v.publicationRequestId && ["publishing", "outcome_unknown"].includes(v.status))
          .sort((a, b) => a.updatedAt - b.updatedAt).slice(0, 5)) {
          store.assertCurrent(account); await refreshPublication(account, draft.id).catch(() => undefined);
        }
        for (const job of data.jobs.filter(v => v.providerRequestId && ["queued", "processing", "outcome_unknown"].includes(v.status))
          .sort((a, b) => a.updatedAt - b.updatedAt).slice(0, 5)) {
          store.assertCurrent(account); await refreshJob(account, { jobId: job.id }).catch(() => undefined);
        }
      } finally { ticking = false; }
    },
    dispose() { disposed = true; if (timer) clearInterval(timer); timer = undefined; store.reset(); initialized.clear(); refreshing.clear(); refreshingPublications.clear(); },
  };
  return service;
}
