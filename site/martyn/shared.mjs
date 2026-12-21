import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  Copy,
  Search,
  Download,
  Languages,
  Layers,
  MessageCircle,
  Network,
  NotebookPen,
  Sparkles,
  X,
  Equal,
  Monitor,
  Apple,
  Check,
  BookOpen,
  ShieldCheck,
  Rocket,
  SlidersHorizontal,
  LockOpen,
} from "lucide-react";
import { readFileSync } from "node:fs";

export const github = "https://github.com/Eldergenix/Martyn";
export const app = "https://app.martyn-ai.com/";
export const latest = github + "/releases/latest";
export const route = (code) => (code === "en" ? "/" : "/" + code + "/");
export const escape = (text) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export const guides = JSON.parse(readFileSync(new URL("guides.json", import.meta.url)));
export const countries = {
  en: "us",
  "zh-CN": "cn",
  "zh-TW": "tw",
  hi: "in",
  es: "es",
  fr: "fr",
  ar: "sa",
  bn: "bd",
  "pt-BR": "br",
  ru: "ru",
  ur: "pk",
  id: "id",
  de: "de",
  ja: "jp",
  ko: "kr",
  tr: "tr",
  vi: "vn",
  it: "it",
};
export const flagFile = (code) => `flags/${countries[code]}.svg`;
const icons = {
  Copy,
  Search,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  Download,
  Languages,
  Layers,
  MessageCircle,
  Network,
  NotebookPen,
  Sparkles,
  X,
  Equal,
  Monitor,
  Apple,
  Check,
  BookOpen,
  ShieldCheck,
  Rocket,
  SlidersHorizontal,
  Unlock: LockOpen,
};
export const icon = (name, size = 16) =>
  renderToStaticMarkup(createElement(icons[name], { size, strokeWidth: 1.7, "aria-hidden": true }));
export const more = (text, url, bright = false) =>
  `<a class="pill ${bright ? "bright" : "outline"}" href="${url}">${text} ${icon("ArrowRight", 14)}</a>`;
export const links = [
  ["Chat", "Compare responses in a thread", "/guides/chat/"],
  ["Knowledge vault", "Connect notes and papers", "/guides/vault/"],
  ["Reports", "Draft and export Markdown", "/guides/reports/"],
  ["Projects", "Keep tasks with their sources", "/guides/projects/"],
  ["Models", "Deploy, fine-tune or bring keys", "/guides/models/"],
  ["Extensions", "Skills, plugins and MCP", "/guides/extensions/"],
  ["Desktop tour", "Watch a research project unfold", "/tour/"],
  ["Guides", "Explore the whole workspace", "/guides/"],
  ["About Martyn", "AI pentesting on your machine", "/about/"],
  ["FAQ", "Pentests, models and privacy", "/faq/"],
  ["Downloads", "macOS, Windows and Linux", "/download/"],
  ["Release notes", "What changed in Martyn", latest],
  ["macOS", "", "/download/#mac-arm"],
  ["Windows", "", "/download/#win"],
  ["Linux", "", "/download/#linux"],
  ["Source code", "", github],
];

export const brand = (home) =>
  `<a class="brand" href="${home}" aria-label="Martyn AI"><svg viewBox="-60 -60 120 120" width="22" height="22" fill="currentColor" aria-hidden="true"><use href="#nw-mark"/></svg>Martyn AI</a>`;

export function languages(t, locales, code) {
  return `<details class="languages"><summary>${icon("Languages")}${t.language} ${icon("ChevronDown", 14)}</summary>
  <div>${locales.map((l) => `<a lang="${l.code}" hreflang="${l.code}" href="${l.code === "en" ? "/?lang=en" : route(l.code)}"${code === l.code ? ' aria-current="page"' : ""}><img loading="lazy" src="/martyn/icons/${flagFile(l.code)}" width="18" height="18" alt=""><bdi>${l.native}</bdi></a>`).join("")}</div></details>`;
}

export function header(t, code, locales) {
  const group = (title, id, items) => `<div class="nav-group">
    <button aria-controls="${id}" aria-expanded="false">${title}${icon("ChevronDown", 18)}</button>
    <div class="mega" id="${id}" inert>${items
      .map((i) => {
        const [label, desc, url] = links[i];
        return `<a href="${url}">${label}${url.startsWith("https") ? icon("ArrowUpRight", 13) : ""}<small>${desc}</small></a>`;
      })
      .join("")}</div></div>`;
  const en = code === "en";
  return `<a class="skip" href="#main">${t.skip}</a><header><div class="wrap head">
    ${brand(route(code))}
    <button class="menu" aria-label="Menu" aria-expanded="false" aria-controls="nav">${icon("Equal", 18)}${icon("X", 16)}</button>
    <nav id="nav" aria-label="${t.home}"><div class="nav-items">
      ${
        en
          ? `${group("Product", "product", [0, 1, 2, 3])}${group("Research", "research", [7, 6])}${group("Resources", "resources", [4, 5, 8, 9, 11])}${group("Tour", "walkthrough", [6, 7, 10])}`
          : `<a href="#chat">${t.chat}</a><a href="#vault">${t.vault}</a><a href="#tour">${t.tour}</a><a href="#faq">${t.shortFaq}</a>`
      }
      <div class="mobile-only">${languages(t, locales, code)}</div></div>
      <div class="head-links"><a class="head-github" href="${github}" aria-label="GitHub" title="GitHub"><span aria-hidden="true"></span></a><a class="head-signin" href="${app}">${t.signIn}</a></div>
      <a class="head-cta" href="${en ? "/download/" : "#download"}">${en ? "Download" : t.download}</a>
    </nav></div></header><div class="scrim" aria-hidden="true"></div>`;
}

const notes = readFileSync(new URL("notes.html", import.meta.url), "utf8");
export function footer(t, code, locales) {
  const cols = [
    ["Workspace", 0, 1, 2, 3, 4, 5],
    ["Platform", 10, 11, 12, 13, 14],
    ["Resources", 6, 7, 8, 9, 15],
  ];
  const en = code === "en";
  return `<footer>
    <div class="wrap foot">
      ${brand(route(code))}
      ${en ? cols.map(([title, ...ids]) => `<div><h3>${title}</h3>${ids.map((i) => `<a href="${links[i][2]}">${links[i][0]}</a>`).join("")}</div>`).join("") : ""}
      <div><h3>Martyn</h3><a href="${github}/blob/main/docs/i18n/README.${code}.md">${t.guide}</a>
      <a href="${latest}/download/SHA256SUMS.txt">${t.checksums}</a><a href="/martyn-tour.mp4" download>${t.videoDownload}</a><a href="#top">${t.top}</a><div id="language">${languages(t, locales, code)}</div></div>
    </div>
    ${en ? notes : ""}
    <div class="wrap bottom"><a href="${github}">GitHub</a><a href="${latest}">${t.release}</a><a href="${github}/issues">Issues</a><a href="${route(code)}">Martyn AI</a><span>© ${new Date().getUTCFullYear()} Martyn AI</span></div>
  </footer>`;
}
export const banner = (title, button = "") =>
  `<div class="banner"><canvas data-motion="dots" aria-hidden="true"></canvas><h1>${title}</h1>${button}</div>`;
export const callout = (title, subtitle, cta, url) =>
  `<section class="callout"><canvas data-motion="horizon" aria-hidden="true"></canvas><h2>${title}</h2><p>${subtitle}</p>${more(cta, url, true)}</section>`;
