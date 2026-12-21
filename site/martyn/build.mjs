// Run with the repository's Node version: node site/martyn/build.mjs
import { build } from "esbuild";
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { locales, direction } from "../../frontend/src/bounty/i18n/locales.ts";
import { documents } from "./page.mjs";
import { escape, flagFile } from "./shared.mjs";
import { times, timestamp } from "./pages.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const out = join(root, "../../.build/martyn-web");
const assets = join(out, "public");
function emit(path, content) {
  const file = join(assets, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

const mark = readFileSync(join(root, "mark.svg"), "utf8");
const errors = {};
const read = (code) => JSON.parse(readFileSync(join(root, "locales", code + ".json"), "utf8"));
const english = read("en");
function translate(value, template, key) {
  if (typeof template === "string") {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      (template.includes("{os}") && !value.includes("{os}"))
    )
      throw new Error("Missing translation or placeholder at " + key);
    return escape(value);
  }
  if (!value || Object.keys(value).length !== Object.keys(template).length)
    throw new Error("Incomplete translation at " + key);
  if (Array.isArray(template)) return template.map((v, i) => translate(value[i], v, key + "." + i));
  return Object.fromEntries(
    Object.entries(template).map(([k, v]) => [k, translate(value[k], v, key + "." + k)]),
  );
}

const pagePaths = [];
for (const { code, native } of locales) {
  const text = translate(read(code), english, code);
  errors[code] = [text.missing, text.home];
  for (const [path, html] of documents(text, code, native, direction(code), locales, mark)) {
    emit(path, html);
    pagePaths.push("/" + path.replace(/index\.html$/, ""));
  }
  const captions = text.chapters.map(
    ([, line], i) => `00:${timestamp(times[i])}.000 --> 00:${timestamp(times[i + 1] - 1)}.950\n${line}`,
  );
  emit("martyn/" + code + ".vtt", "WEBVTT\n\n" + captions.join("\n\n") + "\n");
}

const license = readFileSync(join(root, "icons/LICENSE"), "utf8");
for (const name of ["github.svg", ...locales.map(({ code }) => flagFile(code))]) {
  const svg = readFileSync(join(root, "icons", name), "utf8");
  emit("martyn/icons/" + name, `<!--\n${license}-->\n${svg}`);
}
for (const name of ["style.css", "motion.js", "site.js", "demos.js", "demos.css", "notes.js", "notes.css"])
  copyFileSync(join(root, name), join(assets, "martyn", name));
mkdirSync(join(assets, "nullwright"), { recursive: true });
for (const name of ["favicon.svg", "favicon.png", "apple-touch-icon.png", "og-image.png"])
  copyFileSync(join(root, "brand", name), join(assets, "nullwright", name));
const inter = join(root, "../../node_modules/@fontsource-variable/inter");
copyFileSync(join(inter, "files/inter-latin-wght-normal.woff2"), join(assets, "martyn/inter.woff2"));
copyFileSync(join(inter, "LICENSE"), join(assets, "martyn/Inter-LICENSE.txt"));
for (const name of ["geist-mono.woff2", "Geist-Mono-LICENSE.txt"])
  copyFileSync(join(root, "fonts", name), join(assets, "martyn", name));
mkdirSync(join(assets, "martyn/providers"), { recursive: true });
for (const name of [
  "notholy",
  "abliteration",
  "lysios",
  "hinoki",
  "claude",
  "codex",
  "openrouter",
  "huggingface",
  "nvidia",
  "vercel",
  "cloudflare",
  "baseten",
  "deepinfra",
  "LICENSE-lobe-icons.txt",
]) {
  const file = name.endsWith(".txt") ? name : name + ".svg";
  copyFileSync(join(root, "../assets/providers", file), join(assets, "martyn/providers", file));
}
// Every file the pages reference is emitted here, so a deploy of public/ is complete.
const media = join(root, "../../docs/assets/martyn");
for (const [from, to] of [
  ["tour-brief.png", "tour-brief.png"],
  ["tour-panels.png", "tour-panels.png"],
  ["tour-cover.png", "tour-cover.png"],
  ["martyn-tour-web.mp4", "martyn-tour.mp4"],
])
  copyFileSync(join(media, from), join(assets, to));

const site = "https://martyn-ai.com";
const roots = new Set(locales.map(({ code }) => (code === "en" ? "/" : "/" + code + "/")));
const alternates = [
  `<xhtml:link rel="alternate" hreflang="x-default" href="${site}/"/>`,
  ...locales.map(({ code }) => `<xhtml:link rel="alternate" hreflang="${code}" href="${site}${code === "en" ? "/" : "/" + code + "/"}"/>`),
].join("");
emit(
  "sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${pagePaths.map((path) => `<url><loc>${site}${path}</loc>${roots.has(path) ? alternates : ""}</url>`).join("\n")}
</urlset>
`,
);
emit("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`);
await build({
  entryPoints: [join(root, "worker.mjs")],
  outfile: join(out, "origin.mjs"),
  bundle: true,
  format: "esm",
  define: { ERROR_COPY: JSON.stringify(errors) },
});
console.log("Built", locales.length, "locales in", out);
