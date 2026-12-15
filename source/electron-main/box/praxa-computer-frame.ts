import { createHash } from "node:crypto";
import type { PraxaClient } from "@praxa/agent-sdk";
import { BrowserObservationSchema, type Computer, type Operation } from "@praxa/agent-sdk/contracts";

const MAX_FRAME_BYTES = 12 * 1024 * 1024;
const FRAME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export interface PraxaComputerFrame {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly observedAt: string;
  readonly computerId: string;
  readonly generation: string;
  readonly operationId: string;
  readonly frameId?: string;
  readonly leaseId?: string;
  readonly expiresAt?: string;
  readonly private: boolean;
}

async function frameBytes(response: Response, assertCurrent: () => void): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_FRAME_BYTES) throw new Error("The Computer frame is too large.");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The Computer returned an empty screen image.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      assertCurrent();
      const next = await reader.read();
      assertCurrent();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > MAX_FRAME_BYTES) throw new Error("The Computer frame is too large.");
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  if (length === 0) throw new Error("The Computer returned an empty screen image.");
  return Buffer.concat(chunks, length);
}

function dimension(value: unknown): number {
  const number = typeof value === "string" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1 || number > 8192) {
    throw new Error("The Computer returned invalid screen dimensions.");
  }
  return number;
}

/** Read only the saved result from this account's governed operation. */
export async function readPraxaComputerFrame(options: {
  readonly client: PraxaClient;
  readonly computer: Computer;
  readonly operation: Operation;
  readonly assertCurrent: () => void;
  readonly signal?: AbortSignal;
}): Promise<PraxaComputerFrame> {
  const { client, computer, operation, assertCurrent, signal } = options;
  assertCurrent();
  if (!computer.generation || operation.state !== "completed" || operation.capability !== "computer"
    || operation.resource?.kind !== "computer" || operation.resource.id !== computer.id
    || operation.resource.generation !== computer.generation) {
    throw new Error("A completed operation on this Computer generation is required to show its screen.");
  }
  const result = operation.result;
  if (!result || typeof result !== "object" || Array.isArray(result) || !Object.hasOwn(result, "value")) {
    throw new Error("The Computer did not return a confirmed screen observation.");
  }
  const observation = BrowserObservationSchema.parse(result.value);
  if (observation.status === "outcome_unknown") throw new Error("Inspect the existing Computer operation before requesting another screen.");
  let response: Response;
  let mediaType: string;
  let width: number;
  let height: number;
  let observedAt: string;
  let expectedSize: number | undefined;
  let expectedDigest: string | undefined;
  if (observation.private) {
    if (!["browserTakeover", "browserHumanInput"].includes(operation.action) || !observation.leaseId
      || Date.parse(observation.expiresAt ?? "") <= Date.now() || !Number.isFinite(Date.parse(observation.expiresAt ?? ""))) {
      throw new Error("Take control of this Computer before viewing its private screen.");
    }
    response = await client.computer.view(observation.leaseId, { signal });
    assertCurrent();
    mediaType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (mediaType !== "image/jpeg") throw new Error("The private Computer screen did not return a JPEG frame.");
    width = dimension(response.headers.get("x-praxa-width"));
    height = dimension(response.headers.get("x-praxa-height"));
    observedAt = new Date().toISOString();
  } else {
    const artifact = observation.artifact ?? observation.artifacts?.[0];
    if (!artifact || artifact.state !== "available" || !FRAME_TYPES.has(artifact.mediaType)
      || artifact.size <= 0 || artifact.size > MAX_FRAME_BYTES) throw new Error("The Computer screen image is unavailable.");
    response = await client.artifacts.download(artifact.id, { signal });
    assertCurrent();
    mediaType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (mediaType !== artifact.mediaType) throw new Error("The Computer frame no longer matches its recorded media type.");
    width = dimension(observation.width ?? 1280); height = dimension(observation.height ?? 720);
    observedAt = artifact.createdAt; expectedSize = artifact.size; expectedDigest = artifact.sha256;
  }
  const bytes = await frameBytes(response, assertCurrent);
  if (expectedSize !== undefined && bytes.byteLength !== expectedSize
    || expectedDigest && createHash("sha256").update(bytes).digest("hex").toLowerCase() !== expectedDigest.toLowerCase()) {
    throw new Error("The Computer frame no longer matches its saved artifact.");
  }
  assertCurrent();
  if (observation.private && Date.parse(observation.expiresAt ?? "") <= Date.now()) throw new Error("The Computer control lease expired.");
  return { url: `data:${mediaType};base64,${bytes.toString("base64")}`, width, height, observedAt,
    computerId: computer.id, generation: computer.generation, operationId: operation.id,
    ...(observation.frameId ? { frameId: observation.frameId } : {}),
    ...(observation.leaseId ? { leaseId: observation.leaseId } : {}),
    ...(observation.expiresAt ? { expiresAt: observation.expiresAt } : {}), private: observation.private === true };
}
