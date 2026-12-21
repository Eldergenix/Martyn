import type { Confirm } from "./agentTools.js";
import { publicEndpoint, publicRequest } from "./extensions.js";
import { browserCode, grant, type Browser, type Grant } from "./oauth.js";

type Document = Record<string, unknown>;

// Never put error bodies, code verifiers, tokens or browser URLs in errors.
async function request(url: URL, signal: AbortSignal, body?: URLSearchParams | Document): Promise<Document | undefined> {
  const form = body instanceof URLSearchParams;
  const headers = { Accept: "application/json", ...(body && {
    "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json",
  }) };
  const response = await publicRequest(url, headers, form ? body.toString() : JSON.stringify(body),
    AbortSignal.any([signal, AbortSignal.timeout(15000)]));
  try {
    const status = response.statusCode ?? 0;
    if (!body && (status === 404 || status === 405)) return;
    if (status < 200 || status > 299) throw new Error("MCP sign-in returned HTTP " + status + ".");
    response.setEncoding("utf8");
    let text = "";
    for await (const chunk of response) {
      text += chunk;
      if (text.length > 65536) throw new Error("The MCP sign-in response exceeds the size limit.");
    }
    let doc;
    try { doc = JSON.parse(text); } catch { throw new Error("MCP sign-in expected a JSON response."); }
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("Invalid MCP sign-in response.");
    return doc;
  } finally { response.destroy(); }
}

function address(value: unknown, origin?: string) {
  if (typeof value !== "string" || /[\x00-\x20\\]/.test(value)) throw new Error("Invalid MCP authorization endpoint.");
  const url = publicEndpoint(value);
  if (origin && url.origin !== origin) throw new Error("The MCP authorization endpoint does not match its expected origin.");
  return url;
}

async function discover(urls: URL[], signal: AbortSignal) {
  for (const url of urls) {
    const doc = await request(url, signal);
    if (doc) return doc;
  }
  throw new Error("The server did not publish MCP sign-in metadata.");
}

// Keep quoted parameter values together, including commas in error descriptions.
// Only consume parameters belonging to the Bearer challenge.
function bearer(header: string) {
  if (header.length > 8192 || /[\r\n]/.test(header)) throw new Error("Invalid MCP sign-in challenge.");
  const values = new Map<string, string>();
  let active = false;
  for (const [, scheme, key, quoted, raw] of header.matchAll(/(?:^|,)\s*(?:([\w-]+)\s+)?([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s"]+))/g)) {
    if (scheme) active = scheme.toLowerCase() === "bearer";
    if (!active || !key) continue;
    const name = key.toLowerCase();
    if (name !== "resource_metadata" && name !== "scope") continue;
    if (values.has(name)) throw new Error("Ambiguous MCP sign-in challenge.");
    values.set(name, quoted?.replace(/\\(.)/g, "$1") ?? raw!);
  }
  return { metadata: values.get("resource_metadata"), scope: values.get("scope") };
}

function scopes(challenged: string | undefined, supported: unknown) {
  const list = challenged === undefined ? supported ?? [] : challenged.split(" ");
  if (!Array.isArray(list) || list.some(scope => typeof scope !== "string" || !/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(scope)) ||
      list.join(" ").length > 2048) throw new Error("Invalid MCP sign-in scopes.");
  return list.join(" ");
}

function publicClient(value: unknown): string {
  if (typeof value !== "string" || !/^[!-~]{1,1024}$/.test(value)) throw new Error("Invalid MCP public client ID.");
  return value;
}

async function exchange(url: URL, client: string, resource: string, params: Record<string, string>, signal: AbortSignal): Promise<Grant> {
  const data = await request(url, signal, new URLSearchParams({ ...params, client_id: client, resource }));
  if (!data || typeof data.access_token !== "string" || !/^[a-zA-Z0-9._~+\/-]+=*$/.test(data.access_token) ||
      (data.expires_in !== undefined && (!Number.isSafeInteger(Number(data.expires_in)) || Number(data.expires_in) <= 0)))
    throw new Error("The MCP issuer did not return a usable bearer token.");
  return grant(data, { authorize: "", token: url.href, client, resource }, params.refresh_token);
}

export async function authorizeMcp(endpoint: string, challenge: string, open: Browser, confirm: Confirm,
                                   signal: AbortSignal, clientId?: string): Promise<Grant> {
  const target = address(endpoint);
  const hint = bearer(challenge);
  const path = target.pathname.replace(/\/$/, "");
  const root = target.origin + "/.well-known/oauth-protected-resource";
  const discovery = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  const resourceDoc = await discover(hint.metadata !== undefined ? [address(hint.metadata, target.origin)] :
    [...(path ? [new URL(root + path)] : []), new URL(root)], discovery);
  const resource = resourceDoc.resource;
  if (typeof resource !== "string" || address(resource).href !== target.href)
    throw new Error("The protected resource does not match the requested MCP server.");
  if (!Array.isArray(resourceDoc.authorization_servers) || typeof resourceDoc.authorization_servers[0] !== "string")
    throw new Error("The MCP server did not advertise an authorization server.");
  const issuer: string = resourceDoc.authorization_servers[0];
  const provider = address(issuer);
  const suffix = provider.pathname.replace(/\/$/, "");
  const doc = await discover([
    new URL("/.well-known/oauth-authorization-server" + suffix, provider),
    new URL("/.well-known/openid-configuration" + suffix, provider),
    ...(suffix ? [new URL(provider.origin + suffix + "/.well-known/openid-configuration")] : []),
  ], discovery);
  if (doc.issuer !== issuer) throw new Error("The advertised MCP issuer does not match its metadata.");
  if (!Array.isArray(doc.code_challenge_methods_supported) || !doc.code_challenge_methods_supported.includes("S256"))
    throw new Error("The MCP issuer must support S256 PKCE.");
  const authorize = address(doc.authorization_endpoint, provider.origin).href;
  const token = address(doc.token_endpoint, provider.origin);
  const scope = scopes(hint.scope, resourceDoc.scopes_supported);
  if (clientId === undefined && !doc.registration_endpoint)
    throw new Error("This MCP issuer needs a pre-registered public client ID with a loopback redirect.");
  const registration = clientId === undefined ? address(doc.registration_endpoint, provider.origin) : undefined;
  if (clientId !== undefined) publicClient(clientId);
  signal.throwIfAborted();
  if (!await confirm({
    message: "Sign in to use this MCP server?",
    detail: "MCP server  " + target.href + "\nSign-in provider  " + provider.href + "\nRequested access  " + (scope || "Provider defaults") +
      "\n\n" + (registration ? "Register Martyn as a public desktop client, then open your browser." : "Open your browser using the configured client ID."),
    label: "Sign in",
  })) throw new Error("MCP sign-in declined. Do not retry unless asked.");
  signal.throwIfAborted();
  const flow = AbortSignal.any([signal, AbortSignal.timeout(300000)]);
  const { callback, code, verifier, client } = await browserCode("mcp", async href => {
    try { await open(href); } catch { throw new Error("Could not open the MCP sign-in page."); }
  }, flow, async redirect => {
    let id = clientId;
    if (registration) {
      const registered = await request(registration, flow, {
        client_name: "Martyn", redirect_uris: [redirect], token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], ...(scope && { scope }),
      });
      if (!registered || registered.client_secret || registered.token_endpoint_auth_method !== "none" ||
          !Array.isArray(registered.redirect_uris) || !registered.redirect_uris.includes(redirect))
        throw new Error("The MCP issuer could not register a public desktop client.");
      id = publicClient(registered.client_id);
    }
    return { authorize, token: token.href, client: id!, resource, scope };
  }, { value: issuer, required: doc.authorization_response_iss_parameter_supported === true });
  return exchange(token, client.client, resource,
    { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: callback }, flow);
}

export async function renewMcp(session: Grant, signal: AbortSignal): Promise<Grant> {
  const info = session.renewal;
  if (!info?.resource || !info.token) throw new Error("MCP session expired. Sign in again.");
  // Refresh only at the token endpoint bound to the original grant. Never let
  // a new challenge or a changed metadata document redirect a refresh token.
  address(info.resource);
  return exchange(address(info.url), publicClient(info.client), info.resource,
    { grant_type: "refresh_token", refresh_token: info.token }, signal);
}
