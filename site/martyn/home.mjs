import { icon, github, more, callout, links } from "./shared.mjs";
import { library, tour, downloads, faq } from "./pages.mjs";
import { activity, globe } from "./demos.mjs";

const features = [
  ["Chat", "Switch models without losing the conversation"],
  ["Research", "Link your notes and follow sources back to the page"],
  ["Compare", "Read several answers and see where models disagree"],
  ["Write", "Turn a conversation into an editable Markdown report"],
];
function hero(t, en) {
  const cards = en
    ? features
    : [
        [t.chat, t.resumeText],
        [t.vault, t.linkText],
        [t.chapters[2][0], t.chapters[2][1]],
        [t.draft, t.features[2][1]],
      ];
  const urls = en
    ? ["/guides/chat/", "/guides/vault/", "/guides/models/", "/guides/reports/"]
    : ["#chat", "#vault", "#tour", "#writing"];
  const symbols = ["MessageCircle", "Network", "Layers", "NotebookPen"];
  return `<section class="hero">
    <div class="hero-copy">
      <h1>${en ? "Compare AI models and <br>write from your notes" : t.tagline}</h1>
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

function workspace() {
  const tabs = [
    [
      "Open a source",
      "Open a paper or table beside your conversation. Select only the passage you need.",
      "tour-panels.png",
      "/guides/chat/",
    ],
    [
      "Check the draft",
      "Review a report alongside its supporting notes and compare saved versions.",
      "tour-brief.png",
      "/guides/reports/",
    ],
  ];
  return `<section class="workspace" id="vault"><h2>Keep your sources beside your work</h2>
    <div class="previews">${tabs.map(([title, text, img, url]) => `<a href="${url}"><div><img src="/${img}" loading="lazy" alt=""></div><h3>${title}</h3><p>${text}</p></a>`).join("")}</div>
    <div class="pager">${tabs.map(([title], i) => `<button aria-label="${title}" aria-pressed="${!i}"></button>`).join("")}</div></section>`;
}
function workflow() {
  const stages = [
    ["Notes", "Select a passage in your vault."],
    ["Link sources", "Follow backlinks to related observations."],
    ["Compare", "Ask two models to interpret the notes."],
    ["Check", "Compare each figure with the table."],
    ["Draft", "Open the response as a Markdown draft."],
    ["Edit", "Add a citation and flag missing readings."],
    ["Review", "Compare saved versions before sharing."],
    ["Export", "Save a Markdown file on your computer."],
  ];
  return `<section class="flow" id="writing"><h2>From source to finished report</h2><p>Follow a question through Martyn’s desktop workspace.</p>
    <div class="pipeline"><div class="flow-labels"><span>Research</span><span>Comparison</span><span>Writing</span></div><div class="flow-steps">${stages.map(([title, detail], i) => `<button data-detail="${detail}" aria-pressed="${i === 1}">${title}</button>`).join("")}</div>
    <output>${stages[1][1]}</output></div></section>`;
}

function council() {
  const steps = [
    [
      "Ask independently",
      "Send one question to two to four models. Read each answer before comparing them.",
    ],
    [
      "Review the answers",
      "Each model reviews the responses. Look for a point of disagreement and check the source.",
    ],
    [
      "Read the synthesis",
      "The first model draws the reviews together. Keep the original answers for comparison.",
    ],
  ];
  return `<div class="council" data-step="0">
    <div class="orbit" aria-hidden="true"><span>Council</span>${["Ask", "Review", "Synthesize"].map((label) => `<i><b>${label}</b></i>`).join("")}</div>
    <div>${steps.map(([title, desc], i) => `<button aria-pressed="${!i}"><span>0${i + 1}</span><strong>${title}</strong><small>${desc}</small></button>`).join("")}</div></div>`;
}
const providers = {
  claude: "Claude Code",
  codex: "Codex",
  openrouter: "OpenRouter",
  huggingface: "Hugging Face",
  nvidia: "NVIDIA",
  vercel: "Vercel",
  cloudflare: "Cloudflare",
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
    <div class="formats"><h3>Keep the original in view</h3><p>Open the files you already use.</p>
      ${["Documents", "Tables", "Notes"].map((name, i) => `<div>${name}<i></i><span>${["PDF, DOCX", "CSV, TSV", "Markdown"][i]}</span></div>`).join("")}
    </div>
    <div class="platform-grid">
      <div><h3>${icon("Layers")} Providers</h3><p>Sign in or add your own key.</p><div class="chips">${providerLinks()}</div></div>
      <div><h3>${icon("Network")} Knowledge vault</h3><p>Connect ideas across files.</p><strong>[[ ]]</strong> <span>wiki links</span>${["Backlinks", "Obsidian import", "Graph view"].map((n) => `<a href="/guides/vault/">${n}</a>`).join("")}</div>
      <div><h3>${icon("BookOpen")} Panels</h3><p>Work in split panes or separate windows.</p><div class="chips">${["Chat", "PDF", "Table", "Tasks", "Draft", "Graph", "Browser"].map((n) => `<a href="/guides/projects/">${n}</a>`).join("")}</div></div>
      <div><h3>${icon("Sparkles")} Extensions</h3><p>Reuse familiar tools and instructions.</p>${["Commands", "Skills", "Plugins", "MCP resources"].map((n) => `<a href="/guides/extensions/">${n} ↗</a>`).join("")}</div>
    </div></div>`;
}
function closing() {
  return `<section class="constellation">
    <canvas data-motion="clouds" aria-hidden="true"></canvas><h2>One workspace,<br>many ways to work</h2>
    ${[
      ["Field notes", 1],
      ["Drafting", 2],
      ["Model reviews", 4],
      ["Literature", 0],
      ["Checklists", 3],
      ["Workflows", 5],
    ]
      .map(([label, i]) => `<a href="${links[i][2]}">${label}</a>`)
      .join("")}
    </section>
    <section class="partners"><h2>Choose how you connect to AI</h2><div>${providerLinks()}</div></section>
    <section class="stats">
    <div class="panel-head"><div><h2>Built for the desktop</h2><p>Keep chats and notes locally. Choose what you share with model providers.</p>${more("Read the FAQ", "/faq/")}</div>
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
    ${callout("Ready to try Martyn?", "Bring your notes and your favorite models.", "Download Martyn", "/download/")}`;
}

export function homepage(t, code, native) {
  const en = code === "en";
  if (!en)
    return (
      hero(t, false) +
      `<div class="localized wrap"><h2>${t.subtitle}</h2>${t.features.map(([h, p], i) => `<article id="${["chat", "vault", "writing"][i]}"><h3>${h}</h3><p>${p}</p></article>`).join("")}</div>` +
      downloads(t) +
      tour(t, code, native) +
      faq(t, code)
    );
  return (
    hero(t, true) +
    `<figure class="intro"><blockquote>Where did <strong>shade make the biggest difference</strong> at noon across the three study sites?</blockquote>
    <figcaption>Sample project <b>Urban heat study</b> <a href="/tour/">Watch the tour ${icon("ArrowRight", 14)}</a></figcaption></figure>` +
    panel(
      "chat",
      "See how a research project comes together in Martyn",
      "Explore a sample research workspace.",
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
      "Compare answers with Council",
      "Give several models the same question and read their reviews together before you decide what to keep.",
      more("Explore chat", "/guides/chat/", true),
      council(),
    ) +
    panel(
      "models",
      "Bring your models and your files",
      "Use a CLI sign-in, your own API key or a compatible endpoint.",
      more("Model guide", "/guides/models/") + more("Open GitHub", github, true),
      platforms(),
    ) +
    library(true) +
    closing()
  );
}
