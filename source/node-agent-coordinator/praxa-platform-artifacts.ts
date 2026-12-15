import { createHash } from "node:crypto";
import type { Artifact, PraxaClient, RequestOptions } from "@praxa/agent-sdk";
import type { Artifact as PlatformArtifact } from "@praxa/sdk";
import type { PraxaDesktopClient } from "../shared/node/praxa-agent-client.js";

/** Existing Files previews consume authenticated SDK content, never a public URL or provider credential. */
export function createPraxaPlatformArtifacts(client: PraxaDesktopClient,
  isPlatform: (id: string, options?: RequestOptions) => Promise<boolean>): PraxaClient["artifacts"] {
  const origins = new Map<string, "platform" | "legacy">();
  function project(item: PlatformArtifact): Artifact {
    if (origins.get(item.id) === "legacy") throw new Error("The saved artifact has conflicting identities.");
    origins.set(item.id, "platform");
    const sha256 = typeof item.metadata?.sha256 === "string" ? item.metadata.sha256 : undefined;
    return { id: item.id, name: item.name, mediaType: item.mimeType, size: item.sizeBytes ?? 0,
      conversationId: item.conversationId, submissionId: item.submissionId, createdAt: item.createdAt,
      ...(sha256 ? { sha256 } : {}), source: "canonical", purpose: "conversation", state: "available", revision: 1 };
  }
  const remember = (item: Artifact) => {
    if (origins.get(item.id) === "platform") throw new Error("The saved artifact has conflicting identities.");
    origins.set(item.id, "legacy"); return item;
  };
  const get: PraxaClient["artifacts"]["get"] = async (id, options = {}) => {
    if (origins.get(id) === "platform") return project(await client.platform.artifacts.get(id, options));
    if (origins.get(id) === "legacy") return remember(await client.artifacts.get(id, options));
    const [platform, legacy] = await Promise.allSettled([client.platform.artifacts.get(id, options), client.artifacts.get(id, options)]);
    if (platform.status === "fulfilled" && legacy.status === "fulfilled") throw new Error("The saved artifact has conflicting identities.");
    if (platform.status === "fulfilled") return project(platform.value);
    if (legacy.status === "fulfilled") return remember(legacy.value);
    throw platform.reason;
  };
  const download: PraxaClient["artifacts"]["download"] = async (id, options = {}) => {
    if (!origins.has(id)) await get(id, options);
    if (origins.get(id) === "legacy") return client.artifacts.download(id, options);
    const content = await client.platform.artifacts.content(id, options);
    if (content.artifactId !== id) throw new Error("The downloaded content belongs to another artifact.");
    const bytes = Buffer.from(content.contentBase64, "base64");
    if (bytes.byteLength !== content.byteSize || createHash("sha256").update(bytes).digest("hex") !== content.sha256) {
      throw new Error("The saved artifact failed its size or integrity check.");
    }
    return new Response(bytes, { headers: { "content-type": content.mimeType, "content-length": String(bytes.byteLength) } });
  };
  return { ...client.artifacts, get, download, preview: download,
    async list(query = {}, options = {}) {
      const id = typeof query.conversationId === "string" ? query.conversationId : undefined;
      if (!id || !await isPlatform(id, options)) {
        const page = await client.artifacts.list(query, options); page.items.forEach(remember); return page;
      }
      if (query.cursor) throw new Error("Reopen Files to refresh its artifact page.");
      return { items: (await client.platform.artifacts.list(id, options)).map(project) };
    },
    async upload(input, options = {}) {
      if (!("conversationId" in input) || !await isPlatform(input.conversationId, options)) return remember(await client.artifacts.upload(input, options));
      return project(await client.platform.artifacts.upload(input.conversationId, {
        filename: input.filename, mimeType: input.mediaType, contentBase64: input.data,
        declaredByteSize: Buffer.from(input.data, "base64").byteLength, idempotencyKey: input.idempotencyKey,
      }, options));
    },
  };
}
