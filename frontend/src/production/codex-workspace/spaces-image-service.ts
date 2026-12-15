import type { ContentStudioBridge, StudioAsset, StudioJob, StudioModel } from "../../../../source/shared/content-studio";
import type { SpacesNativeImage, SpacesNativeImageJob, SpacesNativeImageSnapshot, SpacesNativeImageRequest } from "../../../../source/shared/spaces-images";
import { createSpacesStudioImageService, type SpacesImageAttempt as StudioImageAttempt, type SpacesImageRequest } from "./spaces-studio-images";

export type { SpacesImageRequest } from "./spaces-studio-images";
export type SpacesImageAsset = StudioAsset | (SpacesNativeImage & { source: "local"; kind: "image" });
export type SpacesImageJob = StudioJob | (SpacesNativeImageJob & { source: "local" });
export type SpacesImageModel = Pick<StudioModel, "id" | "label" | "aspectRatios" | "resolutions" | "reference"> & { provider: string; source?: "local" };
export interface SpacesImageAttempt extends Omit<StudioImageAttempt, "input"> {
  source?: "local";
  input?: { modelId: string; prompt: string };
}
export interface SpacesImageSnapshot {
  loading: boolean;
  busy: boolean;
  error: string | null;
  assets: readonly SpacesImageAsset[];
  jobs: readonly SpacesImageJob[];
  models: readonly SpacesImageModel[];
  providers: readonly { id: string; configured: boolean }[];
  pending: readonly SpacesImageAttempt[];
}
type WithoutScope<T> = T extends unknown ? Omit<T, "accountScope"> : never;
export type SpacesImageNativeRequest = WithoutScope<SpacesNativeImageRequest>;
export interface SpacesImageServiceOptions {
  accountKey: string;
  bridge?: ContentStudioBridge;
  native?(request: SpacesImageNativeRequest): Promise<unknown>;
  assertCurrent(): void;
  storage?: Pick<Storage, "getItem" | "setItem">;
}
export interface SpacesImageRead { url: string; name: string; mimeType: string }
export interface SpacesImageService {
  getSnapshot(): SpacesImageSnapshot;
  subscribe(listener: () => void): () => void;
  load(): Promise<void>;
  generate(input: SpacesImageRequest): Promise<SpacesImageJob | null>;
  upload(file: File): Promise<SpacesImageAsset>;
  check(requestKeyOrJobId: string): Promise<SpacesImageJob | null>;
  read(asset: SpacesImageAsset): Promise<SpacesImageRead>;
  dispose(): void;
}
export const isLocalSpacesImage = (asset: SpacesImageAsset): asset is SpacesNativeImage & { source: "local"; kind: "image" } => "source" in asset && asset.source === "local";
const isLocalJob = (job: SpacesImageJob): job is SpacesNativeImageJob & { source: "local" } => "source" in job && job.source === "local";
const message = (error: unknown) => error instanceof Error ? error.message : "The image library is unavailable.";
const publicUrl = (value: string) => { try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined; } catch { return undefined; } };
const sizeForRatio: Record<string, "1024x1024" | "1536x1024" | "1024x1536" | "auto"> = { "1:1": "1024x1024", "3:2": "1536x1024", "2:3": "1024x1536", Auto: "auto" };
const nativeFingerprint = (input: { prompt: string; size: string; sourceImageId?: string | null; background: string }) => JSON.stringify([input.prompt, input.size, input.sourceImageId ?? null, input.background]);
const localAsset = (asset: SpacesNativeImage): SpacesImageAsset => ({ ...asset, source: "local", kind: "image" });
const localJob = (job: SpacesNativeImageJob): SpacesImageJob => ({ ...job, source: "local" });

/** Local OpenAI images and existing Studio assets share one account-owned gallery. */
export function createSpacesImageService(options: SpacesImageServiceOptions): SpacesImageService {
  const studio = options.bridge ? createSpacesStudioImageService({ ...options, bridge: options.bridge }) : null;
  const listeners = new Set<() => void>();
  const storage = () => options.storage ?? globalThis.localStorage;
  const storageKey = `praxa/spaces/native-image-attempts/${encodeURIComponent(options.accountKey)}`;
  let disposed = false, localBusy = false, localLoading = false;
  let native: SpacesNativeImageSnapshot | null = null;
  let localError: string | null = null;
  let pending: SpacesImageAttempt[] = [];
  let loading: Promise<void> | null = null;
  let localLoad: Promise<void> | null = null;
  let nativeRevision = 0;
  let poll: ReturnType<typeof setTimeout> | undefined;
  const reads = new Map<string, Promise<SpacesImageRead>>();
  const current = () => { if (disposed) throw new Error("This image library is no longer active."); options.assertCurrent(); };
  let snapshot: SpacesImageSnapshot = { loading: false, busy: false, error: null, assets: [], jobs: [], models: [], providers: [], pending: [] };
  const emit = () => {
    current();
    const old = studio?.getSnapshot();
    const nativeModel: SpacesImageModel[] = native ? [{ id: native.model.id, label: native.model.label, provider: "openai", source: "local", reference: "optional", aspectRatios: Object.keys(sizeForRatio).filter(ratio => native!.model.sizes.includes(sizeForRatio[ratio]!)), resolutions: [] }] : [];
    snapshot = {
      loading: localLoading || Boolean(old?.loading), busy: localBusy || Boolean(old?.busy), error: localError || old?.error || null,
      assets: [...(native?.images.map(localAsset) ?? []), ...(old?.assets ?? [])].sort((a, b) => b.createdAt - a.createdAt),
      jobs: [...(native?.jobs.map(localJob) ?? []), ...(old?.jobs ?? [])].sort((a, b) => b.createdAt - a.createdAt),
      models: [...nativeModel, ...(old?.models ?? [])],
      providers: [...(native ? [{ id: "openai", configured: native.configured }] : []), ...(old?.providers ?? [])],
      pending: [...pending, ...(old?.pending ?? [])],
    };
    for (const listener of listeners) listener();
  };
  const persist = (next: SpacesImageAttempt[], required = false) => {
    current();
    try { storage().setItem(storageKey, JSON.stringify(next)); } catch (error) { if (required) throw error; }
    pending = next; emit();
  };
  try {
    const saved: unknown = JSON.parse(storage().getItem(storageKey) ?? "[]");
    if (Array.isArray(saved)) pending = saved.filter((item): item is SpacesImageAttempt => item && item.source === "local" && item.kind === "generate" && typeof item.requestKey === "string" && typeof item.fingerprint === "string" && Number.isFinite(item.createdAt) && typeof item.input?.prompt === "string" && typeof item.input?.modelId === "string").slice(0, 128).map(item => ({ ...item, state: "outcome_unknown" }));
  } catch { /* Native receipts remain authoritative when renderer storage is unavailable. */ }
  const unsubscribe = studio?.subscribe(emit);
  emit();
  const schedule = () => {
    if (poll) clearTimeout(poll); poll = undefined;
    if (disposed || !options.native || !native?.jobs.some(job => job.status === "submitting") && !pending.some(item => item.state === "submitting")) return;
    poll = setTimeout(() => { poll = undefined; void loadNative().catch(() => {}); }, 4_000);
  };
  const apply = (value: SpacesNativeImageSnapshot) => {
    current(); native = value;
    const next = pending.filter(item => !value.jobs.some(job => job.requestKey === item.requestKey));
    if (next.length !== pending.length) persist(next);
    localError = null; emit(); schedule();
  };
  async function loadNative(): Promise<void> {
    current();
    if (!options.native) return;
    if (localLoad) return localLoad;
    const startedRevision = nativeRevision;
    localLoading = true; emit();
    localLoad = (async () => {
      try { const value = await options.native!({ action: "snapshot" }); current(); if (startedRevision === nativeRevision) apply(value as SpacesNativeImageSnapshot); }
      catch (error) { current(); localError = message(error); emit(); throw error; }
      finally { localLoad = null; if (!disposed) { try { current(); localLoading = false; emit(); } catch { /* Account changed. */ } } }
    })();
    return localLoad;
  }
  async function load(): Promise<void> {
    current();
    if (loading) return loading;
    loading = (async () => {
      const results = await Promise.allSettled([...(studio ? [studio.load()] : []), ...(options.native ? [loadNative()] : [])]);
      current();
      if (results.length && results.every(result => result.status === "rejected")) throw (results[0] as PromiseRejectedResult).reason;
    })().finally(() => { loading = null; });
    return loading;
  }
  const run = async <T,>(action: () => Promise<T>): Promise<T> => {
    current(); if (snapshot.busy) throw new Error("Wait for the current image request to finish.");
    localBusy = true; localError = null; emit();
    try { return await action(); }
    catch (error) { current(); localError = message(error); emit(); throw error; }
    finally { if (!disposed) { try { current(); localBusy = false; emit(); schedule(); } catch { /* Account changed. */ } } }
  };
  const record = (job: SpacesNativeImageJob) => {
    current(); nativeRevision += 1;
    if (native) native = { ...native, jobs: [job, ...native.jobs.filter(item => item.id !== job.id)] };
    persist(pending.filter(item => item.requestKey !== job.requestKey));
  };
  const refreshNative = async () => { if (localLoad) await localLoad.catch(() => {}); await loadNative(); };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { current(); listeners.add(listener); return () => { listeners.delete(listener); }; },
    load,
    generate: async request => {
      current(); if (!snapshot.models.length) await load(); current();
      if (snapshot.busy) throw new Error("Wait for the current image request to finish.");
      const model = snapshot.models.find(item => item.id === request.modelId);
      if (!model) throw new Error("Choose an available image model.");
      if (model.source !== "local") {
        if (!studio) throw new Error("Studio is unavailable.");
        if (request.referenceAssetId && snapshot.assets.some(asset => asset.id === request.referenceAssetId && isLocalSpacesImage(asset))) throw new Error("Choose the OpenAI model to edit this local image.");
        return studio.generate(request);
      }
      return run(async () => {
        if (!options.native || !native?.configured) throw new Error("Add your OpenAI API key in Settings → Router to create images.");
        const prompt = request.prompt.trim();
        if (!prompt || prompt.length > 8_000) throw new Error("Describe your image in 8,000 characters or fewer.");
        const size = sizeForRatio[request.aspectRatio ?? "1:1"];
        if (!size || !native.model.sizes.includes(size)) throw new Error("Choose a supported aspect ratio.");
        const reference = request.referenceAssetId ? snapshot.assets.find(asset => asset.id === request.referenceAssetId) : undefined;
        if (request.referenceAssetId && (!reference || !isLocalSpacesImage(reference))) throw new Error("Upload the reference image to Spaces before editing it with OpenAI.");
        const input = { action: "generate" as const, requestKey: crypto.randomUUID(), prompt, size, background: "auto" as const, ...(reference ? { sourceImageId: reference.id } : {}) };
        const fingerprint = nativeFingerprint(input);
        const duplicate = native.jobs.find(job => !["completed", "failed"].includes(job.status) && nativeFingerprint(job) === fingerprint);
        if (duplicate) return localJob(duplicate);
        if (pending.some(item => item.fingerprint === fingerprint)) throw new Error("This image request is unconfirmed. Check its original status before submitting it again.");
        if (pending.length >= 128) throw new Error("Resolve unconfirmed image requests before creating more images.");
        persist([...pending, { source: "local", kind: "generate", requestKey: input.requestKey, fingerprint, createdAt: Date.now(), state: "submitting", error: null, input: { prompt, modelId: model.id } }], true);
        schedule();
        try {
          const job = await options.native(input) as SpacesNativeImageJob; current(); record(job);
          await refreshNative().catch(() => {}); current(); return localJob(job);
        } catch (error) {
          current();
          persist(pending.map(item => item.requestKey === input.requestKey ? { ...item, state: "outcome_unknown", error: message(error) } : item));
          await refreshNative().catch(() => {}); current();
          const found = native?.jobs.find(job => job.requestKey === input.requestKey);
          if (found) return localJob(found);
          throw new Error(`Image submission is unconfirmed. ${message(error)} Check its status before generating again.`);
        }
      });
    },
    upload: file => options.native ? run(async () => {
      const mimeType = file.type;
      if (mimeType !== "image/png" && mimeType !== "image/jpeg" && mimeType !== "image/webp" || !file.size || file.size > 10 * 1024 * 1024) throw new Error("Choose a PNG, JPEG, or WebP image up to 10 MB.");
      const bytes = new Uint8Array(await file.arrayBuffer()); current();
      let binary = ""; for (let offset = 0; offset < bytes.length; offset += 8_192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8_192));
      // Native uploads are content-addressed and require no provider credentials.
      const asset = await options.native!({ action: "upload", name: file.name.slice(0, 160), mimeType, base64: btoa(binary) }) as SpacesNativeImage; current();
      nativeRevision += 1; await refreshNative(); current(); return localAsset(asset);
    }) : studio ? studio.upload(file) : Promise.reject(new Error("The image library is unavailable.")),
    check: async identity => {
      current();
      const known = snapshot.jobs.find(job => job.id === identity || job.requestKey === identity);
      const localAttempt = pending.find(item => item.requestKey === identity);
      if (options.native && (known && isLocalJob(known) || localAttempt || !known)) return run(async () => {
        const job = await options.native!({ action: "check", ...(known ? { jobId: known.id } : { requestKey: identity }) }) as SpacesNativeImageJob | null; current();
        if (job) record(job);
        await refreshNative(); current();
        if (!job && localAttempt) throw new Error("This request is still unconfirmed. Its saved status was checked; the request has not been sent again.");
        return job ? localJob(job) : null;
      });
      return studio?.check(identity) ?? null;
    },
    read: async asset => {
      current();
      if (!isLocalSpacesImage(asset)) {
        const url = publicUrl(asset.url);
        if (!url) throw new Error("This image has no available original.");
        return { url, name: asset.name, mimeType: "image/*" };
      }
      if (!options.native) throw new Error("The local image library is unavailable.");
      if (!snapshot.assets.some(item => isLocalSpacesImage(item) && item.id === asset.id)) throw new Error("This image is unavailable in the current account.");
      let result = reads.get(asset.id);
      if (!result) {
        result = options.native({ action: "read", imageId: asset.id }).then(value => {
          current(); const record = value as { image: SpacesNativeImage; dataUrl: string };
          if (record.image.id !== asset.id || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(record.dataUrl)) throw new Error("The image preview is invalid.");
          return { url: record.dataUrl, name: record.image.name, mimeType: record.image.mimeType };
        }).catch(error => { reads.delete(asset.id); throw error; });
        reads.set(asset.id, result);
        while (reads.size > 4) reads.delete(reads.keys().next().value!);
      }
      const value = await result; current(); return value;
    },
    dispose() { disposed = true; if (poll) clearTimeout(poll); unsubscribe?.(); studio?.dispose(); listeners.clear(); reads.clear(); native = null; pending = []; },
  };
}

export async function downloadSpacesImage(service: SpacesImageService, asset: SpacesImageAsset): Promise<void> {
  const image = await service.read(asset);
  const link = document.createElement("a"); link.href = image.url; link.download = image.name;
  if (!isLocalSpacesImage(asset)) { link.target = "_blank"; link.rel = "noopener noreferrer"; }
  document.body.append(link); link.click(); link.remove();
}
