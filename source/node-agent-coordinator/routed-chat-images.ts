import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { withProviderAbort } from "../host/extensions/inference/codex-direct-responses.js";
import { restoreOptionalArguments, validateFunctionArguments } from "../host/extensions/inference/responses-tool-schema.js";

const PROVIDER = "praxa:chat-images";
const MODEL = "gpt-image-2.5-flare";
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const imageId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export interface RoutedChatImageReference { readonly id: string; readonly alt: string }
export interface RoutedChatImageProjection { readonly url: string; readonly alt: string }

export const ROUTED_CHAT_IMAGE_TOOL = {
  name: "praxa_generate_image", toolName: "praxa_generate_image", providerIdentifier: PROVIDER,
  description: "Create an actual image for this chat, or revise an image previously generated here. The completed image is saved and displayed in the conversation automatically. For an edit, set sourceImageId to an exact returned imageId or latest; describe the requested changes and what to preserve. Omit sourceImageId to create a new image. This does not require a Content Studio project. Submit only images the user requested; do not automatically retry failed or uncertain requests.",
  inputSchema: { type: "object", properties: {
    prompt: { type: "string", minLength: 1, maxLength: 16_000 },
    sourceImageId: { type: "string", pattern: "^(latest|[a-f0-9]{64})$", maxLength: 64 },
    size: { type: "string", enum: ["1024x1024", "1536x1024", "1024x1536", "auto"] },
    background: { type: "string", enum: ["auto", "opaque", "transparent"] },
  }, required: ["prompt"], additionalProperties: false },
} as const;

export const ROUTED_CHAT_IMAGE_INSTRUCTIONS = [
  "For images requested directly in this conversation, use praxa_generate_image. It uses the configured OpenAI provider and does not require a Studio project or Higgsfield. Use Studio for explicitly requested Studio campaigns and publishing workflows, preserving all its existing permissions.",
  "Call the image tool to produce the actual image; a written description is not a generated image. The tool displays the saved image directly, so do not invent or print a file URL or base64. Report completion only after its completed receipt. For a revision of the preceding generated image, use sourceImageId latest and preserve the requested details through the edit. Create a new image without a source only when that is the user's intent.",
  "Generate only the requested number of images. A failed or uncertain image request is not completed; do not repeat it automatically or switch providers to bypass its outcome. Image generation here does not authorize external publishing or sending.",
].join("\n");

function directory(dataDir: string, accountScope: string, chatId: string): string {
  return join(dataDir, "routed-chat-images", digest(accountScope), digest(chatId));
}

function dimensions(bytes: Buffer): { width: number; height: number } {
  if (bytes.length < 33 || bytes.length > MAX_IMAGE_BYTES || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR") throw new Error("OpenAI did not return a valid bounded PNG image.");
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (width < 1 || height < 1 || width > 4096 || height > 4096) throw new Error("OpenAI returned unsupported image dimensions.");
  return { width, height };
}

async function readImage(path: string): Promise<Buffer> {
  const info = await lstat(path);
  if (!info.isFile() || info.size > MAX_IMAGE_BYTES) throw new Error("This chat image is unavailable or exceeds the image limit.");
  const bytes = await readFile(path);
  dimensions(bytes);
  return bytes;
}

/** Only trusted account/chat IDs and validated image IDs can select a local image. */
export async function projectRoutedChatImage(dataDir: string, accountScope: string, chatId: string, reference: RoutedChatImageReference): Promise<RoutedChatImageProjection | undefined> {
  if (!accountScope || !chatId || !imageId(reference.id)) return undefined;
  try {
    const bytes = await readImage(join(directory(dataDir, accountScope, chatId), `${reference.id}.png`));
    return { url: `data:image/png;base64,${bytes.toString("base64")}`, alt: reference.alt };
  } catch { return undefined; }
}

export function createRoutedChatImages(options: {
  readonly dataDir: string;
  readonly accountScope: string | undefined;
  readonly chatId: string;
  readonly agentId: string;
  readonly turnId: string;
  readonly signal: AbortSignal;
  readonly fetch: typeof fetch;
  readonly assertCurrent: () => void | Promise<void>;
  readonly availableImages: () => readonly RoutedChatImageReference[];
  readonly onImage: (reference: RoutedChatImageReference, projection: RoutedChatImageProjection) => void | Promise<void>;
}) {
  const requests = new Map<string, { hash: string; work: Promise<unknown> }>();
  const current = async () => {
    options.signal.throwIfAborted();
    await options.assertCurrent();
    options.signal.throwIfAborted();
    if (!options.accountScope || !options.chatId || !options.agentId || !options.turnId) throw new Error("Sign in and use an available chat to generate an image.");
  };
  const owns = (definition: { name?: unknown; providerIdentifier?: unknown }) => definition.name === ROUTED_CHAT_IMAGE_TOOL.name && definition.providerIdentifier === PROVIDER;
  const execute = async (definition: { name?: unknown; providerIdentifier?: unknown }, raw: unknown, toolCallId: string): Promise<unknown> => {
    await current();
    if (!owns(definition)) throw new Error("Unknown or unauthorized chat image tool.");
    if (typeof toolCallId !== "string" || !toolCallId.trim() || toolCallId.length > 500) throw new Error("Image generation requires a trusted tool call ID.");
    const args = restoreOptionalArguments(raw, ROUTED_CHAT_IMAGE_TOOL.inputSchema) as Record<string, unknown>;
    const invalid = validateFunctionArguments(args, ROUTED_CHAT_IMAGE_TOOL.inputSchema);
    if (invalid || !(args.prompt as string).trim()) throw new Error(`Invalid image arguments: ${invalid ?? "prompt is empty"}`);
    const hash = digest(args), previous = requests.get(toolCallId);
    if (previous != null) {
      if (previous.hash !== hash) throw new Error("An existing image request cannot change its arguments.");
      return previous.work;
    }
    const work = (async () => {
      await current();
      const id = digest([options.accountScope, options.chatId, options.agentId, options.turnId, toolCallId]);
      const root = directory(options.dataDir, options.accountScope!, options.chatId);
      const receiptPath = join(root, `${id}.json`), imagePath = join(root, `${id}.png`);
      const reference = { id, alt: (args.prompt as string).trim().slice(0, 200) };
      let bytes: Buffer;
      let receipt: Record<string, unknown> | undefined;
      try { receipt = JSON.parse(await readFile(receiptPath, "utf8")); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("The earlier image request receipt cannot be read; it will not be retried automatically."); }
      if (receipt != null) {
        if (receipt.requestHash !== hash) throw new Error("An existing image request cannot change its arguments.");
        if (receipt.status !== "completed") throw new Error("The earlier image request has an uncertain outcome; it will not be retried automatically.");
        bytes = await readImage(imagePath);
      } else {
        const images = options.availableImages();
        const source = args.sourceImageId === "latest" ? images.at(-1) : images.find(image => image.id === args.sourceImageId);
        if (args.sourceImageId != null && (source == null || !imageId(source.id))) throw new Error("Choose a previously generated image from this chat to revise.");
        const sourceBytes = source == null ? undefined : await readImage(join(root, `${source.id}.png`));
        await current();
        await mkdir(root, { recursive: true, mode: 0o700 });
        // Persist admission before spending. An interrupted/unknown request is
        // never blindly repeated, even after this process is restarted.
        await writeFile(receiptPath, JSON.stringify({ status: "pending", requestHash: hash }), { mode: 0o600, flag: "wx" });
        await current();
        const request = { model: MODEL, prompt: args.prompt, n: 1, size: args.size ?? "1024x1024", output_format: "png", quality: "medium", background: args.background ?? "auto", ...(sourceBytes == null ? {} : { images: [{ image_url: `data:image/png;base64,${sourceBytes.toString("base64")}` }] }) };
        const apiSignal = AbortSignal.any([options.signal, AbortSignal.timeout(180_000)]);
        const response = await withProviderAbort(() => options.fetch(`https://api.openai.com/v1/images/${sourceBytes == null ? "generations" : "edits"}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request), signal: apiSignal }), apiSignal);
        await current();
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error(`OpenAI image request failed (HTTP ${response.status}). No image was delivered; do not retry automatically.`);
        }
        let result: { data?: { b64_json?: unknown }[] };
        try { result = await withProviderAbort(() => response.json(), apiSignal); }
        catch { await current(); throw new Error("OpenAI image response could not be read. No image was delivered; do not retry automatically."); }
        await current();
        const encoded = result?.data?.[0]?.b64_json;
        if (typeof encoded !== "string" || encoded.length === 0 || encoded.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error("OpenAI returned no valid bounded image. No image was delivered.");
        bytes = Buffer.from(encoded, "base64");
        dimensions(bytes);
        const temporary = `${imagePath}.${randomUUID()}.tmp`;
        try {
          await current();
          await writeFile(temporary, bytes, { mode: 0o600, flag: "wx", signal: options.signal });
          await current();
          await rename(temporary, imagePath);
          await current();
          const receiptTemporary = `${receiptPath}.${randomUUID()}.tmp`;
          try {
            await writeFile(receiptTemporary, JSON.stringify({ status: "completed", requestHash: hash, reference }), { mode: 0o600, flag: "wx", signal: options.signal });
            await current();
            await rename(receiptTemporary, receiptPath);
          } finally { await rm(receiptTemporary, { force: true }); }
        } finally { await rm(temporary, { force: true }); }
      }
      await current();
      const projection = { url: `data:image/png;base64,${bytes.toString("base64")}`, alt: reference.alt };
      await options.onImage(reference, projection);
      await current();
      return { status: "completed", imageId: id, filename: `generated-image-${id.slice(0, 12)}.png`, mimeType: "image/png", bytes: bytes.length, ...dimensions(bytes), renderedInChat: true };
    })();
    requests.set(toolCallId, { hash, work });
    return work;
  };
  return { tools: [ROUTED_CHAT_IMAGE_TOOL], instructions: ROUTED_CHAT_IMAGE_INSTRUCTIONS, owns, execute };
}
