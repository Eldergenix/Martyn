import type { ChatLine, Model } from "../../shared/nullwright.js";
import { gatewayOptions } from "./gateways.js";
import { object, validModelID } from "./models.js";

// A shared route never reads a saved provider connection or accepts a URL from the picker.
function sharedModel(id: unknown, name?: unknown): Model | undefined {
  if (typeof id !== "string") return;
  const [namespace, provider, ...parts] = id.split(":");
  const modelId = parts.join(":");
  if (namespace !== "sponsored" || !validModelID(modelId) ||
      (provider !== "openrouter" && provider !== "vercel" && provider !== "cloudflare" && provider !== "litellm")) return;
  const label = typeof name === "string" && name.trim() ? name.trim().slice(0, 140) : modelId;
  return { id, provider, modelId, label, source: "sponsored", features: ["Free"] };
}

async function request(body?: { id: string; messages: ChatLine[] }, signal?: AbortSignal) {
  const base = process.env.NULLWRIGHT_FREE_GATEWAY_URL?.trim();
  if (!base) throw new Error("Shared free chat is not configured.");
  const { endpoint } = gatewayOptions("custom", { endpoint: base });
  const timeout = AbortSignal.timeout(body ? 95_000 : 12_000);
  let response: Response;
  try {
    response = await fetch(endpoint + (body ? "/chat" : "/models"), {
      redirect: "error", credentials: "omit", cache: "no-store",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      ...(body && {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      }),
    });
  } catch {
    signal?.throwIfAborted();
    throw new Error("Could not reach the shared free chat service.");
  }
  if (response.status === 429) throw new Error("Shared free chat limit reached. Try later.");
  if (response.status === 409) throw new Error("Free model unavailable. Refresh the free model list.");
  if (response.status === 413) throw new Error("This conversation is too long. Start a new chat.");
  if (!response.ok) throw new Error("Shared free chat is temporarily unavailable.");
  try { return object(await response.json()); }
  catch { throw new Error("The shared free chat service returned unreadable data."); }
}

export async function sponsoredModels(): Promise<Model[]> {
  if (!process.env.NULLWRIGHT_FREE_GATEWAY_URL?.trim()) return [];
  const { models } = await request();
  if (!Array.isArray(models)) throw new Error("Could not load the shared free model list.");
  const result = new Map<string, Model>();
  for (const entry of models) {
    const { id, label } = object(entry);
    const model = sharedModel(id, label);
    if (model) result.set(model.id, model);
  }
  return [...result.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export async function sponsoredChat(id: string, messages: ChatLine[], signal?: AbortSignal): Promise<string> {
  if (!sharedModel(id)) throw new Error("Select a shared free model.");
  const { text } = await request({ id, messages: messages.map(({ role, content }) => ({ role, content })) }, signal);
  if (typeof text !== "string" || !text.trim()) throw new Error("The free model did not return a text reply.");
  return text;
}
