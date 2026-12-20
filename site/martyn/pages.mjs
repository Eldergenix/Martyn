import { banner, more, escape, github, latest, icon, guides, callout } from "./shared.mjs";

export const times = [0, 4, 14, 18, 23, 27, 32, 40, 45, 53];
export const timestamp = (second) => "00:" + String(second).padStart(2, "0");

export function tour(t, code, native) {
  return `<section class="tour wrap" id="tour">
    <h2>${t.tourTitle}</h2><p>${t.sample}</p>
    <div class="stage">
      <video controls playsinline preload="none" poster="/tour-panels.png" src="/martyn-tour.mp4" aria-label="${t.video}">
        <track kind="captions" label="${native}" srclang="${code}" src="/martyn/${code}.vtt"${code === "en" ? "" : " default"}>
      </video>
      <nav aria-label="${t.chaptersLabel}">
        ${t.chapters.map(([chapter], i) => `<button data-time="${times[i]}"${i === 0 ? ' aria-current="true"' : ""}><time dir="ltr">${timestamp(times[i])}</time>${chapter}</button>`).join("")}
      </nav>
    </div>
    <div class="tour-meta"><details><summary>${t.transcript}</summary>
      ${t.chapters.map(([, body], i) => `<p><time dir="ltr">${timestamp(times[i])}</time> ${body}</p>`).join("")}
    </details><a href="/martyn-tour.mp4" download>${t.videoDownload} ↓</a></div>
  </section>`;
}

export function downloads(t) {
  const files = [
    ["mac-arm", "macOS", t.silicon, "DMG", "macOS-arm64.dmg"],
    ["mac-x64", "macOS", t.intel, "DMG", "macOS-x64.dmg"],
    ["win", "Windows", t.installer, "EXE", "Windows-x64.exe"],
    ["linux", "Linux", "AppImage", "x64", "Linux-x64.AppImage"],
    ["deb", "Linux", "Debian / Ubuntu", "DEB", "Linux-x64.deb"],
  ];
  return `<section id="download" class="downloads">
    <div class="download-head"><div><h2>${t.other}</h2><p id="platform">${t.desktopOnly}</p></div>
    <a class="pill bright" id="primary" data-label="${t.downloadFor}" href="${latest}">${t.download}</a></div>
    ${files
      .map(
        ([
          key,
          os,
          label,
          ext,
          file,
        ]) => `<a class="file" id="${key}" data-build="${key}" href="${latest}/download/Martyn-${file}">
      <bdi>${os}</bdi><span>${label}</span><small dir="ltr">${ext}</small>${icon("Download")}</a>`,
      )
      .join("")}
    <div class="download-meta"><a href="${latest}">${t.release} ↗</a><a href="${latest}/download/SHA256SUMS.txt">${t.checksums} ↓</a></div>
  </section>`;
}
export function faq(t, code) {
  const extra = [
    [
      "Do I need a separate API key?",
      "You can use an existing Claude Code or Codex sign-in. For an API provider, add your own key in Settings. Provider plans, quotas and usage charges apply separately.",
    ],
    [
      "How do I compare answers?",
      "Choose Council and select two to four models. Review the providers before sending your question. The first model summarizes the answers and peer reviews. You can also switch models within a single conversation.",
    ],
    [
      "Can I read a source while I write?",
      "Open a document beside the chat. You can read PDFs and Word files, filter a CSV or TSV, and keep a checklist in a split pane.",
    ],
    [
      "Which languages does the interface support?",
      "The desktop app has 18 display languages. Choose one in Settings. Arabic and Urdu use right-to-left layouts.",
    ],
  ];
  return `<section class="faq wrap" id="faq"><h2>${t.faq}</h2><div>
    ${[...t.questions, ...(code === "en" ? extra : [])].map(([q, a], i) => `<details${i === 0 ? " open" : ""}><summary><span>0${i + 1}</span>${q}${icon("ChevronDown")}</summary><p>${a}</p></details>`).join("")}
    ${more(t.guide, github + "/blob/main/docs/i18n/README." + code + ".md")}</div></section>`;
}

const stories = [
  [
    "Research",
    "Where did shade make the biggest difference at noon?",
    "Compare a field study with the readings in a CSV, then check the answer in a split pane.",
    "/tour/",
    "tour-panels.png",
  ],
  [
    "Writing",
    "From interview notes to a research brief",
    "Find where two accounts disagree and carry the evidence into a Markdown report.",
    "/guides/reports/",
    "tour-brief.png",
  ],
];
const rows = [
  ["Chat", "Compare answers from several models in one thread", "chat"],
  ["Knowledge vault", "Follow a claim back to its source", "vault"],
  ["Projects", "Keep decisions and next steps beside the work", "projects"],
  ["Providers", "Connect an account, API key or local server", "models"],
  ["Extensions", "Turn a repeated task into a slash command", "extensions"],
  ["Writing", "Review revisions and export a Markdown report", "reports"],
];

export function library(home = false) {
  return `<section class="library ${home ? "preview" : ""}" id="guides">
    <div class="library-head">${home ? "<h2>Guides</h2>" : "<h1>Guides</h1>"}
      <p>${home ? "Explore the tools behind a Martyn research project." : "Practical ways to work with models, notes and documents in Martyn."}</p></div>
    <div class="stories">${stories
      .map(
        ([tag, title, desc, url, img]) => `<a href="${url}">
      <div class="cover"><img loading="lazy" src="/${img}" alt=""></div>
      <small>${tag}</small><h3>${title}</h3><p>${desc}</p><span>${url === "/tour/" ? "Watch" : "Read"}</span></a>`,
      )
      .join("")}</div>
    ${rows
      .slice(0, home ? 5 : rows.length)
      .map(
        ([tag, title, slug]) =>
          `<a class="story" href="/guides/${slug}/"><small>${tag}</small><h3>${title}</h3>${icon("ArrowUpRight", 15)}</a>`,
      )
      .join("")}
  </section>`;
}

const about = {
  title: "About Martyn AI",
  deck: "Martyn is a local-first desktop workspace for AI conversations, linked notes and editable reports. It runs on macOS, Windows and Linux.",
  sections: [
    {
      title: "A question with a source",
      body: "A table says one thing. An interview suggests another. Keep both open as you work through a question, and pull the passages you need into the conversation. The desktop tour follows a field study from its first notes to a short report.",
      steps: [],
    },
    {
      title: "Choose a model for the job",
      body: "Connect Claude Code or Codex with your existing sign-in, supply an API key, or configure a compatible endpoint. Switch models in a conversation to get another perspective. Council collects answers and asks the participants to review each other’s reasoning.",
      steps: [],
    },
    {
      title: "What stays on your computer",
      body: "Martyn keeps your chat history and notes locally. A request to a hosted model can send messages, project memory and included attachments to that provider. Council shares the question and responses with each selected provider. Check the destination and remove sensitive excerpts before sending.",
      steps: [],
    },
    {
      title: "Keep a record you can edit",
      body: "Turn a response into a Markdown draft and compare versions as you revise. Keep the sources beside the draft so you can check a quotation, correct a figure or return to an unresolved question. Export a copy when you’re ready to share it.",
      steps: [],
    },
  ],
};

function article(guide) {
  const isAbout = guide === about;
  return (
    banner(escape(guide.title), isAbout ? more("Watch the tour", "/tour/", true) : "") +
    `<article class="reading ${isAbout ? "about" : ""}">
    ${isAbout ? "<h2>What is Martyn?</h2>" : ""}<p>${escape(guide.deck)}</p>
    <aside class="toc"><nav aria-label="On this page">${guide.sections.map(({ title }, i) => `<a href="#step-${i + 1}">${escape(title)}</a>`).join("")}</nav></aside>
    ${guide.sections
      .map(
        (
          { title, body, steps },
          i,
        ) => `<section id="step-${i + 1}"><h2>${escape(title)}</h2><p>${escape(body)}</p>
      ${steps.length ? `<ol>${steps.map((s) => `<li>${escape(s)}</li>`).join("")}</ol>` : ""}</section>`,
      )
      .join("")}
    <div class="next">${more("All guides", "/guides/")}${more("Download Martyn", "/download/", true)}</div></article>`
  );
}

export function pages(t) {
  const end = callout(
    "Ready to try Martyn?",
    "Available for macOS, Windows and Linux.",
    "Download Martyn",
    "/download/",
  );
  return [
    [
      "download",
      "Download Martyn",
      t.description,
      banner("Download Martyn") +
        downloads(t) +
        `<article class="reading install"><h2>Install on your computer</h2><p>${t.macHelp} Open the matching disk image and drag Martyn to Applications.</p><p>On Windows, run the x64 installer. The unsigned installer may trigger a warning. On Linux, install the Debian package or mark the AppImage as executable and open it.</p><h2>Connect a model</h2><p>Open Settings and choose an existing Claude Code or Codex sign-in, or add your own provider key. Review the selected model before sending your first message.</p>${more("Provider guide", "/guides/models/")}</article>`,
    ],
    [
      "tour",
      "Desktop tour",
      "Follow a sample urban heat study through Martyn in 53 seconds.",
      banner("Desktop tour", more("Watch the tour", "#tour", true)) + tour(t, "en", "English") + end,
    ],
    [
      "guides",
      "Guides",
      "Explore Martyn AI workflows for model comparison, research and writing.",
      library(),
    ],
    [
      "faq",
      t.faq,
      "Find answers about installing Martyn, using providers, importing notes, local storage and export.",
      banner("FAQ") + faq(t, "en") + end,
    ],
    ...[about, ...guides].map((g) => [
      g === about ? "about" : "guides/" + g.slug,
      escape(g.title),
      escape(g.deck),
      article(g),
    ]),
  ];
}
