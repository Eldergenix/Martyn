import { header, footer, route } from "./shared.mjs";
import { homepage } from "./home.mjs";
import { pages } from "./pages.mjs";
const domain = "https://martyn-ai.com";

export function* documents(t, code, native, dir, locales, mark) {
  const root = route(code);
  const entries = [[root, t.title, t.description, homepage(t, code, native)]];
  if (code === "en") for (const [slug, ...entry] of pages(t)) entries.push(["/" + slug + "/", ...entry]);

  for (const [path, title, description, body] of entries) {
    const titleText = path === root || title.endsWith("Martyn AI") ? title : title + " · Martyn AI";
    const landing = path === root && code === "en";
    yield [
      path.slice(1) + "index.html",
      `<!doctype html>
<html lang="${code}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${titleText}</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#000">
<link rel="canonical" href="${domain}${path}">
${
  path === root
    ? `<link rel="alternate" hreflang="x-default" href="${domain}/">
${locales.map((l) => `<link rel="alternate" hreflang="${l.code}" href="${domain}${route(l.code)}">`).join("\n")}`
    : ""
}
<link rel="icon" href="/nullwright/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/nullwright/apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Martyn AI">
<meta property="og:title" content="${titleText}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${domain}${path}">
<meta property="og:image" content="${domain}/tour-cover.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="preload" as="font" href="/martyn/inter.woff2" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/martyn/style.css">
<script defer src="/martyn/site.js"></script>
<script defer src="/martyn/motion.js"></script>
${landing ? '<link rel="stylesheet" href="/martyn/demos.css"><script defer src="/martyn/demos.js"></script>' : ""}
${code === "en" ? '<link rel="stylesheet" href="/martyn/notes.css"><script defer src="/martyn/notes.js"></script>' : ""}
</head>
<body id="top" class="${path === root ? "home" : "inner"}${code === "en" ? "" : " translated"}">
${mark}${header(t, code, locales)}
<main id="main">${body}</main>
${footer(t, code, locales)}
</body></html>`,
    ];
  }
}
