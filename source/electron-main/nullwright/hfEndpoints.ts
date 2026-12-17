import { createHash } from "node:crypto";
import type { HFEndpoint, HFRecipe, HFAction } from "../../shared/deployments.js";
import { rateText } from "../../shared/deployments.js";
import type { Route } from "./catalog.js";
import { object, validID } from "./models.js";

const service = "https://api.endpoints.huggingface.cloud/v2";
const catalog = "https://endpoints.huggingface.co/api/v1/catalog";
const scaling = { minReplica: 0, maxReplica: 1, scaleToZeroTimeout: 15 };
const namespacePattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const namePattern = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,31}$/;
const string = (value: unknown) => typeof value === "string" ? value : undefined;
type Data = Record<string, unknown>;
export class EndpointAccessError extends Error {}
export class PendingChange extends Error {}

// Never follow a redirect carrying a credential, or return raw HF error bodies to the UI.
async function api(url: string, key?: string, method = "GET", payload?: object): Promise<Data> {
  const unknown = new PendingChange("Hugging Face may have received the change. Check endpoint status before trying again.");
  let response;
  try {
    response = await fetch(url, { method, redirect: "error", signal: AbortSignal.timeout(method === "GET" ? 15000 : 45000),
      headers: { Accept: "application/json", ...(key && { Authorization: "Bearer " + key }),
        ...(payload && { "Content-Type": "application/json" }) },
      ...(payload && { body: JSON.stringify(payload) }) });
  } catch {
    if (method !== "GET") throw unknown;
    throw new Error("Could not reach Hugging Face.");
  }
  if ([401,403].includes(response.status)) throw new EndpointAccessError("Access denied. Reconnect Hugging Face with permission to manage endpoints and check model access.");
  if (response.status === 402) throw new Error("Set up billing on Hugging Face before deploying.");
  if (response.status === 404) throw new EndpointAccessError("Hugging Face could not find this endpoint or account. Refresh and check your namespace.");
  if (response.status === 409) throw new Error("Endpoint name or capacity conflict. Refresh your deployments.");
  if (method !== "GET" && response.status >= 500) throw unknown;
  if (!response.ok) throw new Error("Hugging Face returned HTTP " + response.status + ". Check access, billing and hardware quota.");
  if (method === "DELETE") return {};
  try { return object(await response.json()); }
  catch { throw method === "GET" ? new Error("Invalid Hugging Face response.") : unknown; }
}

export async function endpointNamespace(key: string, namespace: string) {
  const value = namespace || (await api("https://huggingface.co/api/whoami-v2", key)).name;
  if (typeof value !== "string" || !namespacePattern.test(value)) throw new Error("Check your Hugging Face account name.");
  return value;
}

function endpointName(repo: string) {
  const slug = repo.split("/").at(-1)!.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 16);
  return "nw-" + slug + "-" + createHash("sha256").update(repo).digest("hex").slice(0,12);
}

function hardware(compute: Data) { return compute.instanceType + "-" + compute.instanceSize; }
async function rates(namespace?: string, key?: string) {
  const { computes } = await api(service + "/compute" + (namespace ? "/" + namespace : ""), key);
  if (!Array.isArray(computes)) throw new Error("Hugging Face pricing is unavailable.");
  const prices = new Map<string, { rate: number; unavailable?: string | undefined }>();
  for (const raw of computes) {
    const row = object(raw);
    const rate = row.pricePerHour;
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0 || row.deprecated || row.reserved) continue;
    const available = Array.isArray(row.geoRegions) && row.geoRegions.some(r =>
      ["available","low_availability"].includes(String(object(r).computeStatus)));
    const quota = object(row.quota);
    const full = Number(quota.maxAccelerators) - Number(quota.usedAccelerators) < Number(row.numAccelerators);
    prices.set(hardware(row), { rate, unavailable: full ? "Insufficient hardware quota" : !available ? "No capacity" : undefined });
  }
  return prices;
}

type Recipe = HFRecipe & { recipe: string; revision: string };
async function recipes(namespace?: string, key?: string) {
  const [{ items }, prices] = await Promise.all([
    api(catalog + "/list?task=text-generation&limit=100"), rates(namespace, key),
  ]);
  if (!Array.isArray(items)) throw new Error("Could not load the Hugging Face deployment catalog.");
  const result = new Map<string, Recipe>();
  for (const raw of items) {
    const { repoId: repo, task, recipes } = object(raw);
    // Restrict to HF-tested chat engines. Never deploy raw Hub IDs, user images or arbitrary configurations.
    if (task !== "text-generation" || typeof repo !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
        /obliterat|abliterat|uncensored|offensive|safeguard/i.test(repo) || !Array.isArray(recipes)) continue;
    for (const candidate of recipes) {
      const { publicId: recipe, revision, defaultInstance: hardware, engineType: engine } = object(candidate);
      if (engine !== "vllm" && engine !== "sglang" || typeof recipe !== "string" || !/^[a-z0-9-]+$/.test(recipe) ||
          typeof revision !== "string" || !/^[a-f0-9]{40}$/.test(revision) || typeof hardware !== "string") continue;
      const price = prices.get(hardware);
      const next = { repo, recipe, revision, hardware, engine, ...(price ?? { unavailable: "Price unavailable" }) };
      const prior = result.get(repo);
      if (!prior || (prior.unavailable && !next.unavailable) ||
          (!!prior.unavailable === !!next.unavailable && (prior.rate ?? Infinity) > (price?.rate ?? Infinity))) result.set(repo, next);
    }
  }
  return [...result.values()].sort((a,b) => a.repo.localeCompare(b.repo));
}

export async function hfRecipes(): Promise<HFRecipe[]> {
  return (await recipes()).map(({ recipe, revision, ...row }) => row);
}

function endpointOrigin(value: unknown) {
  if (typeof value !== "string" || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".endpoints.huggingface.cloud") ||
      url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash) return;
  return url.origin;
}

type Parsed = { endpoint: HFEndpoint; route?: Route };
function parse(namespace: string, item: Data): Parsed | undefined {
  const { name } = item;
  const status = object(item.status), compute = object(item.compute), scale = object(compute.scaling);
  const { repository: repo, task, image } = object(item.model);
  const state = string(status.state) ?? "unknown";
  if (typeof name !== "string" || !namePattern.test(name) || !validID(repo)) return;
  const managed = name === endpointName(repo);
  const configured = scale.minReplica === 0 && scale.maxReplica === 1 && scale.scaleToZeroTimeout === 15 &&
    (!Array.isArray(scale.schedule) || !scale.schedule.length);
  const endpoint: HFEndpoint = { name, repo, state, managed, configured, protected: item.type === "private",
    hardware: hardware(compute), created: string(status.createdAt), updated: string(status.updatedAt),
    lastUsed: string(status.lastUsedAt), idle: scale.minReplica === 0 ? Number(scale.scaleToZeroTimeout ?? 15) : undefined };
  const origin = endpointOrigin(status.url);
  if (!origin || (state !== "running" && state !== "scaledToZero") ||
      (managed && (!configured || !endpoint.protected)) ||
      (task && !["text-generation", "conversational", "text2text-generation"].includes(String(task)))) return { endpoint };
  endpoint.modelId = "huggingface:" + namespace + "/" + name;
  return { endpoint, route: {
    id: endpoint.modelId, provider: "huggingface", label: repo, description: name,
    endpointState: state, modelId: repo, source: "dedicated", model: "tgi" in object(image) ? "tgi" : repo,
    url: origin + "/v1", ...(managed && { managed: true }),
  }};
}

export async function listEndpoints(key: string, namespace: string) {
  if (!namespacePattern.test(namespace)) throw new Error("Check the endpoint namespace.");
  const url = new URL(service + "/endpoint/" + namespace);
  url.searchParams.set("limit","100");
  const rows = new Map<string, Parsed>(), seen = new Set<string>();
  while (true) {
    const { items, nextCursor } = await api(url.href, key);
    if (!Array.isArray(items)) throw new Error("No endpoint catalog in the response.");
    for (const item of items) {
      const row = parse(namespace, object(item));
      if (row) rows.set(row.endpoint.name, row);
    }
    if (!nextCursor) break;
    if (typeof nextCursor !== "string" || seen.has(nextCursor) || seen.size >= 50) throw new Error("Incomplete endpoint catalog.");
    seen.add(nextCursor);
    url.searchParams.set("cursor", nextCursor);
  }
  return rows;
}

export type Confirm = (title: string, detail: string, action: string) => Promise<boolean>;
export async function changeEndpoint(key: string, namespace: string, action: HFAction, confirm: Confirm) {
  if (namespace !== action.namespace || !validID(action.repo) || !["deploy","pause","delete","resume"].includes(action.kind))
    throw new Error("Account or model changed. Refresh deployments.");
  const { repo, kind } = action;
  const name = endpointName(repo);
  const url = service + "/endpoint/" + namespace + "/" + name;
  const target = namespace + "/" + name;
  async function check() {
    const rows = await listEndpoints(key, namespace);
    const existing = rows.get(name)?.endpoint;
    if (action.kind === "deploy") {
      if (existing || [...rows.values()].some(row => row.endpoint.repo === repo))
        throw new Error("This model already has an endpoint. Refresh deployments to use it.");
      const plan = (await recipes(namespace, key)).find(r => r.repo === repo);
      if (!plan) throw new Error("This model has no supported Hugging Face deployment recipe.");
      if (plan.unavailable || !plan.rate) throw new Error(plan.unavailable || "Price unavailable.");
      return plan;
    }
    if (!existing?.managed || existing.repo !== repo || action.name !== name ||
        !existing.created || existing.created !== action.created) throw new Error("Endpoint changed. Refresh deployments.");
    if (action.kind === "resume") {
      if (existing.state !== "paused" || !existing.protected) throw new Error("Only a paused private endpoint can resume.");
      const price = (await rates(namespace,key)).get(existing.hardware);
      if (!price?.rate || price.unavailable) throw new Error(price?.unavailable || "Price unavailable.");
      return { ...price, hardware: existing.hardware };
    }
  }
  const plan = await check();
  const label = { deploy: "Deploy", resume: "Resume", pause: "Pause", delete: "Delete" }[kind];
  const detail = [repo, "Hugging Face account: " + namespace, "Endpoint: " + target,
    ...(plan?.rate ? [plan.hardware + " · " + (kind === "deploy" ? "Auto region · " : "") + "Private",
      "Up to " + rateText(plan.rate) + "/hour for one replica. 15 minutes at this rate costs " + rateText(plan.rate/4) + ".",
      "Hugging Face bills for startup and running time, including idle time before sleep. No spending cap.",
      "Sleeps after 15 idle minutes. Sending a message starts billing again."] :
      [kind === "delete" ? "Permanently remove this endpoint. This cannot be undone." : "Stop serving this model until you resume it."])].join("\n\n");
  if (!await confirm(label + " " + repo.split("/").pop() + "?", detail, label)) return;
  if (JSON.stringify(await check()) !== JSON.stringify(plan)) throw new Error("Deployment details or pricing changed. Review again.");
  if (kind === "delete") { await api(url, key, "DELETE"); return name; }
  if (kind === "pause") { await api(url + "/pause", key, "POST"); return name; }
  if (!plan) throw new Error("No approved configuration.");
  if ("recipe" in plan) {
    await api(catalog + "/recipe/" + plan.recipe + "/deploy", key, "POST", { namespace,
      config: { name, type: "private", scaling } });
  } else {
    await api(url + "/resume", key, "POST");
  }
  // Read back the actual endpoint, including any server-side defaults applied on resume.
  const read = async () => parse(namespace, await api(url, key))?.endpoint;
  let actual = await read();
  if (actual?.name === name && actual.repo === repo && actual.protected && actual.hardware === plan.hardware && !actual.configured) {
    await api(url, key, "PUT", { compute: { scaling: { ...scaling, schedule: [] } } });
    actual = await read();
  }
  if (actual?.name !== name || actual.repo !== repo || !actual.protected || !actual.configured || actual.hardware !== plan.hardware)
    throw new PendingChange("Check this endpoint immediately in Hugging Face. The approved hardware, privacy or 15-minute sleep setting could not be verified.");
  return name;
}
