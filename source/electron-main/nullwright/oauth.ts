import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { object } from "./models.js";

type WebProvider = "openrouter" | "huggingface" | "litellm" | "vercel";
export type Browser = (url: string) => Promise<void>;
export type Grant = {
  key: string;
  expires?: number;
  renewal?: { url: string; client: string; token: string; resource?: string | undefined };
};
type Client = { authorize: string; token: string; client: string; scope?: string; resource?: string | undefined };

async function request(url: string, signal: AbortSignal, body?: URLSearchParams | Record<string, unknown>) {
  const form = body instanceof URLSearchParams;
  const res = await fetch(url, {
    redirect: "error", credentials: "omit", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    ...(body && { method: "POST", headers: { "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json" },
      body: form ? body.toString() : JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error("The provider declined authorization. Check the app registration and access settings.");
  return object(await res.json());
}

function nonempty(x: unknown): x is string {
  return typeof x === "string" && x.length > 0 && x.length < 16384;
}

async function liteClient(base: string, callback: string, signal: AbortSignal): Promise<Client> {
  const issuer = base.replace(/\/v1$/, "");
  const doc = await request(issuer + "/.well-known/litellm-cli-auth", signal);
  function sameOrigin(value: unknown) {
    if (!nonempty(value)) return false;
    const url = new URL(value);
    return url.origin === new URL(issuer).origin && !url.username && !url.password && !url.search && !url.hash;
  }
  if (doc.contract_version !== 1 || String(doc.issuer).replace(/\/$/, "") !== issuer ||
      !Array.isArray(doc.code_challenge_methods_supported) || !doc.code_challenge_methods_supported.includes("S256") ||
      ![doc.authorization_endpoint, doc.token_endpoint, doc.registration_endpoint, doc.resource].every(sameOrigin)) {
    throw new Error("This proxy does not advertise compatible LiteLLM browser sign-in.");
  }
  const result = await request(String(doc.registration_endpoint), signal, {
    client_name: "Nullwright", redirect_uris: [callback], token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
  });
  if (!nonempty(result.client_id) || result.token_endpoint_auth_method !== "none" ||
      !Array.isArray(result.redirect_uris) || !result.redirect_uris.includes(callback))
    throw new Error("The LiteLLM proxy could not register this desktop client.");
  return { authorize: String(doc.authorization_endpoint), token: String(doc.token_endpoint),
    client: result.client_id, resource: String(doc.resource) };
}

export function grant(data: Record<string, unknown>, client: Client, previous?: string): Grant {
  if (!nonempty(data.access_token) || (data.token_type && String(data.token_type).toLowerCase() !== "bearer"))
    throw new Error("The provider did not issue a usable access token.");
  const token = nonempty(data.refresh_token) ? data.refresh_token : previous;
  const seconds = Number(data.expires_in);
  return { key: data.access_token,
    ...(seconds > 0 && Number.isFinite(seconds) && { expires: Date.now() + seconds * 1000 }),
    ...(token && { renewal: { url: client.token, client: client.client, resource: client.resource, token } }),
  };
}

export async function renew(session: Grant): Promise<Grant> {
  const info = session.renewal;
  if (!info) throw new Error("Your session expired. Sign in again.");
  const response = await request(info.url, AbortSignal.timeout(15000), new URLSearchParams({
    grant_type: "refresh_token", client_id: info.client, refresh_token: info.token,
    ...(info.resource && { resource: info.resource }),
  }));
  return grant(response, { authorize: "", client: info.client, token: info.url, resource: info.resource }, info.token);
}

export async function browserCode(provider: WebProvider | "mcp", open: Browser, signal: AbortSignal,
                                  register: (callback: string) => Promise<Client>, issuer?: { value: string; required: boolean }) {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const localhost = provider === "openrouter" || provider === "vercel";
  const host = localhost ? "localhost" : "127.0.0.1";
  const server = createServer({ headersTimeout: 8000, requestTimeout: 10000 });
  const result = Promise.withResolvers<string>();
  // Cancellation can happen while discovery or the browser is still opening.
  result.promise.catch(() => {});
  const cancel = () => result.reject(new Error("Sign-in cancelled or timed out."));
  signal.throwIfAborted();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      server.on("error", () => reject(new Error("Could not open the local sign-in callback. Check for another login window.")));
      server.listen(provider === "vercel" ? 43193 : 0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Sign-in callback unavailable.");
    const callback = "http://" + host + ":" + address.port + "/callback";
    let received = false;
    server.on("request", (req, res) => {
      const url = URL.parse(req.url ?? "", callback);
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Content-Security-Policy", "default-src 'none'");
      if (received || req.method !== "GET" || !url || url.origin + url.pathname !== callback ||
          req.headers.host !== url.host || url.searchParams.get("state") !== state || url.searchParams.getAll("state").length !== 1) {
        res.writeHead(400).end("Invalid sign-in callback. Return to Nullwright.");
        return;
      }
      received = true;
      const iss = url.searchParams.getAll("iss");
      if (issuer && (iss.length > 1 || (issuer.required || iss.length) && iss[0] !== issuer.value)) {
        res.writeHead(400).end("Invalid sign-in issuer. Return to Martyn.");
        result.reject(new Error("The sign-in issuer did not match the advertised issuer."));
        return;
      }
      const code = url.searchParams.get("code");
      if (!code || url.searchParams.getAll("code").length !== 1 || url.searchParams.has("error")) {
        res.end("Access declined. You can return to Nullwright.");
        result.reject(new Error("Access declined."));
      } else {
        res.end("Authorization received. Return to Nullwright to finish connecting.");
        result.resolve(code);
      }
    });

    const client = await register(callback);
    const url = new URL(client.authorize);
    const params = { state, code_challenge: challenge, code_challenge_method: "S256" };
    url.search = new URLSearchParams(provider === "openrouter"
      ? { ...params, callback_url: callback, key_label: "Nullwright" }
      : { ...params, client_id: client.client, response_type: "code", redirect_uri: callback,
          ...(client.scope && { scope: client.scope }), ...(client.resource && { resource: client.resource }) }).toString();
    signal.throwIfAborted();
    await open(url.href);
    return { code: await result.promise, verifier, callback, client };
  } finally {
    signal.removeEventListener("abort", cancel);
    server.close();
    server.closeAllConnections();
  }
}

export async function authorize(provider: WebProvider, open: Browser, signal: AbortSignal,
                                options: { endpoint?: string | undefined; client?: string | undefined; dedicated?: boolean; manageEndpoints?: boolean | undefined }) {
  const { client, callback, verifier, code } = await browserCode(provider, open, signal,
    async redirect => provider === "litellm" ? liteClient(options.endpoint!, redirect, signal)
      : provider === "vercel" ? { authorize: "https://vercel.com/oauth/authorize", token: "https://api.vercel.com/login/oauth/token",
          client: options.client!, scope: "openid offline_access" }
      : provider === "huggingface" ? { authorize: "https://huggingface.co/oauth/authorize", token: "https://huggingface.co/oauth/token",
          client: options.client!, scope: "openid profile inference-api" + (options.manageEndpoints ? " write-endpoints" : options.dedicated ? " read-endpoints" : "") }
      : { authorize: "https://openrouter.ai/auth", token: "https://openrouter.ai/api/v1/auth/keys", client: "" });
  if (provider === "openrouter") {
    const data = await request(client.token, signal, { code, code_verifier: verifier, code_challenge_method: "S256" });
    if (!nonempty(data.key)) throw new Error("OpenRouter did not issue a key.");
    return { key: data.key } as Grant;
  }
  const response = await request(client.token, signal, new URLSearchParams({
    grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: callback, client_id: client.client,
    ...(client.resource && { resource: client.resource }),
  }));
  if (provider === "huggingface" && typeof response.scope === "string" && !response.scope.split(" ").includes("inference-api"))
    throw new Error("Hugging Face did not grant Inference Providers access.");
  if (provider === "huggingface" && options.manageEndpoints && typeof response.scope === "string" && !response.scope.split(" ").includes("write-endpoints"))
    throw new Error("Hugging Face did not grant endpoint management access.");
  return grant(response, client);
}
