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

    // Keep the custom-domain Worker's media streaming and byte-range handling.
    const file = await fetch(request);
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
