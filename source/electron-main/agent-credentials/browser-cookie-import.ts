import { credentialOrigin } from "./import-parsers.js";

export const MAX_IMPORTED_COOKIES = 200;
/** Native-only. This object must never cross IPC, enter chat, or be persisted by the desktop. */
export interface ParsedBrowserCookie {
  name: string;
  value: string;
  url: string;
  path: string;
  secure: true;
  httpOnly: boolean;
  sameSite: "Strict" | "Lax" | "None";
  expires?: number;
}
const invalid = () => new Error("This cookie export contains an unsupported or unsafe cookie. Export only cookies for the exact HTTPS website, without partitioned cookies.");
function record(value: unknown): Record<string, unknown> | undefined { return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined; }

/** Validates an explicitly selected export and narrows domain cookies to the reviewed host. */
export function parseBrowserCookieJson(content: string, expectedOrigin: string, nowSeconds = Date.now() / 1000) {
  const origin = credentialOrigin(expectedOrigin);
  if (origin !== expectedOrigin || !Number.isFinite(nowSeconds)) throw new Error("Choose the exact HTTPS website before importing its cookies.");
  let parsed: unknown;
  try { parsed = JSON.parse(content.replace(/^\uFEFF/, "")); } catch { throw new Error("Select a valid browser cookie JSON export."); }
  const values = Array.isArray(parsed) ? parsed : record(parsed)?.cookies;
  if (!Array.isArray(values) || values.length === 0 || values.length > MAX_IMPORTED_COOKIES) throw new Error("Export between 1 and 200 cookies for one HTTPS website.");
  const hostname = new URL(origin).hostname.toLowerCase(), rows: ParsedBrowserCookie[] = [], seen = new Set<string>();
  let expired = 0, narrowedDomainCount = 0;
  try {
    for (const value of values) {
      const row = record(value);
      if (!row || typeof row.name !== "string" || row.name.length > 256 || !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(row.name) || typeof row.value !== "string" || row.value.length > 4096 || /[\u0000-\u0020\u007f-\uffff";,\\]/.test(row.value) || row.secure !== true || typeof row.httpOnly !== "boolean") throw invalid();
      if (row.partitionKey !== undefined || row.partitioned === true || row.sameParty === true || typeof row.firstPartyDomain === "string" && row.firstPartyDomain !== "") throw invalid();
      if (typeof row.domain !== "string" || row.domain.toLowerCase().replace(/^\./, "") !== hostname || /[\s\/@:?#[\]]/.test(row.domain)) throw invalid();
      if (row.url !== undefined && (typeof row.url !== "string" || credentialOrigin(row.url) !== origin)) throw invalid();
      const path = row.path ?? "/";
      if (typeof path !== "string" || !path.startsWith("/") || path.length > 2048 || /[\u0000-\u0020\u007f;?#]/.test(path)) throw invalid();
      const sameSite = row.sameSite === "strict" || row.sameSite === "Strict" ? "Strict" : row.sameSite === "lax" || row.sameSite === "Lax" || row.sameSite === "unspecified" || row.sameSite === undefined ? "Lax" : row.sameSite === "no_restriction" || row.sameSite === "None" ? "None" : undefined;
      if (!sameSite || row.name.startsWith("__Host-") && (path !== "/" || row.hostOnly !== true || row.domain.startsWith("."))) throw invalid();
      const expires = row.expirationDate ?? row.expires;
      if (expires !== undefined && (typeof expires !== "number" || !Number.isFinite(expires) || expires < -1 || expires > 32_503_680_000)) throw invalid();
      if (row.session !== undefined && typeof row.session !== "boolean") throw invalid();
      if (typeof expires === "number" && expires !== -1 && expires <= nowSeconds) { expired++; continue; }
      const key = JSON.stringify([row.name, path]);
      if (seen.has(key)) throw invalid();
      seen.add(key);
      if (row.hostOnly !== true || row.domain.startsWith(".")) narrowedDomainCount++;
      const url = new URL(path, origin);
      if (url.origin !== origin) throw invalid();
      rows.push({ name: row.name, value: row.value, url: url.href, path, secure: true, httpOnly: row.httpOnly, sameSite,
        ...(typeof expires === "number" && expires !== -1 && row.session !== true ? { expires } : {}) });
    }
    if (!rows.length) throw new Error("The cookie export has no unexpired cookies for this website.");
    return { origin, rows, expired, narrowedDomainCount };
  } catch (cause) {
    for (const row of rows) row.value = "";
    // URL parser errors can carry source data; never propagate them.
    if (cause instanceof Error && cause.message === "The cookie export has no unexpired cookies for this website.") throw cause;
    throw invalid();
  }
}
