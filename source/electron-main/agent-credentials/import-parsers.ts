export const MAX_IMPORTED_HISTORY = 100_000;
export const MAX_IMPORTED_PASSWORDS = 10_000;
export type ParsedHistory = { title: string; url: string; visitedAtMs?: number };
export type ParsedPassword = { origin: string; username: string; password: string; label: string };

export function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, max) : "";
}
function object(value: unknown): Record<string, unknown> | undefined {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
export function credentialOrigin(value: unknown): string {
  if (typeof value !== "string" || value.length > 4096) throw new Error("Choose an HTTPS account origin for autofill.");
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Choose an HTTPS account origin for autofill."); }
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Password autofill requires an HTTPS website without embedded credentials.");
  return url.origin;
}
function historyUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return undefined;
    // URL query/fragment often contains sign-in tokens; history search never exposes them.
    url.search = ""; url.hash = "";
    return url.href.slice(0, 4096);
  } catch { return undefined; }
}
function time(value: unknown, unit: "ms" | "us" = "ms"): number | undefined {
  const numeric = typeof value === "number" ? value : typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
  const result = Number.isFinite(numeric) ? numeric / (unit === "us" ? 1000 : 1) : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(result) && result >= 0 && result <= 32_503_680_000_000 ? result : undefined;
}
export function parseHistoryJson(content: string): { rows: ParsedHistory[]; skipped: number } {
  let parsed: unknown;
  try { parsed = JSON.parse(content.replace(/^\uFEFF/, "")); } catch { throw new Error("Choose a Google Takeout or browser history JSON export."); }
  const container = object(parsed);
  const values = Array.isArray(parsed) ? parsed : container?.BrowserHistory ?? container?.history ?? container?.browser_history;
  if (!Array.isArray(values)) throw new Error("This JSON is not a supported Google Takeout or browser history export.");
  if (values.length > MAX_IMPORTED_HISTORY) throw new Error("This history export is too large. Export a shorter time range (up to 100,000 entries).");
  const rows: ParsedHistory[] = [], seen = new Set<string>();
  let skipped = 0;
  for (const value of values) {
    const row = object(value);
    const url = historyUrl(row?.url ?? row?.titleUrl);
    if (!url) { skipped++; continue; }
    const title = text(row?.title, 1000).trim() || new URL(url).hostname;
    const visitedAtMs = row?.time_usec != null ? time(row.time_usec, "us") : time(row?.time ?? row?.last_visit_time ?? row?.visitTime ?? row?.timestamp);
    const key = JSON.stringify([url, visitedAtMs ?? ""]);
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);
    rows.push({ title, url, ...(visitedAtMs === undefined ? {} : { visitedAtMs }) });
  }
  if (rows.length === 0) throw new Error("This export contains no supported HTTP or HTTPS browsing history.");
  return { rows, skipped };
}
/** RFC 4180 fields; bounded at import before parsing and never evaluated as formulas. */
function parseCsv(content: string): string[][] {
  const result: string[][] = [];
  let row: string[] = [], field = "", quoted = false, closed = false;
  const pushField = () => { row.push(field); field = ""; closed = false; if (row.length > 100) throw new Error("This password CSV has too many columns."); };
  const pushRow = () => { pushField(); if (row.some(item => item !== "")) result.push(row); row = []; if (result.length > MAX_IMPORTED_PASSWORDS + 1) throw new Error("Import up to 10,000 passwords at a time."); };
  for (let index = 0; index < content.length; index++) {
    const char = content[index]!;
    if (quoted) {
      if (char === '"') {
        if (content[index + 1] === '"') { field += '"'; index++; } else { quoted = false; closed = true; }
      } else field += char;
    } else if (char === '"' && field.length === 0 && !closed) quoted = true;
    else if (char === ",") pushField();
    else if (char === "\r" || char === "\n") { if (char === "\r" && content[index + 1] === "\n") index++; pushRow(); }
    else { if (closed) throw new Error("This password CSV contains an invalid quoted field."); field += char; }
    if (field.length > 32_768) throw new Error("A password CSV field exceeds the import limit.");
  }
  if (quoted) throw new Error("This password CSV contains an unfinished quoted field.");
  if (field.length || row.length) pushRow();
  return result;
}
export function parsePasswordCsv(content: string): { rows: ParsedPassword[]; skipped: number } {
  const [header, ...entries] = parseCsv(content.replace(/^\uFEFF/, ""));
  if (!header) throw new Error("Choose a password CSV exported from Chrome, Safari, or the Passwords app.");
  const headers = header.map(value => value.trim().toLowerCase());
  const indexOf = (...names: string[]) => headers.findIndex(value => names.includes(value));
  const urlIndex = indexOf("url", "website", "origin", "login_uri"), usernameIndex = indexOf("username", "user name", "login", "login_username"), passwordIndex = indexOf("password", "login_password"), labelIndex = indexOf("name", "title");
  if (urlIndex < 0 || usernameIndex < 0 || passwordIndex < 0) throw new Error("Password CSV needs URL (or Website), Username, and Password columns.");
  const rows: ParsedPassword[] = [], seen = new Map<string, number>();
  let skipped = 0;
  for (const entry of entries) {
    let origin: string;
    try { origin = credentialOrigin(entry[urlIndex]); } catch { skipped++; continue; }
    const username = entry[usernameIndex] ?? "", password = entry[passwordIndex] ?? "";
    if (!password || password.length > 16_384 || username.length > 2048 || /[\u0000]/.test(username + password)) { skipped++; continue; }
    const record = { origin, username, password, label: text(entry[labelIndex], 250).trim() || new URL(origin).hostname };
    const key = JSON.stringify([origin, username]), existingIndex = seen.get(key);
    if (existingIndex !== undefined) { rows[existingIndex] = record; skipped++; }
    else { seen.set(key, rows.length); rows.push(record); }
  }
  if (rows.length === 0) throw new Error("No HTTPS accounts with passwords were found in this export.");
  return { rows, skipped };
}
