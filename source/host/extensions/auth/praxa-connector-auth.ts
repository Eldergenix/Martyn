import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";

export interface PraxaConnectorAuthConfig {
  readonly origin: string;
  readonly tokenFile?: string;
}

export function readPraxaConnectorAuthConfig(env: NodeJS.ProcessEnv = process.env): PraxaConnectorAuthConfig | null {
  const rawOrigin = env.PRAXA_API_ORIGIN?.trim();
  const tokenFile = env.PRAXA_CONNECTOR_TOKEN_FILE?.trim();
  if (!rawOrigin) {
    if (tokenFile) throw new Error("PRAXA_CONNECTOR_TOKEN_FILE requires PRAXA_API_ORIGIN.");
    return null;
  }
  const url = new URL(rawOrigin);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Host PRAXA_API_ORIGIN must be an HTTPS origin without credentials, path, query, or fragment.");
  }
  if (tokenFile && !isAbsolute(tokenFile)) throw new Error("PRAXA_CONNECTOR_TOKEN_FILE must be an absolute path.");
  return { origin: url.origin, ...(tokenFile ? { tokenFile } : {}) };
}

export function isPraxaConnectorDestination(config: PraxaConnectorAuthConfig, backendUrl?: string): boolean {
  if (!backendUrl) return false;
  try {
    const url = new URL(backendUrl);
    return url.origin === config.origin && url.username === "" && url.password === "";
  } catch { return false; }
}

/** Read each time so an atomically replaced, short-lived credential is used immediately. */
export async function readPraxaConnectorAccessToken(
  config: PraxaConnectorAuthConfig,
  options: { readonly backendUrl?: string },
  now = Date.now(),
): Promise<string> {
  if (!isPraxaConnectorDestination(config, options.backendUrl)) {
    throw new Error("Praxa connector credentials require an explicit request to the configured HTTPS origin.");
  }
  if (!config.tokenFile) throw new Error("Praxa connector authentication requires PRAXA_CONNECTOR_TOKEN_FILE.");
  let raw: string;
  try {
    const file = await open(config.tokenFile, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const metadata = await file.stat();
      if (!metadata.isFile() || (metadata.mode & 0o077) !== 0 || metadata.size > 64 * 1024) {
        throw new Error("Invalid credential file.");
      }
      raw = await file.readFile("utf8");
    } finally { await file.close(); }
  } catch { throw new Error("Praxa connector credential must be a readable private regular file."); }
  let credential: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed == null || Array.isArray(parsed)) throw new Error();
    credential = parsed;
  } catch { throw new Error("Praxa connector credential file is malformed."); }
  const token = credential.accessToken;
  if (credential.origin !== config.origin || typeof token !== "string" || !token || /\s/.test(token)
    || typeof credential.expiresAtMs !== "number" || !Number.isFinite(credential.expiresAtMs) || credential.expiresAtMs <= now + 30_000) {
    throw new Error("Praxa connector credential has an invalid origin, token, or expiry.");
  }
  if (/^(?:sb_secret_|sb_publishable_|sk-)/.test(token)) throw new Error("Praxa connectors require a user credential, not a project or provider key.");
  const payload = token.split(".")[1];
  if (payload != null) {
    let claims: Record<string, unknown>;
    try { claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); }
    catch { throw new Error("Praxa connector user credential is malformed."); }
    if (claims == null || claims.role === "service_role" || claims.role === "anon") {
      throw new Error("Praxa connectors require a user credential, not a project key.");
    }
    if (typeof claims.exp === "number" && claims.exp * 1_000 <= now + 30_000) throw new Error("Praxa connector user credential has expired.");
  }
  return token;
}
