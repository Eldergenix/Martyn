import type { Cloud, GatewayOptions } from "../../shared/nullwright.js";
import { validModelID } from "./models.js";

export const publicGateways = {
  vercel: "https://ai-gateway.vercel.sh/v1",
  nvidia: "https://integrate.api.nvidia.com/v1",
};

export type Gateway = keyof typeof publicGateways | "litellm" | "cloudflare" | "custom" | "lysios";
export function isGateway(provider: Cloud): provider is Gateway {
  return provider === "vercel" || provider === "nvidia" || provider === "litellm" ||
    provider === "cloudflare" || provider === "custom" || provider === "lysios";
}

function loopback(url: URL) {
  return url.hostname === "localhost" || url.hostname === "[::1]" || /^127(?:\.\d+){3}$/.test(url.hostname);
}

export function allowsNoKey(provider: Cloud, endpoint: string) {
  return (provider === "custom" || provider === "litellm" || provider === "lysios") && loopback(new URL(endpoint));
}

// The base is user-selected, never taken from a remote catalog entry.
export function gatewayOptions(provider: Gateway, options: GatewayOptions = {}, previous?: GatewayOptions, access = false): Required<GatewayOptions> {
  if (!options || typeof options !== "object" || Array.isArray(options) ||
      (options.endpoint !== undefined && typeof options.endpoint !== "string")) {
    throw new Error("Invalid gateway settings.");
  }
  const fixed = provider === "vercel" || provider === "nvidia" ? publicGateways[provider] : "";
  const input = (options.endpoint ?? previous?.endpoint)?.trim() || fixed || (provider === "litellm" ? "http://localhost:4000/v1" : "");
  if (input.length > 2048 || !/^https?:\/\/[^/]/i.test(input) || /[\\?#\s]/.test(input) || !URL.canParse(input)) {
    throw new Error("Enter the API base URL without a query or fragment.");
  }
  const url = new URL(input);
  if (url.username || url.password || (url.protocol !== "https:" && !loopback(url))) {
    throw new Error("Use HTTPS without embedded credentials. HTTP is allowed only on loopback.");
  }
  const endpoint = url.href.replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  if (fixed && endpoint !== fixed) throw new Error("Use the built-in API endpoint for this provider.");
  if (provider === "cloudflare" && access &&
      (url.protocol !== "https:" || url.pathname.replace(/\/+$/, "") !== "/compat" || loopback(url)))
    throw new Error("Enter the Access-protected custom domain ending in /compat.");
  if (provider === "cloudflare" && !access &&
      !/^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[\w-]+\/ai\/v1$/.test(endpoint) &&
      !/^https:\/\/gateway\.ai\.cloudflare\.com\/v1\/[\w-]+\/[\w-]+\/compat$/.test(endpoint)) {
    throw new Error("Enter your Cloudflare account's /ai/v1 or gateway /compat base URL.");
  }

  const existingIds = endpoint === previous?.endpoint ? previous.modelIds : undefined;
  const ids = options.modelIds === undefined ? existingIds ?? [] : options.modelIds;
  if (!Array.isArray(ids) || ids.length > 500) throw new Error("Enter up to 500 model IDs.");
  const modelIds = [...new Set(ids.map(id => {
    if (typeof id !== "string" || !validModelID(id.trim())) throw new Error("Enter valid chat model IDs.");
    return id.trim();
  }))];
  if (provider === "cloudflare" && !modelIds.length) throw new Error("Enter at least one Cloudflare chat model ID.");
  return { endpoint, modelIds };
}
