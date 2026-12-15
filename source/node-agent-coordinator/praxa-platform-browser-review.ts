import { redactSandAutoReviewInlineSecrets } from "../shared/sand-auto-review-redact.js";

const unchanged = (value: string) => redactSandAutoReviewInlineSecrets(value) === value;
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const fields = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const text = (value: unknown, maximum = 256, empty = false): value is string =>
  typeof value === "string" && (empty || value.length > 0) && value.length <= maximum && !/[\x00-\x1f\x7f]/u.test(value);

function decoded(value: string): string | undefined {
  for (let count = 0; count < 4; count++) {
    if (/%(?![a-f0-9]{2})/i.test(value)) return;
    let next: string;
    try { next = decodeURIComponent(value); } catch { return; }
    if (next === value) return value;
    value = next;
  }
}

function publicQuery(url: URL): boolean {
  if (!url.search) return true;
  // These are public location, dates and guest counts in Booking's search form.
  // Unknown query parameters are withheld: their values may be credentials.
  if (!["booking.com", "www.booking.com"].includes(url.hostname) || url.pathname !== "/searchresults.html") return false;
  const keys = new Set<string>();
  for (const [key, value] of url.searchParams) {
    if (keys.has(key) || !unchanged(value)) return false;
    keys.add(key);
    if (key === "ss") {
      if (!/^[\p{L}\p{N}][\p{L}\p{N} .,()'’&+-]{0,511}$/u.test(value)) return false;
    } else if (key === "checkin" || key === "checkout") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value) return false;
    } else if (["group_adults", "no_rooms", "group_children"].includes(key)) {
      if (!/^(?:0|[1-9]|[12][0-9]|30)$/.test(value) || value === "0" && key !== "group_children") return false;
    } else return false;
  }
  return keys.size > 0 && keys.size <= 6;
}

function publicUrl(value: unknown): value is string {
  if (!text(value, 8192) || /[\s\\]/u.test(value)) return false;
  const plain = decoded(value);
  if (plain === undefined || !unchanged(plain.replace(/https?:\/\//gi, ""))) return false;
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  return ["https:", "http:"].includes(url.protocol) && !!url.hostname && !url.username && !url.password &&
    !url.hash && !value.includes("#") && publicQuery(url);
}

function actionFields(action: Record<string, unknown>): string[] | undefined {
  if (action.type === "navigate" && publicUrl(action.url)) return ["type", "url"];
  if (action.type === "click" && text(action.snapshotId) && text(action.elementId)) return ["type", "snapshotId", "elementId"];
  if (action.type === "fill" && text(action.snapshotId) && text(action.elementId) && text(action.value, 8000, true)) {
    return ["type", "snapshotId", "elementId", "value"];
  }
  if (action.type === "press" && text(action.snapshotId) && text(action.elementId) &&
    ["Enter", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(String(action.key))) {
    return ["type", "snapshotId", "elementId", "key"];
  }
}

/** Only verified URL fields are exempted from URL preview redaction; the saved JSON is never changed. */
export function reviewablePlatformBrowserArguments(toolName: string, input: unknown): boolean {
  if (!object(input) || !fields(input, ["action", "pageUrl", "element"]) || !object(input.action) ||
    toolName !== `praxa_browser_${String(input.action.type)}`) return false;
  const selected = actionFields(input.action);
  if (!selected || !fields(input.action, selected) ||
    !(input.pageUrl === null || input.pageUrl === "about:blank" || publicUrl(input.pageUrl))) return false;
  let element: Record<string, unknown> | null = null;
  if (input.element !== null) {
    const target = input.element;
    if (!object(target) || !fields(target, ["id", "tag", "role", "text", "type", "href"]) ||
      !text(target.id) || !["tag", "role", "text", "type", "href"].every(key => text(target[key], 8192, true)) ||
      String(target.type).toLowerCase() === "password" || input.action.type === "navigate" ||
      target.id !== input.action.elementId) return false;
    const href = target.href;
    if (href !== "" && !publicUrl(href)) return false;
    element = { ...target, href: "public URL" };
  }
  if (input.action.type !== "navigate" && !element) return false;
  const action = { ...input.action, ...(input.action.type === "navigate" ? { url: "public URL" } : {}) };
  return unchanged(JSON.stringify({ action, pageUrl: "public URL", element }, null, 2));
}
