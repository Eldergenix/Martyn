import type {
  ContentStudioBridge, StudioAsset, StudioGenerateInput, StudioJob, StudioModel,
  StudioProject, StudioSnapshot,
} from "../../../../source/shared/content-studio";

export interface SpacesImageRequest {
  prompt: string;
  modelId: string;
  aspectRatio?: string;
  resolution?: string;
  referenceAssetId?: string;
}
export interface SpacesImageAttempt {
  requestKey: string;
  kind: "generate" | "upload";
  fingerprint: string;
  createdAt: number;
  state: "submitting" | "outcome_unknown";
  error: string | null;
  input?: StudioGenerateInput;
  name?: string;
}
export interface SpacesImageSnapshot {
  loading: boolean;
  busy: boolean;
  error: string | null;
  assets: readonly StudioAsset[];
  jobs: readonly StudioJob[];
  models: readonly StudioModel[];
  providers: StudioSnapshot["providers"];
  pending: readonly SpacesImageAttempt[];
}
export interface SpacesImageService {
  getSnapshot(): SpacesImageSnapshot;
  subscribe(listener: () => void): () => void;
  load(): Promise<void>;
  generate(input: SpacesImageRequest): Promise<StudioJob | null>;
  upload(file: File): Promise<StudioAsset>;
  check(requestKeyOrJobId: string): Promise<StudioJob | null>;
  dispose(): void;
}
export interface SpacesImageServiceOptions {
  accountKey: string;
  bridge: ContentStudioBridge;
  assertCurrent(): void;
  storage?: Pick<Storage, "getItem" | "setItem">;
}

const PROJECT_OBJECTIVE = "Images created and uploaded in Spaces";
const unsettled = (job: StudioJob) => !["completed", "failed"].includes(job.status);
const message = (error: unknown) => error instanceof Error ? error.message : "The image library is unavailable.";
const generationFingerprint = (input: Pick<StudioGenerateInput, "projectId" | "modelId" | "prompt" | "referenceAssetIds" | "aspectRatio" | "settings">) => JSON.stringify([
  input.projectId, input.modelId, input.prompt, input.referenceAssetIds ?? [], input.aspectRatio ?? "", input.settings?.resolution ?? "",
]);

/** Spaces uses Studio's account-scoped store and provider receipts, including existing assets. */
export function createSpacesStudioImageService(options: SpacesImageServiceOptions): SpacesImageService {
  const storageKey = `praxa/spaces/image-attempts/${encodeURIComponent(options.accountKey)}`;
  const listeners = new Set<() => void>();
  let disposed = false;
  let loaded = false;
  let store: StudioSnapshot | null = null;
  let loading: Promise<void> | null = null;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let snapshot: SpacesImageSnapshot = { loading: false, busy: false, error: null, assets: [], jobs: [], models: [], providers: [], pending: [] };
  const current = () => { if (disposed) throw new Error("This image library is no longer active."); options.assertCurrent(); };
  const storage = () => options.storage ?? globalThis.localStorage;
  const emit = (patch: Partial<SpacesImageSnapshot>) => {
    current();
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  };
  const persist = (pending: readonly SpacesImageAttempt[], required = true) => {
    current();
    // Keep the request identity across renderer reloads before crossing the provider boundary.
    try { storage().setItem(storageKey, JSON.stringify(pending)); }
    catch (error) { if (required) throw error; }
    emit({ pending });
  };
  try {
    current();
    const saved: unknown = JSON.parse(storage().getItem(storageKey) ?? "[]");
    if (Array.isArray(saved)) snapshot = { ...snapshot, pending: saved.filter((item): item is SpacesImageAttempt =>
      item && typeof item.requestKey === "string" && typeof item.fingerprint === "string" && Number.isFinite(item.createdAt)
      && (item.kind === "upload" || item.kind === "generate" && item.input?.requestKey === item.requestKey)
    ).map(item => ({ ...item, state: "outcome_unknown" as const })) };
  } catch { /* Reading the library remains possible when local storage is unavailable. */ }

  const schedule = () => {
    if (poll) clearTimeout(poll);
    poll = undefined;
    if (disposed || !snapshot.jobs.some(job => ["submitting", "queued", "processing"].includes(job.status))) return;
    // Native Studio polls provider receipts. Only refresh while a known image job is active.
    poll = setTimeout(() => { poll = undefined; void load().catch(() => {}); }, 6_000);
  };
  const apply = (value: StudioSnapshot) => {
    current(); store = value; loaded = true;
    const assets = value.assets.filter(asset => asset.kind === "image").sort((a, b) => b.createdAt - a.createdAt);
    const imageModels = value.models.filter(model => model.kind === "image" && model.family === "image");
    const imageJobIds = new Set(assets.map(asset => asset.jobId).filter(Boolean));
    const jobs = value.jobs.filter(job => imageModels.some(model => model.id === job.modelId) || imageJobIds.has(job.id)
      || snapshot.pending.some(attempt => attempt.kind === "generate" && attempt.requestKey === job.requestKey && attempt.input?.projectId === job.projectId))
      .sort((a, b) => b.createdAt - a.createdAt);
    const pending = snapshot.pending.filter(attempt => attempt.kind !== "generate" || !value.jobs.some(job =>
      job.requestKey === attempt.requestKey && job.projectId === attempt.input?.projectId));
    if (pending.length !== snapshot.pending.length) persist(pending, false);
    emit({ assets, jobs, models: imageModels, providers: value.providers, error: null });
    schedule();
  };
  async function load(): Promise<void> {
    current();
    if (loading) return loading;
    const startedRevision = revision;
    emit({ loading: true });
    loading = (async () => {
      try {
        const value = await options.bridge.dispatch("snapshot", undefined);
        current();
        if (startedRevision === revision) apply(value);
      } catch (error) {
        current(); emit({ error: message(error) }); throw error;
      } finally {
        loading = null;
        if (!disposed) { try { emit({ loading: false }); } catch { /* Account changed. */ } }
      }
    })();
    return loading;
  }
  const recordJob = (job: StudioJob) => {
    current(); revision += 1;
    if (store) store = { ...store, jobs: [job, ...store.jobs.filter(item => item.id !== job.id)] };
    persist(snapshot.pending.filter(attempt => attempt.requestKey !== job.requestKey || attempt.input?.projectId !== job.projectId), false);
    emit({ jobs: [job, ...snapshot.jobs.filter(item => item.id !== job.id)] });
    schedule();
  };
  const reload = async () => {
    if (loading) await loading.catch(() => {});
    await load();
  };
  const ensureProject = async (): Promise<StudioProject> => {
    if (!loaded) await load();
    current();
    const existing = store?.projects.find(project => project.objective === PROJECT_OBJECTIVE && project.agentId === null);
    if (existing) return existing;
    const project = await options.bridge.dispatch("saveProject", {
      name: "Spaces images", brandBrief: "", referenceAssetIds: [], agentId: null,
      automationEnabled: false, dailyGenerationLimit: 1, objective: PROJECT_OBJECTIVE, status: "active",
    });
    current(); revision += 1;
    if (store) store = { ...store, projects: [project, ...store.projects] };
    return project;
  };
  const run = async <T,>(action: () => Promise<T>): Promise<T> => {
    current();
    if (snapshot.busy) throw new Error("Wait for the current image request to finish.");
    emit({ busy: true, error: null });
    try { return await action(); }
    catch (error) { current(); emit({ error: message(error) }); throw error; }
    finally { if (!disposed) { try { emit({ busy: false }); } catch { /* Account changed. */ } } }
  };
  const check = (requestKeyOrJobId: string) => run(async () => {
    await reload(); current();
    let job = snapshot.jobs.find(item => item.id === requestKeyOrJobId || item.requestKey === requestKeyOrJobId);
    if (!job) {
      if (snapshot.pending.some(attempt => attempt.requestKey === requestKeyOrJobId)) {
        throw new Error("This request is still unconfirmed. The library was refreshed; the request has not been sent again.");
      }
      return null;
    }
    if (unsettled(job) && job.providerRequestId) {
      job = await options.bridge.dispatch("refreshJob", { jobId: job.id }); current(); recordJob(job);
      await reload(); current();
    }
    return job;
  });

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { current(); listeners.add(listener); return () => { listeners.delete(listener); }; },
    load,
    check,
    generate: request => run(async () => {
      if (!loaded) await load(); current();
      const model = snapshot.models.find(item => item.id === request.modelId);
      if (!model) throw new Error("Choose an available image model.");
      if (!snapshot.providers.some(provider => provider.id === model.provider && provider.configured)) throw new Error("Connect this image provider in Studio to generate images.");
      const prompt = request.prompt.trim();
      if (!prompt || prompt.length > 8_000) throw new Error("Describe your image in 8,000 characters or fewer.");
      const reference = request.referenceAssetId ? snapshot.assets.find(asset => asset.id === request.referenceAssetId) : undefined;
      if (request.referenceAssetId && !reference) throw new Error("This reference image is no longer in your library.");
      if (reference && model.reference === "none" || !reference && model.reference === "required") throw new Error("Choose a model that supports your image reference.");
      const aspectRatio = request.aspectRatio ?? model.aspectRatios[0] ?? "";
      const resolution = request.resolution ?? model.resolutions[0];
      if (model.aspectRatios.length && !model.aspectRatios.includes(aspectRatio) || !model.aspectRatios.length && aspectRatio) throw new Error("Choose a supported aspect ratio.");
      if (resolution && !model.resolutions.includes(resolution)) throw new Error("Choose a supported resolution.");
      const projectId = reference?.projectId ?? (await ensureProject()).id; current();
      const input: StudioGenerateInput = { projectId, requestKey: crypto.randomUUID(), modelId: model.id, prompt,
        referenceAssetIds: reference ? [reference.id] : [], aspectRatio, ...(resolution ? { settings: { resolution } } : {}) };
      const fingerprint = generationFingerprint(input);
      const pending = snapshot.pending.find(attempt => attempt.kind === "generate" && attempt.fingerprint === fingerprint);
      if (pending) throw new Error("This image request is still unconfirmed. Check its status before submitting it again.");
      const active = snapshot.jobs.find(job => unsettled(job) && generationFingerprint(job) === fingerprint);
      if (active) return active;
      if (snapshot.pending.length >= 128) throw new Error("Resolve unconfirmed image requests before creating more images.");
      const attempt: SpacesImageAttempt = { requestKey: input.requestKey, kind: "generate", input, fingerprint, createdAt: Date.now(), state: "submitting", error: null };
      persist([...snapshot.pending, attempt]);
      let job: StudioJob;
      try {
        job = await options.bridge.dispatch("generate", input); current(); recordJob(job);
      } catch (error) {
        current();
        persist(snapshot.pending.map(item => item.requestKey === input.requestKey ? { ...item, state: "outcome_unknown", error: message(error) } : item), false);
        // A lost IPC response may follow a successful native claim. Reconcile; never resend.
        await reload().catch(() => {}); current();
        const found = snapshot.jobs.find(item => item.requestKey === input.requestKey && item.projectId === projectId);
        if (found) return found;
        throw new Error("Image submission is unconfirmed. Check its status before starting another request.");
      }
      await reload().catch(() => {}); current();
      return job;
    }),
    upload: file => run(async () => {
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || !file.size || file.size > 10 * 1024 * 1024) throw new Error("Choose a PNG, JPEG, or WebP image up to 10 MB.");
      if (!loaded) await load(); current();
      const provider = snapshot.providers.find(item => item.configured);
      if (!provider) throw new Error("Connect an image provider in Studio to upload images.");
      const project = await ensureProject();
      const bytes = new Uint8Array(await file.arrayBuffer()); current();
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)); current();
      const fingerprint = `${project.id}:${Array.from(digest, value => value.toString(16).padStart(2, "0")).join("")}`;
      if (snapshot.pending.some(attempt => attempt.kind === "upload" && attempt.fingerprint === fingerprint)) throw new Error("An upload of this image is unconfirmed. Refresh the library before uploading it again.");
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8_192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8_192));
      const attempt: SpacesImageAttempt = { requestKey: crypto.randomUUID(), kind: "upload", fingerprint, name: file.name, createdAt: Date.now(), state: "submitting", error: null };
      persist([...snapshot.pending, attempt]);
      let asset: StudioAsset;
      try {
        asset = await options.bridge.dispatch("uploadReference", { projectId: project.id, name: file.name.slice(0, 160), mimeType: file.type, base64: btoa(binary), provider: provider.id });
        current(); revision += 1;
        persist(snapshot.pending.filter(item => item.requestKey !== attempt.requestKey), false);
        emit({ assets: [asset, ...snapshot.assets.filter(item => item.id !== asset.id)] });
      } catch (error) {
        current();
        persist(snapshot.pending.map(item => item.requestKey === attempt.requestKey ? { ...item, state: "outcome_unknown", error: message(error) } : item), false);
        await reload().catch(() => {}); current();
        throw new Error("The upload is unconfirmed. Refresh the library to inspect existing images before uploading again.");
      }
      await reload().catch(() => {}); current();
      return asset;
    }),
    dispose() { disposed = true; if (poll) clearTimeout(poll); listeners.clear(); store = null; },
  };
}
