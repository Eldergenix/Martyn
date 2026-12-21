import { localeCodes, matchLocale, direction } from "../../frontend/src/bounty/i18n/locales.ts";

function language(request) {
  const saved = request.headers.get("Cookie")?.match(/(?:^|;\s*)martyn_lang=([\w-]+)/)?.[1];
  if (localeCodes.includes(saved)) return saved;
  const preferred = (request.headers.get("Accept-Language") || "").split(",")
    .map(item => {
      const [code, q = "1"] = item.trim().split(/;\s*q=/i);
      return { code, weight: Number(q) };
    }).filter(x => x.weight > 0).sort((a, b) => b.weight - a.weight);
  return matchLocale(preferred.map(x => x.code));
}

// Static Assets returns the complete file even when a media player asks for a
// byte range to seek to a chapter, so answer ranges for the tour video here.
async function video(request, env) {
  const range = request.headers.get("Range");
  const file = await env.ASSETS.fetch(request);
  if (file.status !== 200) return file;
  const headers = new Headers(file.headers);
  headers.set("Accept-Ranges", "bytes");
  const full = () => new Response(request.method === "HEAD" ? null : file.body, { headers });
  if (request.method !== "GET" || !range) return full();
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!match || !(match[1] || match[2])) return full();
  const ifRange = request.headers.get("If-Range");
  if (ifRange && ifRange !== headers.get("ETag") && ifRange !== headers.get("Last-Modified")) return full();

  // The web edition is under 3 MB, so reading it whole for a partial request is cheap.
  const bytes = await file.arrayBuffer();
  const size = bytes.byteLength;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
  headers.set("Content-Range", "bytes " + start + "-" + end + "/" + size);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(bytes.slice(start, end + 1), { status: 206, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== "martyn-ai.com") return new Response(null, { status: 404 });
    if (url.pathname === "/" && ["GET", "HEAD"].includes(request.method)) {
      // Only the root negotiates language. A shared locale URL always wins.
      const query = url.searchParams.get("lang");
      const code = localeCodes.includes(query) ? query : language(request);
      const headers = new Headers({ Vary: "Accept-Language, Cookie", "Cache-Control": "private, no-store" });
      if (code !== "en") {
        url.pathname = "/" + code + "/";
        url.searchParams.delete("lang");
        headers.set("Location", url.href);
        return new Response(null, { status: 302, headers });
      }
      const file = await env.ASSETS.fetch(request);
      const response = new Response(file.body, file);
      headers.forEach((value, key) => response.headers.set(key, value));
      return response;
    }

    if (url.pathname === "/martyn-tour.mp4") return video(request, env);

    // Static assets answer every other existing file before this Worker runs, so
    // anything that reaches this point is missing: serve the localized 404 page.
    const file = await env.ASSETS.fetch(request);
    if (file.status !== 404 || !["GET", "HEAD"].includes(request.method)) return file;
    const prefix = url.pathname.split("/")[1];
    const code = localeCodes.includes(prefix) ? prefix : language(request);
    const [missing, home] = ERROR_COPY[code];
    const path = code === "en" ? "/?lang=en" : "/" + code + "/";
    const html = `<!doctype html><html lang="${code}" dir="${direction(code)}">
      <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>${missing} · Martyn</title><link rel="stylesheet" href="/martyn/style.css">
      <main class="missing"><h1>${missing}</h1><a href="${path}">${home} ↗</a></main></html>`;
    return new Response(request.method === "HEAD" ? null : html, {
      status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  },
};
