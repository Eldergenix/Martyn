// This module runs only on the service. No provider credentials belong in the desktop app.
const router = "https://openrouter.ai/api/v1";
const vercel = "https://ai-gateway.vercel.sh/v1";

export class GatewayError extends Error {
  constructor(status) { super("Gateway request failed"); this.status = status; }
}

function passthroughBase(value) {
  const url = new URL(value);
  const local = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new Error("Use an HTTPS LiteLLM base URL or loopback HTTP.");
  }
  return url.href.replace(/\/+$/, "");
}

function gateways(env) {
  const routes = new Map();
  const bearer = key => ({ Authorization: "Bearer " + key });
  const key = env.NULLWRIGHT_FREE_OPENROUTER_KEY;
  if (key) {
    routes.set("openrouter", { url: router + "/chat/completions", headers: bearer(key) });
    const account = env.NULLWRIGHT_FREE_CF_ACCOUNT_ID;
    const gateway = env.NULLWRIGHT_FREE_CF_GATEWAY_ID;
    const token = env.NULLWRIGHT_FREE_CF_TOKEN;
    if (account && gateway && token && /^[\w-]+$/.test(account) && /^[\w-]+$/.test(gateway)) {
      routes.set("cloudflare", {
        url: `https://gateway.ai.cloudflare.com/v1/${account}/${gateway}/openrouter/chat/completions`,
        headers: { ...bearer(key), "cf-aig-authorization": "Bearer " + token,
          "cf-aig-skip-cache": "true", "cf-aig-collect-log-payload": "false" },
      });
    }
  }
  if (env.NULLWRIGHT_FREE_LITELLM_URL && env.NULLWRIGHT_FREE_LITELLM_KEY) {
    // A fixed pass-through preserves the OpenRouter model and max_price. No proxy model aliases.
    routes.set("litellm", {
      url: passthroughBase(env.NULLWRIGHT_FREE_LITELLM_URL) + "/nullwright-openrouter",
      headers: bearer(env.NULLWRIGHT_FREE_LITELLM_KEY),
    });
  }
  const approved = new Set(env.NULLWRIGHT_FREE_VERCEL_MODELS?.split(",").map(id => id.trim()).filter(Boolean));
  if (approved.size && env.NULLWRIGHT_FREE_VERCEL_KEY) {
    routes.set("vercel", {
      url: vercel + "/chat/completions", headers: bearer(env.NULLWRIGHT_FREE_VERCEL_KEY), approved,
    });
  }
  return routes;
}

// Missing prices, unknown pricing tiers, discounts and extra charges all fail closed.
function zeroPrices(pricing, input, output) {
  const zero = value => value === 0 || (typeof value === "string" && /^0(?:\.0+)?$/.test(value));
  return zero(pricing?.[input]) && zero(pricing?.[output]) && Object.values(pricing).every(zero);
}

function textOnly(input, output) {
  return Array.isArray(input) && input.includes("text") &&
    Array.isArray(output) && output.length === 1 && output[0] === "text";
}

function eligible(row, isVercel) {
  if (typeof row?.id !== "string" || row.id.length > 240 ||
      !/^[\w-]+\/[\w][\w.+-]*(?::free)?$/.test(row.id) ||
      /^(?:nvidia\/|scaledown\/toolcall)/i.test(row.id) ||
      /\b(trial|promotional|limited time|early access|preview)\b/i.test(row.description)) return false;
  if (isVercel) {
    return row.type === "language" && textOnly(row.modalities?.input, row.modalities?.output) &&
      zeroPrices(row.pricing, "input", "output");
  }
  return row.id.endsWith(":free") &&
    textOnly(row.architecture?.input_modalities, row.architecture?.output_modalities) &&
    zeroPrices(row.pricing, "prompt", "completion");
}

export function freeRoutes(env, transport = fetch) {
  const routes = gateways(env);

  async function upstream(url, signal, init) {
    const response = await transport(url, { signal, redirect: "error", cache: "no-store", ...init });
    if (response.status === 429) throw new GatewayError(429);
    if (!response.ok) throw new GatewayError(502);
    return response.json();
  }

  async function discover(base, providers, signal, requested) {
    const { data } = await upstream(base + "/models", signal);
    if (!Array.isArray(data)) throw new GatewayError(502);
    const seen = new Set();
    const rows = new Map();
    for (const row of data) {
      if (seen.has(row?.id)) { rows.delete(row?.id); continue; }
      seen.add(row?.id);
      if (eligible(row, base === vercel)) rows.set(row.id, row);
    }
    const found = [];
    for (const [modelId, row] of rows) {
      for (const provider of providers) {
        const id = `sponsored:${provider}:${modelId}`;
        if (requested && requested !== id) continue;
        let options;
        if (base === vercel) {
          if (!routes.get(provider).approved.has(modelId)) continue;
          const { data: detail } = await upstream(`${base}/models/${modelId}/endpoints`, signal);
          const endpoints = detail?.endpoints;
          if (detail?.id !== modelId || !Array.isArray(endpoints) || !endpoints.length ||
              !endpoints.every(e => typeof e?.provider_name === "string" && /^[\w-]+$/.test(e.provider_name) &&
                e.provider_name !== "nvidia" && zeroPrices(e.pricing, "prompt", "completion"))) continue;
          options = { providerOptions: { gateway: { only: [...new Set(endpoints.map(e => e.provider_name))] } } };
        } else {
          options = { provider: { allow_fallbacks: false, ignore: ["nvidia"],
            max_price: { prompt: 0, completion: 0, request: 0 } } };
        }
        const label = typeof row.name === "string" && row.name.trim() ? row.name.trim().slice(0, 140) : modelId;
        found.push({ id, label, provider, modelId, options });
      }
    }
    return found;
  }

  return {
    async models(signal) {
      const tasks = [];
      const viaRouter = [...routes.keys()].filter(p => p !== "vercel");
      if (viaRouter.length) tasks.push(discover(router, viaRouter, signal));
      if (routes.has("vercel")) tasks.push(discover(vercel, ["vercel"], signal));
      const results = await Promise.allSettled(tasks);
      const available = results.filter(result => result.status === "fulfilled");
      if (tasks.length && !available.length) throw new GatewayError(502);
      return available.flatMap(result => result.value.map(({ id, label }) => ({ id, label })));
    },

    async chat(id, messages, signal) {
      const provider = id.split(":")[1];
      const route = routes.get(provider);
      if (!route) throw new GatewayError(409);
      // Always authorize against new provider data, even if a previous listing succeeded.
      const base = provider === "vercel" ? vercel : router;
      const [model] = await discover(base, [provider], signal, id);
      if (!model) throw new GatewayError(409);
      const result = await upstream(route.url, signal, {
        method: "POST", headers: { ...route.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ model: model.modelId, messages, max_tokens: 2048, stream: false, ...model.options }),
      });
      const text = result?.choices?.[0]?.message?.content;
      if (typeof text !== "string" || !text.trim() || text.length > 48_000) throw new GatewayError(502);
      return text;
    },
  };
}
