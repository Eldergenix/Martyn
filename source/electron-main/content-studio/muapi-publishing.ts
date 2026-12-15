import { createHash } from "node:crypto";
import type { StudioAsset, StudioConnection, StudioDraft } from "../../shared/content-studio.js";
import { PublicationError, type StudioPublisher } from "./publishing.js";
import { safeStudioUrl } from "./providers.js";

type ObjectValue = Record<string, unknown>;
type PublishInput = Parameters<StudioPublisher["publish"]>[0];
type Publication = { id: string; url: string | null };
export interface MuapiStudioPublisherDependencies {
  getAccountKey(): string | null;
  getApiKey(): Promise<string | null>;
  fetch?: typeof fetch;
}
export interface MuapiStudioPublisher extends StudioPublisher {
  refreshPublication(input: PublishInput): Promise<Publication | { pending: true }>;
  connectSocial(input: { platform: "instagram" }): Promise<{ url: string }>;
}
interface Session { account: string; externalUserId: string; key: string }
interface InstagramAccount { id: number; name: string }
class ContextChangedError extends PublicationError {}
class TerminalPublicationError extends PublicationError { readonly terminal = true; }

const ORIGIN = "https://api.muapi.ai";
const CONNECTION_PREFIX = "muapi:instagram:";
const RESPONSE_LIMIT = 512 * 1024;
const OAUTH_HOSTS = new Set(["instagram.com", "www.instagram.com", "api.instagram.com", "facebook.com", "www.facebook.com",
  "m.facebook.com", "business.facebook.com", "meta.com", "www.meta.com", "muapi.ai", "www.muapi.ai", "api.muapi.ai"]);
function object(value: unknown): ObjectValue | undefined {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : undefined;
}
function requestId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(value) ? value : null;
}
function accountId(connection: string): number {
  const text = connection.startsWith(CONNECTION_PREFIX) ? connection.slice(CONNECTION_PREFIX.length) : "";
  const value = Number(text);
  if (!/^[1-9][0-9]{0,15}$/.test(text) || !Number.isSafeInteger(value)) throw new PublicationError("Select a connected Instagram Business account.");
  return value;
}
function mediaFor(draft: StudioDraft, assets: readonly StudioAsset[]): { asset: StudioAsset; url: string; account: number } {
  const account = accountId(draft.connectionId);
  if (typeof draft.caption !== "string" || [...draft.caption].length > 2200) throw new PublicationError("Instagram captions must be 2,200 characters or fewer.");
  if (!Array.isArray(draft.assetIds) || draft.assetIds.length !== 1) throw new PublicationError("Choose one image for an Instagram feed post or one video for a Reel.");
  const matches = assets.filter(asset => asset.id === draft.assetIds[0] && asset.projectId === draft.projectId);
  const asset = matches.length === 1 ? matches[0] : undefined;
  if (!asset || !["image", "video"].includes(asset.kind)) throw new PublicationError("Choose an image or video from this Studio project.");
  let url: string;
  try { url = safeStudioUrl(asset.url); }
  catch { throw new PublicationError("Instagram needs a public HTTPS image or video URL without credentials."); }
  return { account, asset, url };
}
async function boundedJson(response: Response): Promise<unknown> {
  const length = Number(response.headers.get("content-length") ?? "0");
  if (length > RESPONSE_LIMIT || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw new Error("Invalid response length");
  }
  const reader = response.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "", bytes = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      bytes += item.value.byteLength;
      if (bytes > RESPONSE_LIMIT) throw new Error("Response too large");
      text += decoder.decode(item.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
}

/** External-user accounts and async publishing: https://muapi.ai/docs/social-publishing */
export function createMuapiStudioPublisher(deps: MuapiStudioPublisherDependencies): MuapiStudioPublisher {
  async function session(required = true): Promise<Session | null> {
    const account = deps.getAccountKey();
    if (!account) throw new ContextChangedError("Sign in to Praxa before connecting or publishing social content.");
    let raw: string | null;
    try { raw = await deps.getApiKey(); }
    catch { throw new PublicationError("The MuAPI key could not be read. Reopen Studio settings."); }
    if (deps.getAccountKey() !== account) throw new ContextChangedError("The Praxa account changed. Reopen Studio.");
    const key = raw?.trim();
    if (!key) {
      if (!required) return null;
      throw new PublicationError("Save a MuAPI API key in Studio before connecting Instagram.");
    }
    if (key.length > 4096 || /[^\x21-\x7e]/.test(key)) throw new PublicationError("Save a valid MuAPI API key in Studio settings.");
    return { account, key, externalUserId: `praxa-desktop:${createHash("sha256").update(account).digest("hex")}` };
  }
  async function fence(current: Session, assertCurrent?: PublishInput["assertCurrent"]): Promise<void> {
    if (deps.getAccountKey() !== current.account) throw new ContextChangedError("The Praxa account changed. Reopen Studio.");
    if (assertCurrent) {
      try { await assertCurrent(); }
      catch { throw new ContextChangedError("The Studio publication context changed. Refresh this draft."); }
    }
    let key: string | null;
    try { key = await deps.getApiKey(); }
    catch { throw new ContextChangedError("The MuAPI key could not be rechecked. Refresh this draft."); }
    if (deps.getAccountKey() !== current.account || key?.trim() !== current.key) {
      throw new ContextChangedError("The Praxa account or MuAPI credentials changed. Refresh this draft.");
    }
  }
  async function request(current: Session, path: string, options: {
    body?: ObjectValue;
    submission?: boolean;
    assertCurrent?: PublishInput["assertCurrent"];
  } = {}): Promise<unknown> {
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 30_000);
    let dispatched = false;
    try {
      await fence(current, options.assertCurrent);
      dispatched = true;
      const response = await (deps.fetch ?? globalThis.fetch)(`${ORIGIN}${path}`, {
        method: options.body ? "POST" : "GET", headers: { "x-api-key": current.key, ...(options.body ? { "Content-Type": "application/json" } : {}) },
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
        signal: controller.signal, redirect: "error", credentials: "omit", cache: "no-store",
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        const rejected = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 409;
        throw new PublicationError(`Instagram ${options.submission ? "publication" : "connection or status request"} returned HTTP ${response.status}. ${rejected ? "Check the MuAPI key and connected account." : "Refresh the existing draft to check its status."}`,
          Boolean(options.submission && !rejected));
      }
      const result = await boundedJson(response);
      await fence(current, options.assertCurrent);
      return result;
    } catch (error) {
      if (error instanceof ContextChangedError) {
        if (dispatched && options.submission) throw new PublicationError("The account changed after publication was submitted. Check Instagram before trying again.", true);
        throw error;
      }
      if (error instanceof PublicationError) throw error;
      throw new PublicationError(options.submission
        ? "Instagram publication could not be confirmed. Check the provider before creating another approved draft."
        : "Instagram connections or publication status could not be read. Refresh again later.", Boolean(dispatched && options.submission));
    } finally { clearTimeout(timeout); }
  }
  async function accounts(current: Session, assertCurrent?: PublishInput["assertCurrent"]): Promise<InstagramAccount[]> {
    const data = await request(current, `/api/v1/social/ext/accounts?external_user_id=${encodeURIComponent(current.externalUserId)}`,
      assertCurrent ? { assertCurrent } : {});
    if (!Array.isArray(data) || data.length > 1000) throw new PublicationError("Instagram did not return a valid connected-account list.");
    const rows: InstagramAccount[] = [];
    for (const raw of data) {
      const row = object(raw);
      if (!row || row.external_user_id !== current.externalUserId || row.platform_name !== "instagram" || row.connected !== true) continue;
      if (typeof row.id !== "number" || !Number.isSafeInteger(row.id) || row.id <= 0 || typeof row.account_name !== "string" || !row.account_name.trim()) continue;
      rows.push({ id: row.id, name: row.account_name.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 120) });
    }
    return rows.filter(row => rows.filter(other => other.id === row.id).length === 1);
  }
  async function requireOwnedAccount(current: Session, account: number, assertCurrent?: PublishInput["assertCurrent"]): Promise<void> {
    if (!(await accounts(current, assertCurrent)).some(row => row.id === account)) {
      throw new PublicationError("This Instagram account is not connected for the signed-in Praxa account. Connect it from Studio settings.");
    }
  }
  return {
    async listConnections() {
      const current = await session(false);
      if (!current) return [];
      return (await accounts(current)).map(row => ({ id: `${CONNECTION_PREFIX}${row.id}`, label: row.name,
        platform: "instagram" as const, supportsImages: true, supportsVideo: true }));
    },
    async assertDraft(draft, assets) {
      const media = mediaFor(draft, assets), current = await session();
      await requireOwnedAccount(current!, media.account);
    },
    async connectSocial(input) {
      if (input.platform !== "instagram") throw new PublicationError("Studio can connect Instagram Business accounts.");
      const current = (await session())!;
      const response = object(await request(current, "/api/v1/social/instagram/connect-url", { body: { external_user_id: current.externalUserId } }));
      let url: URL;
      try { url = new URL(typeof response?.url === "string" ? response.url : ""); }
      catch { throw new PublicationError("Instagram did not return a valid sign-in link."); }
      if (url.protocol !== "https:" || url.username || url.password || url.hash || url.port && url.port !== "443" ||
        !OAUTH_HOSTS.has(url.hostname) || url.href.length > 8192 || url.href.includes(current.key) ||
        ["access_token", "api_key", "x-api-key"].some(key => url.searchParams.has(key))) {
        throw new PublicationError("Instagram returned an unsupported sign-in link. Reconnect from Studio settings.");
      }
      await fence(current);
      return { url: url.href };
    },
    async publish(input) {
      const draft = structuredClone(input.draft), media = mediaFor(draft, input.assets);
      if (!input.attemptId || input.attemptId.length > 200 || draft.status !== "publishing" || draft.approvedRevision !== draft.revision ||
        draft.publication || draft.publicationRequestId != null) throw new PublicationError("Publishing requires the exact approved revision and a new persisted attempt.");
      if (draft.scheduledAt != null && draft.scheduledAt > Date.now()) throw new PublicationError("This approved post is scheduled for later.");
      await input.assertCurrent();
      const current = (await session())!;
      await requireOwnedAccount(current, media.account, input.assertCurrent);
      const data = object(await request(current, "/api/v1/instagram-publish", { submission: true, assertCurrent: input.assertCurrent, body: {
        account_id: media.account, media_url: media.url, caption: draft.caption,
        media_type: media.asset.kind === "image" ? "IMAGE" : "VIDEO", placement: media.asset.kind === "image" ? "timeline" : "reels",
      } }));
      const id = requestId(data?.request_id);
      if (!id) throw new PublicationError("Instagram returned no publication request ID. Check the provider before trying again.", true);
      // Persist this handle before any poll; submission is never a publication receipt.
      return { requestId: id };
    },
    async refreshPublication(input) {
      accountId(input.draft.connectionId);
      const id = requestId(input.draft.publicationRequestId);
      if (!id) throw new PublicationError("This draft has no valid publication request to refresh.");
      await input.assertCurrent();
      const current = await session(false);
      if (!current) return { pending: true };
      let raw: unknown;
      try { raw = await request(current, `/api/v1/predictions/${encodeURIComponent(id)}/result`, { assertCurrent: input.assertCurrent }); }
      catch (error) {
        if (error instanceof ContextChangedError) throw error;
        // The known request remains pending through read outages; never POST it again.
        return { pending: true };
      }
      const result = object(raw), status = result?.status;
      if (result?.id != null && result.id !== id) throw new PublicationError("Instagram returned a different publication request. Refresh this draft again later.", true);
      if (status === "failed" || status === "cancelled" || status === "canceled") {
        throw new TerminalPublicationError("Instagram did not publish this request. Check the media requirements and connected account before approving a new revision.");
      }
      if (status !== "completed") return { pending: true };
      const output = object(result?.output), mediaId = output?.media_id;
      if (result?.id !== id || output?.platform !== "instagram" || typeof mediaId !== "string" || !/^[0-9]{1,30}$/.test(mediaId) ||
        result.error != null && result.error !== "" || output.error != null && output.error !== "") {
        throw new PublicationError("Instagram returned no confirmed media ID for this publication. Check the provider before trying again.", true);
      }
      // The documented Instagram result supplies a media ID, not a permalink.
      return { id: mediaId, url: null };
    },
  };
}

export function createCombinedStudioPublisher(x: StudioPublisher, muapi: MuapiStudioPublisher): StudioPublisher {
  function selected(draft: StudioDraft): StudioPublisher {
    if (draft.connectionId.startsWith(CONNECTION_PREFIX)) return muapi;
    if (/^praxa:(?:twitter|x):/.test(draft.connectionId)) return x;
    throw new PublicationError("Select an available social account for this draft.");
  }
  return {
    async listConnections() {
      const results = await Promise.allSettled([x.listConnections(), muapi.listConnections()]);
      const successful = results.filter((result): result is PromiseFulfilledResult<StudioConnection[]> => result.status === "fulfilled");
      const connections = successful.flatMap(result => result.value);
      const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (!connections.length && failure) throw failure.reason instanceof PublicationError ? failure.reason
        : new PublicationError("Social accounts could not be loaded. Check your connections in Studio settings.");
      return connections;
    },
    async assertDraft(draft, assets) { return selected(draft).assertDraft(draft, assets); },
    async publish(input) { return selected(input.draft).publish(input); },
    async refreshPublication(input) {
      const publisher = selected(input.draft);
      if (!publisher.refreshPublication) throw new PublicationError("This social connection does not return publication jobs.");
      return publisher.refreshPublication(input);
    },
    connectSocial: input => muapi.connectSocial(input),
  };
}
