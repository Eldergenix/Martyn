import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";

import { readJpegDimensions, readPngDimensions, readWebpDimensions } from "../../shared/media/image-dimensions.js";
import {
  SPACES_IMAGE_LIMITS, SPACES_IMAGE_MODEL,
  type SpacesNativeImage, type SpacesImageAction, type SpacesImageActionResults, type SpacesNativeImageBackground,
  type SpacesNativeImageJob, type SpacesNativeImageMimeType, type SpacesNativeImageRequest, type SpacesNativeImageSize,
} from "../../shared/spaces-images.js";

export interface SpacesImageAccount { readonly key: string; readonly generation: number }
export interface SpacesImageServiceOptions {
  readonly dataDir: string;
  readonly getAccount: () => SpacesImageAccount | null;
  /** Read native credential storage. The returned key never crosses the renderer boundary. */
  readonly getApiKey: () => Promise<string | null>;
  readonly fetch?: typeof fetch;
}

interface StoredImage extends SpacesNativeImage { readonly digest: string }
interface StoredJob extends SpacesNativeImageJob { readonly fingerprint: string }
interface ImageData { version: 1; images: StoredImage[]; jobs: StoredJob[] }
interface Account extends SpacesImageAccount { readonly directory: string }
interface Input { prompt: string; size: SpacesNativeImageSize; background: SpacesNativeImageBackground; sourceImageId: string | null }

const JOURNAL_BYTES = 12 * 1024 * 1024;
const RESPONSE_BYTES = Math.ceil(SPACES_IMAGE_LIMITS.imageBytes / 3) * 4 + 64 * 1024;
const ACCOUNT_CHANGED = "Your account changed. Reopen Spaces to continue.";
const UNCERTAIN = "The original image request has an unconfirmed outcome. It will not be sent again automatically.";
const MIME_EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
function providerFailure(status: number): string {
  const detail = status === 401 ? "OpenAI rejected the local API key"
    : status === 403 ? "OpenAI denied this key access to image generation"
      : status === 404 ? "OpenAI could not find the configured image model or endpoint"
        : status === 429 ? "OpenAI refused the request due to rate or usage limits"
          : status >= 400 && status < 500 ? "OpenAI rejected the image request" : "OpenAI did not confirm the image request";
  return `${detail} (HTTP ${status}). No image was delivered. This request will not be resent automatically.`;
}
const digest = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");
const hash = (value: unknown): string => digest(JSON.stringify(value));
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw new Error("Choose an available Spaces image or request.");
  return value;
}
function requestKey(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value)) throw new Error("Image generation requires a valid request key.");
  return value;
}
function text(value: unknown, maximum: number): string {
  if (typeof value !== "string" || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) || !value.trim()) throw new Error("Enter valid, bounded image text.");
  return value.trim();
}
function number(value: unknown, maximum = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > maximum) throw new Error("Spaces image metadata is invalid.");
  return value;
}
function member<Value extends string>(value: unknown, values: readonly Value[]): Value {
  if (typeof value !== "string" || !values.includes(value as Value)) throw new Error("Choose a supported image setting.");
  return value as Value;
}
function imageMime(value: unknown): SpacesNativeImageMimeType { return member(value, ["image/png", "image/jpeg", "image/webp"]); }
function inputFrom(value: Record<string, unknown>): Input {
  return { prompt: text(value.prompt, SPACES_IMAGE_LIMITS.promptCharacters),
    size: member(value.size ?? "1024x1024", SPACES_IMAGE_MODEL.sizes),
    background: member(value.background ?? "auto", SPACES_IMAGE_MODEL.backgrounds),
    sourceImageId: value.sourceImageId == null ? null : identifier(value.sourceImageId) };
}
function publicImage({ digest: _digest, ...image }: StoredImage): SpacesNativeImage { return image; }
function publicJob({ fingerprint: _fingerprint, ...job }: StoredJob): SpacesNativeImageJob { return job; }
function array(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) throw new Error("The Spaces image inventory exceeds its storage limit.");
  return value;
}

function parseData(value: unknown, account: Account): ImageData {
  const raw = object(value);
  if (raw?.version !== 1) throw new Error("The Spaces image journal has an unsupported format.");
  const images: StoredImage[] = array(raw.images, SPACES_IMAGE_LIMITS.images).map(value => {
    const raw = object(value);
    if (!raw) throw new Error("The Spaces image inventory is invalid.");
    const image: StoredImage = { id: identifier(raw.id), name: text(raw.name, 200), mimeType: imageMime(raw.mimeType),
      bytes: number(raw.bytes, SPACES_IMAGE_LIMITS.imageBytes), width: number(raw.width, SPACES_IMAGE_LIMITS.dimension),
      height: number(raw.height, SPACES_IMAGE_LIMITS.dimension), origin: member(raw.origin, ["generated", "upload"]),
      jobId: raw.jobId === null ? null : identifier(raw.jobId), createdAt: number(raw.createdAt), digest: identifier(raw.digest) };
    if (!image.bytes || !image.width || !image.height || image.origin === "upload" && (image.jobId !== null || image.bytes > SPACES_IMAGE_LIMITS.uploadBytes)
      || image.origin === "generated" && (image.jobId === null || image.mimeType !== "image/png")) throw new Error("The Spaces image inventory is invalid.");
    if (image.origin === "upload" && image.id !== hash([account.key, "upload", image.mimeType, image.digest])) throw new Error("The Spaces upload ownership is invalid.");
    return image;
  });
  const jobs: StoredJob[] = array(raw.jobs, SPACES_IMAGE_LIMITS.jobs).map(value => {
    const raw = object(value);
    if (!raw || raw.modelId !== SPACES_IMAGE_MODEL.id) throw new Error("The Spaces image request journal is invalid.");
    const input = inputFrom(raw);
    const job: StoredJob = { id: identifier(raw.id), requestKey: requestKey(raw.requestKey), modelId: SPACES_IMAGE_MODEL.id,
      ...input, status: member(raw.status, ["submitting", "completed", "failed", "outcome_unknown"]),
      imageId: raw.imageId === null ? null : identifier(raw.imageId), error: raw.error === null ? null : text(raw.error, 500),
      createdAt: number(raw.createdAt), updatedAt: number(raw.updatedAt), fingerprint: identifier(raw.fingerprint) };
    if (job.id !== hash([account.key, job.requestKey]) || job.fingerprint !== hash(input)
      || (job.status === "completed") !== (job.imageId !== null)) throw new Error("The Spaces image request ownership is invalid.");
    return job;
  });
  const byImage = new Map(images.map(image => [image.id, image])), byJob = new Map(jobs.map(job => [job.id, job]));
  if (byImage.size !== images.length || byJob.size !== jobs.length || new Set(jobs.map(job => job.requestKey)).size !== jobs.length
    || images.some(image => image.jobId !== null && (byJob.get(image.jobId)?.imageId !== image.id || image.id !== hash([account.key, "generated", image.jobId])))
    || jobs.some(job => job.sourceImageId !== null && !byImage.has(job.sourceImageId)
      || job.imageId !== null && byImage.get(job.imageId)?.jobId !== job.id)) throw new Error("The Spaces image journal contains invalid references.");
  return { version: 1, images, jobs };
}

function decodeBase64(value: unknown, maximum: number): Buffer {
  if (typeof value !== "string" || !value.length || value.length > Math.ceil(maximum / 3) * 4 || value.length % 4 !== 0
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error("The image data is invalid or exceeds the size limit.");
  const bytes = Buffer.from(value, "base64");
  if (!bytes.length || bytes.length > maximum || bytes.toString("base64") !== value) throw new Error("The image data is invalid or exceeds the size limit.");
  return bytes;
}

function dimensions(bytes: Buffer, mimeType: SpacesNativeImageMimeType): { width: number; height: number } {
  const value = mimeType === "image/png" ? readPngDimensions(bytes) : mimeType === "image/jpeg" ? readJpegDimensions(bytes) : readWebpDimensions(bytes);
  if (!value || !Number.isSafeInteger(value.width) || !Number.isSafeInteger(value.height)
    || value.width > SPACES_IMAGE_LIMITS.dimension || value.height > SPACES_IMAGE_LIMITS.dimension) throw new Error("Use a valid PNG, JPEG, or WebP image no larger than 4096 pixels on either side.");
  if (mimeType === "image/png") {
    // Check chunk boundaries as well as IHDR so a truncated PNG cannot become a completed image.
    if (bytes.length < 45 || bytes.readUInt32BE(8) !== 13 || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28]! > 1) throw new Error("The PNG image is invalid.");
    let at = 8, data = false, ended = false;
    while (at + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(at), kind = bytes.toString("ascii", at + 4, at + 8), end = at + 12 + length;
      if (end > bytes.length || !/^[A-Za-z]{4}$/.test(kind)) throw new Error("The PNG image is incomplete.");
      if (kind === "IDAT" && length > 0) data = true;
      if (kind === "IEND") { ended = length === 0 && end === bytes.length; break; }
      at = end;
    }
    if (!data || !ended) throw new Error("The PNG image is incomplete.");
  } else if (mimeType === "image/jpeg") {
    if (bytes.length < 4 || bytes[bytes.length - 2] !== 255 || bytes[bytes.length - 1] !== 217) throw new Error("The JPEG image is incomplete.");
  } else if (bytes.length < 30 || bytes.readUInt32LE(4) + 8 !== bytes.length) throw new Error("The WebP image is incomplete.");
  return value;
}

/** Single native owner, account-fenced filesystem journal, and one provider submission per request key. */
export function createSpacesImageService(options: SpacesImageServiceOptions) {
  let pending: Promise<unknown> = Promise.resolve(), disposed = false;
  const active = new Map<string, { generation: number; controller: AbortController }>();

  function assertCurrent(account: Account): void {
    const current = options.getAccount();
    if (disposed || current?.key !== account.key || current.generation !== account.generation) throw new Error(ACCOUNT_CHANGED);
  }
  function capture(scope: unknown): Account {
    const current = options.getAccount();
    if (disposed || !current || typeof current.key !== "string" || !current.key.trim() || current.key.length > 4096
      || !Number.isSafeInteger(current.generation)) throw new Error("Sign in to use Spaces images.");
    if (scope !== current.key) throw new Error(ACCOUNT_CHANGED);
    return { ...current, directory: join(options.dataDir, "spaces-images", digest(current.key)) };
  }
  async function credential(account: Account): Promise<string | null> {
    assertCurrent(account);
    let key: string | null;
    try { key = await options.getApiKey(); }
    catch { assertCurrent(account); throw new Error("The local image provider credential could not be read."); }
    assertCurrent(account);
    if (key === null || key === "") return null;
    if (typeof key !== "string" || key.length > 16_384 || /[\r\n\u0000]/.test(key)) throw new Error("The local image provider credential is invalid.");
    return key.trim() || null;
  }
  async function readBounded(account: Account, filename: string, maximum: number): Promise<Buffer> {
    assertCurrent(account);
    const file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      assertCurrent(account);
      const stat = await file.stat(); assertCurrent(account);
      if (!stat.isFile() || stat.size > maximum) throw new Error("The Spaces image file is invalid or exceeds its storage limit.");
      const buffer = Buffer.alloc(stat.size + 1);
      let offset = 0;
      while (offset < buffer.length) {
        assertCurrent(account);
        const result = await file.read(buffer, offset, buffer.length - offset, null); assertCurrent(account);
        if (!result.bytesRead) break;
        offset += result.bytesRead;
      }
      if (offset !== stat.size) throw new Error("The Spaces image file changed while reading.");
      return buffer.subarray(0, offset);
    } finally { await file.close(); }
  }
  async function load(account: Account): Promise<ImageData> {
    try {
      const bytes = await readBounded(account, join(account.directory, "journal.json"), JOURNAL_BYTES); assertCurrent(account);
      return parseData(JSON.parse(bytes.toString("utf8")), account);
    } catch (error) {
      assertCurrent(account);
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, images: [], jobs: [] };
      throw new Error("The Spaces image journal could not be read safely. Existing requests will not be resent.");
    }
  }
  async function writeAtomic(account: Account, filename: string, contents: string | Buffer): Promise<void> {
    assertCurrent(account);
    await mkdir(account.directory, { recursive: true, mode: 0o700 }); assertCurrent(account);
    const temporary = join(account.directory, `.${randomUUID()}.tmp`);
    let file;
    try {
      assertCurrent(account);
      file = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); assertCurrent(account);
      await file.writeFile(contents); assertCurrent(account);
      await file.sync(); assertCurrent(account);
      await file.close(); file = undefined; assertCurrent(account);
      await rename(temporary, filename); assertCurrent(account);
      // Admission must reach the directory before a provider request can spend.
      const directory = await open(account.directory, constants.O_RDONLY);
      try { assertCurrent(account); await directory.sync(); assertCurrent(account); }
      finally { await directory.close(); }
    } finally {
      // Only this call's temporary file is cleaned up if its account departs.
      await file?.close().catch(() => undefined);
      await unlink(temporary).catch(() => undefined);
    }
  }
  async function save(account: Account, data: ImageData): Promise<void> {
    assertCurrent(account);
    const contents = JSON.stringify(parseData(data, account));
    if (Buffer.byteLength(contents) > JOURNAL_BYTES) throw new Error("The Spaces image journal storage limit has been reached.");
    await writeAtomic(account, join(account.directory, "journal.json"), contents); assertCurrent(account);
  }
  function queue<Result>(account: Account, operation: (data: ImageData) => Promise<Result> | Result, write = false): Promise<Result> {
    const task = pending.then(async () => {
      assertCurrent(account);
      const data = await load(account); assertCurrent(account);
      let recovered = false;
      data.jobs = data.jobs.map(job => {
        if (job.status !== "submitting" || active.get(job.id)?.generation === account.generation) return job;
        recovered = true;
        return { ...job, status: "outcome_unknown", error: UNCERTAIN, updatedAt: Date.now() };
      });
      if (recovered) { await save(account, data); assertCurrent(account); }
      const result = await operation(data); assertCurrent(account);
      if (write) { await save(account, data); assertCurrent(account); }
      return structuredClone(result);
    }).catch(error => {
      assertCurrent(account);
      // OS errors can include local paths. Return only the failure relevant to this action.
      const code = (error as NodeJS.ErrnoException)?.code;
      if (typeof code === "string" && /^E[A-Z]+$/.test(code)) {
        throw new Error(code === "ENOSPC" ? "There is not enough disk space to save Spaces images."
          : code === "ENOENT" ? "The saved Spaces image file is unavailable."
            : "The Spaces image files could not be accessed safely. Check the app's local file access.");
      }
      throw error;
    });
    pending = task.catch(() => undefined);
    return task;
  }
  async function readImage(account: Account, image: StoredImage): Promise<Buffer> {
    const bytes = await readBounded(account, join(account.directory, `${image.id}.${MIME_EXTENSIONS[image.mimeType]}`), SPACES_IMAGE_LIMITS.imageBytes);
    assertCurrent(account);
    const size = dimensions(bytes, image.mimeType);
    if (bytes.length !== image.bytes || digest(bytes) !== image.digest || size.width !== image.width || size.height !== image.height) throw new Error("The saved Spaces image no longer matches its original record.");
    return bytes;
  }
  async function providerResponse(account: Account, response: Response, signal: AbortSignal): Promise<unknown> {
    assertCurrent(account);
    const contentLength = response.headers.get("content-length");
    if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > RESPONSE_BYTES)) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error("The image provider response exceeds the image limit.");
    }
    if (!response.body) throw new Error("The image provider returned no response body.");
    const reader = response.body.getReader(), chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        assertCurrent(account); signal.throwIfAborted();
        const result = await abortable(() => reader.read(), signal); assertCurrent(account);
        if (result.done) break;
        length += result.value.length;
        if (length > RESPONSE_BYTES) throw new Error("The image provider response exceeds the image limit.");
        chunks.push(result.value);
      }
      return JSON.parse(Buffer.concat(chunks, length).toString("utf8"));
    } finally { void reader.cancel().catch(() => undefined); reader.releaseLock(); }
  }
  async function finish(account: Account, id: string, status: "failed" | "outcome_unknown", error: string): Promise<SpacesNativeImageJob> {
    return queue(account, data => {
      const index = data.jobs.findIndex(job => job.id === id);
      if (index < 0) throw new Error("The original Spaces image request is unavailable.");
      const job = data.jobs[index]!;
      if (job.status === "completed") return publicJob(job);
      const updated: StoredJob = { ...job, status, error, updatedAt: Date.now() };
      data.jobs[index] = updated;
      return publicJob(updated);
    }, true);
  }
  async function generate(account: Account, value: Record<string, unknown>): Promise<SpacesNativeImageJob> {
    const input = inputFrom(value), key = requestKey(value.requestKey), fingerprint = hash(input), id = hash([account.key, key]);
    const controller = new AbortController();
    let admitted = false;
    const admission = await queue(account, async data => {
      const previous = data.jobs.find(job => job.id === id);
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw new Error("An existing image request cannot change its arguments.");
        return { previous: publicJob(previous), source: null, apiKey: null };
      }
      if (data.jobs.length >= SPACES_IMAGE_LIMITS.jobs || data.images.length + data.jobs.filter(job => job.status === "submitting").length >= SPACES_IMAGE_LIMITS.images) throw new Error("The Spaces image library is full. New requests cannot be admitted.");
      const source = input.sourceImageId === null ? null : data.images.find(image => image.id === input.sourceImageId);
      if (source === undefined) throw new Error("Choose a source image from this account's Spaces library.");
      const bytes = source === null ? null : await readImage(account, source); assertCurrent(account);
      const apiKey = await credential(account); assertCurrent(account);
      if (!apiKey) throw new Error("Configure the local OpenAI API key before creating a Spaces image.");
      const now = Date.now();
      const job: StoredJob = { id, requestKey: key, modelId: SPACES_IMAGE_MODEL.id, ...input,
        status: "submitting", imageId: null, error: null, createdAt: now, updatedAt: now, fingerprint };
      data.jobs.push(job);
      active.set(id, { generation: account.generation, controller });
      try { await save(account, data); assertCurrent(account); }
      catch (error) { active.delete(id); throw error; }
      admitted = true;
      return { previous: null, source: source === null ? null : `data:${source.mimeType};base64,${bytes!.toString("base64")}`, apiKey };
    });
    if (admission.previous) return admission.previous;
    if (!admitted || !admission.apiKey) throw new Error("The Spaces image request was not admitted.");
    const timeout = setTimeout(() => controller.abort(new Error("Image request timed out.")), 180_000);
    timeout.unref?.();
    const accountWatch = setInterval(() => {
      try { assertCurrent(account); } catch { controller.abort(new Error(ACCOUNT_CHANGED)); }
    }, 1_000);
    accountWatch.unref?.();
    let failure = "The image response could not be confirmed. Check the original request before starting another image.";
    try {
      assertCurrent(account);
      const request = { model: SPACES_IMAGE_MODEL.id, prompt: input.prompt, n: 1, size: input.size,
        output_format: "png", quality: "medium", background: input.background,
        ...(admission.source ? { images: [{ image_url: admission.source }] } : {}) };
      const response = await abortable(() => (options.fetch ?? fetch)(`https://api.openai.com/v1/images/${admission.source ? "edits" : "generations"}`, {
        method: "POST", redirect: "error", headers: { "content-type": "application/json", authorization: `Bearer ${admission.apiKey}` },
        body: JSON.stringify(request), signal: controller.signal,
      }), controller.signal);
      assertCurrent(account);
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        // A provider rejection is known. Server errors remain uncertain and are never automatically retried.
        const status = response.status >= 400 && response.status < 500 && response.status !== 408 ? "failed" : "outcome_unknown";
        return await finish(account, id, status, providerFailure(response.status));
      }
      failure = "OpenAI returned an unreadable or invalid image response. No image was saved; the original request will not be resent automatically.";
      const result = object(await providerResponse(account, response, controller.signal)); assertCurrent(account);
      const data = result?.data;
      if (!Array.isArray(data) || data.length !== 1) throw new Error("The image provider returned an invalid image count.");
      const bytes = decodeBase64(object(data[0])?.b64_json, SPACES_IMAGE_LIMITS.imageBytes), size = dimensions(bytes, "image/png");
      const imageId = hash([account.key, "generated", id]), now = Date.now();
      const image: StoredImage = { id: imageId, name: `generated-image-${imageId.slice(0, 12)}.png`, mimeType: "image/png",
        bytes: bytes.length, ...size, origin: "generated", jobId: id, createdAt: now, digest: digest(bytes) };
      failure = "The image response arrived, but saving its local receipt did not complete. Check the original request; it will not be sent again automatically.";
      return await queue(account, async data => {
        const index = data.jobs.findIndex(job => job.id === id);
        if (index < 0 || data.jobs[index]!.fingerprint !== fingerprint) throw new Error("The original image request no longer matches.");
        await writeAtomic(account, join(account.directory, `${imageId}.png`), bytes); assertCurrent(account);
        data.images.push(image);
        const completed: StoredJob = { ...data.jobs[index]!, status: "completed", imageId, error: null, updatedAt: now };
        data.jobs[index] = completed;
        return publicJob(completed);
      }, true);
    } catch {
      assertCurrent(account);
      return await finish(account, id, "outcome_unknown", failure);
    } finally {
      clearTimeout(timeout); clearInterval(accountWatch);
      if (active.get(id)?.controller === controller) active.delete(id);
    }
  }

  async function dispatch<Action extends SpacesImageAction>(request: SpacesNativeImageRequest<Action>): Promise<SpacesImageActionResults[Action]>;
  async function dispatch(request: unknown): Promise<SpacesImageActionResults[SpacesImageAction]>;
  async function dispatch(request: unknown): Promise<SpacesImageActionResults[SpacesImageAction]> {
    const value = object(request);
    if (!value || typeof value.action !== "string") throw new Error("A Spaces image action is required.");
    const action = member(value.action, ["snapshot", "generate", "check", "read", "upload"]);
    const keys: Record<SpacesImageAction, readonly string[]> = { snapshot: [], generate: ["requestKey", "prompt", "sourceImageId", "size", "background"], check: ["jobId", "requestKey"], read: ["imageId"], upload: ["name", "mimeType", "base64"] };
    if (Object.keys(value).some(key => !["accountScope", "action", ...keys[action]].includes(key))) throw new Error("The Spaces image request contains unsupported arguments.");
    const account = capture(value.accountScope);
    if (action === "snapshot") {
      const configured = Boolean(await credential(account)); assertCurrent(account);
      return queue(account, data => ({ model: SPACES_IMAGE_MODEL, configured,
        images: data.images.map(publicImage).sort((a, b) => b.createdAt - a.createdAt), jobs: data.jobs.map(publicJob).sort((a, b) => b.createdAt - a.createdAt) }));
    }
    if (action === "generate") return generate(account, value);
    if (action === "check") {
      const jobId = value.jobId === undefined ? null : identifier(value.jobId), key = value.requestKey === undefined ? null : requestKey(value.requestKey);
      if (!jobId && !key) throw new Error("Choose the original Spaces image request to check.");
      return queue(account, data => {
        const job = data.jobs.find(job => (!jobId || job.id === jobId) && (!key || job.requestKey === key));
        return job ? publicJob(job) : null;
      });
    }
    if (action === "read") {
      const id = identifier(value.imageId);
      return queue(account, async data => {
        const image = data.images.find(image => image.id === id);
        if (!image) throw new Error("This image is not in the current account's Spaces library.");
        const bytes = await readImage(account, image); assertCurrent(account);
        return { image: publicImage(image), dataUrl: `data:${image.mimeType};base64,${bytes.toString("base64")}` };
      });
    }
    const name = text(value.name, 200), mimeType = imageMime(value.mimeType), bytes = decodeBase64(value.base64, SPACES_IMAGE_LIMITS.uploadBytes), size = dimensions(bytes, mimeType);
    const contentDigest = digest(bytes), id = hash([account.key, "upload", mimeType, contentDigest]);
    return queue(account, async data => {
      const previous = data.images.find(image => image.id === id);
      if (previous) return publicImage(previous);
      if (data.images.length + data.jobs.filter(job => job.status === "submitting").length >= SPACES_IMAGE_LIMITS.images) throw new Error("The Spaces image library is full. This upload was not saved.");
      const image: StoredImage = { id, name, mimeType, bytes: bytes.length, ...size, origin: "upload", jobId: null, createdAt: Date.now(), digest: contentDigest };
      await writeAtomic(account, join(account.directory, `${id}.${MIME_EXTENSIONS[mimeType]}`), bytes); assertCurrent(account);
      data.images.push(image);
      return publicImage(image);
    }, true);
  }
  function reset(): void { for (const operation of active.values()) operation.controller.abort(new Error(ACCOUNT_CHANGED)); }
  return { dispatch, reset, dispose(): void { disposed = true; reset(); } };
}

/** Also bounds injected transports that ignore AbortSignal; cancellation never resubmits the operation. */
function abortable<Result>(operation: () => Promise<Result>, signal: AbortSignal): Promise<Result> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new Error("Image request aborted."));
    signal.addEventListener("abort", abort, { once: true });
    try { operation().then(resolve, reject).finally(() => signal.removeEventListener("abort", abort)); }
    catch (error) { signal.removeEventListener("abort", abort); reject(error); }
  });
}
