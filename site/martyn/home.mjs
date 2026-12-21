import { icon, github, more, callout } from "./shared.mjs";
import { library, tour, downloads, faq } from "./pages.mjs";
import { activity, globe } from "./demos.mjs";

function hero(t, en) {
  const cards = t.features;
  const urls = cards.map((_, i) => (en ? `/about/#step-${i + 1}` : `#step-${i + 1}`));
  const symbols = ["ShieldCheck", "Rocket", "SlidersHorizontal", "Unlock"];
  return `<section class="hero">
    <div class="hero-copy">
      <h1>${en ? "AI penetration testing <br>on models you control" : t.tagline}</h1>
      <a class="pill bright" href="${en ? "/download/" : "#download"}">${t.download}</a>
    </div>
    <div class="band">
      <canvas aria-hidden="true" id="arc"></canvas>
      <div class="rules" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="features">${cards.map(([title, desc], i) => `<a href="${urls[i]}"><h2>${icon(symbols[i], 24)}${title}</h2><p>${desc}</p></a>`).join("")}</div>
      <span class="orb"></span>
    </div>
  </section>`;
}

function panel(id, title, caption, button, inner) {
  return `<section class="panel wrap" id="${id}"><div class="panel-head"><div><h2>${title}</h2><p>${caption}</p></div>${button}</div>${inner}</section>`;
}

function workspace(t) {
  const tabs = t ? [
    [t.resume, t.resumeText, "tour-panels.png", "#tour"],
    [t.draft, t.draftText, "tour-brief.png", "#writing"],
  ] : [
    [
      "Open the evidence",
      "Open a scan log, PDF or table beside the conversation. Select only the lines you need.",
      "tour-panels.png",
      "/guides/chat/",
    ],
    [
      "Check the report",
      "Review a finding beside its supporting notes and compare saved versions.",
      "tour-brief.png",
      "/guides/reports/",
    ],
  ];
  return `<section class="workspace" id="vault"><h2>${t ? t.link : "Keep evidence beside every finding"}</h2>
    <div class="previews">${tabs.map(([title, text, img, url]) => `<a href="${url}"><div><img src="/${img}" loading="lazy" alt=""></div><h3>${title}</h3><p>${text}</p></a>`).join("")}</div>
    <div class="pager">${tabs.map(([title], i) => `<button aria-label="${title}" aria-pressed="${!i}"><span></span></button>`).join("")}</div></section>`;
}
function workflow() {
  const stages = [
    ["Recon", "Look up CVEs and advisories with NotHoly."],
    ["Scope", "Approve the targets before a test starts."],
    ["Pentest", "Run an ARTEX goal or coverage test."],
    ["Validate", "Ask two models to challenge a finding."],
    ["Report", "Open the finding as a Markdown draft."],
    ["Severity", "Add the CWE, impact and proof of concept."],
    ["Retest", "Run ARTEX again after the fix lands."],
    ["Export", "Save an Immunefi or Cantina report."],
  ];
  return `<section class="flow" id="writing"><h2>From recon to a retested fix</h2><p>Follow a finding through Martyn’s AI pentesting workflow.</p>
    <div class="pipeline"><div class="flow-labels"><span>Recon</span><span>Testing</span><span>Reporting</span></div><div class="flow-steps">${stages.map(([title, detail], i) => `<button data-detail="${detail}" aria-pressed="${i === 1}">${title}</button>`).join("")}</div>
    <output>${stages[1][1]}</output></div></section>`;
}

function council() {
  const steps = [
    [
      "Ask independently",
      "Send one finding to two to four models. Read each verdict before comparing them.",
    ],
    [
      "Review the answers",
      "Each model reviews the responses. Look for a disagreement and check the evidence.",
    ],
    [
      "Read the synthesis",
      "The first model draws the reviews together. Keep the original answers for the report.",
    ],
  ];
  return `<div class="council" data-step="0">
    <div class="orbit" aria-hidden="true"><span>Council</span>${["Ask", "Review", "Synthesize"].map((label) => `<i><button type="button" tabindex="-1">${label}</button></i>`).join("")}</div>
    <div>${steps.map(([title, desc], i) => `<button aria-pressed="${!i}"><span>0${i + 1}</span><strong>${title}</strong><small>${desc}</small></button>`).join("")}</div></div>`;
}
const providers = {
  notholy: "NotHoly",
  abliteration: "Abliteration",
  lysios: "Lysios",
  hinoki: "Hinoki",
  huggingface: "Hugging Face",
  claude: "Claude Code",
  codex: "Codex",
  openrouter: "OpenRouter",
  nvidia: "NVIDIA",
  baseten: "Baseten",
  deepinfra: "DeepInfra",
};
const providerLinks = () =>
  Object.entries(providers)
    .map(
      ([img, label]) =>
        `<a href="/guides/models/"><img loading="lazy" src="/martyn/providers/${img}.svg" alt="">${label}</a>`,
    )
    .join("");
function platforms() {
  return `<div class="platform">
    <div class="formats"><h3>Read the evidence in place</h3><p>Open the files you already use.</p>
      ${["Documents", "Tables", "Notes"].map((name, i) => `<div>${name}<i></i><span>${["PDF, DOCX", "CSV, TSV", "Markdown"][i]}</span></div>`).join("")}
    </div>
    <div class="platform-grid">
      <div><h3>${icon("Layers")} Providers</h3><p>Sign in, add a key or deploy.</p><div class="chips">${providerLinks()}</div></div>
      <div><h3>${icon("SlidersHorizontal")} Fine-tuning</h3><p>Train on your verified runs.</p><strong>LoRA</strong> <span>adapters</span>${["Holdout tests", "Auto-promote", "Rollback"].map((n) => `<a href="/about/#step-3">${n}</a>`).join("")}</div>
      <div><h3>${icon("ShieldCheck")} Security tools</h3><p>Test only what you approve.</p><div class="chips">${["ARTEX", "NotHoly recon", "Sandboxes", "Desktop", "Reports"].map((n) => `<a href="/about/#step-1">${n}</a>`).join("")}</div></div>
      <div><h3>${icon("Sparkles")} Extensions</h3><p>Reuse familiar tools and instructions.</p>${["Commands", "Skills", "Plugins", "MCP resources"].map((n) => `<a href="/guides/extensions/">${n} ↗</a>`).join("")}</div>
    </div></div>`;
}
function closing() {
  return `<section class="constellation">
    <canvas data-motion="clouds" aria-hidden="true"></canvas><h2>One workspace,<br>every engagement</h2>
    ${[
      ["Pentesting", 1],
      ["Red teaming", 4],
      ["Fine-tuning", 3],
      ["Bug bounty", 1],
      ["Recon", 1],
      ["Cyber defense", 1],
    ]
      .map(([label, step]) => `<a href="/about/#step-${step}">${label}</a>`)
      .join("")}
    </section>
    <section class="partners"><h2>Frontier, open and uncensored models</h2><div>${providerLinks()}</div></section>
    <section class="stats">
    <div class="panel-head"><div><h2>Your machine, keys and models</h2><p>Keys, findings and notes stay on your machine. Choose what reaches a provider.</p>${more("Read the FAQ", "/faq/")}</div>
      <div class="systems">${["macOS", "Windows", "Linux"].map((os) => `<a href="/download/">${icon(os === "macOS" ? "Apple" : "Monitor", 22)}${os}</a>`).join("")}</div>
    </div>
    <div class="counts">${[
      ["18", "Interface languages"],
      ["2–4", "Models per Council"],
      ["5", "Desktop installers"],
      ["53s", "Product tour"],
    ]
      .map(([value, title]) => `<div><strong>${value}</strong>${title}</div>`)
      .join("")}</div></section>
    ${callout("Start your first AI pentest", "Bring your scope, your keys and your models.", "Download Martyn", "/download/")}`;
}

export function homepage(t, code, native) {
  const en = code === "en";
  if (!en)
    return (
      hero(t, false) +
      `<figure class="intro"><blockquote>${t.tourTitle}</blockquote>
        <figcaption>${t.sample}<a href="#tour">${t.watch} ${icon("ArrowRight", 14)}</a></figcaption></figure>` +
      panel("chat", t.subtitle, t.activityText, more(t.watch, "#tour"), activity()) +
      panel("languages", t.chapters[8][0], t.chapters[8][1], more(t.language, "#language"), globe()) +
      workspace(t) +
      `<section class="localized wrap" id="writing"><h2>${t.workflow}</h2><p>${t.workflowText}</p>
       <div class="local-stages">${t.sections.map(([h, p], i) => `<article id="step-${i + 1}"><h3>${h}</h3><p>${p}</p></article>`).join("")}</div></section>` +
      tour(t, code, native) +
      `<section class="partners"><h2>${t.keys}</h2><div>${providerLinks()}</div></section>` +
      downloads(t) + faq(t, code) +
      callout(t.tagline, t.closing, t.download, "#download")
    );
  return (
    hero(t, true) +
    `<figure class="intro"><blockquote>Which <strong>critical findings are still exploitable</strong> after this week’s fixes to the staging API?</blockquote>
    <figcaption>Sample prompt <b>ARTEX retest</b> <a href="/about/">How it works ${icon("ArrowRight", 14)}</a></figcaption></figure>` +
    panel(
      "chat",
      "Track every engagement in one AI workspace",
      "Explore a sample workspace of notes, chats and reports.",
      more("Explore projects", "/guides/projects/"),
      activity(),
    ) +
    panel(
      "languages",
      "Work in your language",
      "Explore Martyn’s 18 interface languages by region.",
      more("View the tour", "/tour/"),
      globe(),
    ) +
    workspace() +
    workflow() +
    panel(
      "council",
      "Cross-check findings with Council",
      "Give several models the same finding and read their reviews together before you report or dismiss it.",
      more("Explore chat", "/guides/chat/", true),
      council(),
    ) +
    panel(
      "models",
      "Deploy, fine-tune and run any model",
      "Use a CLI sign-in, your own API key, a Hugging Face endpoint or a local model.",
      more("Model guide", "/guides/models/") + more("Open GitHub", github, true),
      platforms(),
    ) +
    library(true) +
    closing()
  );
}
