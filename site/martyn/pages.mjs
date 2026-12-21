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
export const extra = [
  [
    "Do I need a separate API key?",
    "You can use an existing Claude Code or Codex sign-in. For NotHoly, Lysios, Hugging Face or another API provider, add your own key in Settings. Provider plans and charges apply separately.",
  ],
  [
    "Does a pentest start without my approval?",
    "No. Agents can read ARTEX results, but a test starts only after you approve its scope. Sandboxes and desktop sessions also ask first. Test only systems you are authorized to assess.",
  ],
  [
    "How do I validate a finding?",
    "Choose Council and select two to four models. Each reviews the others before the first model writes a synthesis. Retest with ARTEX after the fix lands.",
  ],
  [
    "Which languages does the interface support?",
    "The desktop app has 18 display languages. Choose one in Settings. Arabic and Urdu use right-to-left layouts.",
  ],
];
export function faq(t, code) {
  const search = code === "en"
    ? `<label class="question-filter">${icon("Search", 18)}<input type="search" placeholder="Search questions" aria-label="Search questions" aria-controls="answers"></label>`
    : "";
  return `<section class="faq wrap" id="faq">${search}<h2>${t.faq}</h2><div id="answers">
    ${[...t.questions, ...(code === "en" ? extra : [])].map(([q, a], i) => `<details${i === 0 && !search ? " open" : ""}><summary><span>0${i + 1}</span>${q}${icon("ChevronDown")}</summary><p>${a}</p></details>`).join("")}
    ${search ? '<p hidden role="status">No matching questions. Try a different search.</p>' : ""}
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
      <div class="feature-story"><div class="cover"><img loading="${home ? "lazy" : "eager"}" src="/${img}" alt=""></div>
      <small>${tag}</small><h3>${title}</h3></div><p>${desc}</p><span>${url === "/tour/" ? "Watch" : "Read"}</span></a>`,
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
  deck: "Martyn is a local-first desktop workspace for AI penetration testing, red teaming and model fine-tuning. It runs on macOS, Windows and Linux.",
  sections: [
    {
      title: "Autonomous AI pentesting",
      body: "Install ARTEX in Docker or connect your own server. Run goal or coverage tests, map the attack surface and retest fixes. NotHoly adds CVE, advisory and passive recon lookups. Every test waits for you to approve its scope.",
      steps: [],
    },
    {
      title: "Deploy Hugging Face models",
      body: "Connect Hugging Face to launch a model on an Inference Endpoint that scales to zero when idle, or download a GGUF build from the Hub and run it locally. Sign in to Claude Code or Codex, or add any provider key.",
      steps: [],
    },
    {
      title: "Automated fine-tuning",
      body: "Martyn turns your verified agent runs into training data and fits LoRA adapters while your computer is idle. Each adapter is scored on held-out tasks. Only one that beats the current baseline is promoted, and you can roll back at any time.",
      steps: [],
    },
    {
      title: "Uncensored and private models",
      body: "Use NotHoly, Abliteration, Lysios and Hinoki for security work, or run OBLITERATUS to remove refusals from an open-weight model and verify the result. Keys use your system keychain; chats and findings stay local.",
      steps: [],
    },
  ],
};

function guideHeader(guide) {
  const index = guides.indexOf(guide);
  const next = guides[(index + 1) % guides.length];
  return `<div class="banner guide-header">
    <canvas data-motion="dots" aria-hidden="true"></canvas>
    <div class="guide-meta"><a href="/guides/">Guides</a>Martyn AI</div>
    <h1>${escape(guide.title)}</h1>
    <p>${escape(guide.deck)}</p>
    <div class="article-actions">
      <a href="/tour/">Desktop tour ${icon("ArrowUpRight", 15)}</a>
      <button type="button" data-copy-link aria-label="Copy guide link" title="Copy guide link">${icon("Copy", 14)}${icon("Check", 14)}</button>
      <a href="/guides/${next.slug}/" aria-label="Next guide, ${escape(next.title)}" title="${escape(next.title)}">${icon("ArrowRight", 16)}</a>
      <span role="status"></span>
    </div>
  </div>`;
}

function article(guide) {
  const isAbout = guide === about;
  return (
    (isAbout ? banner(escape(guide.title), more("Watch the tour", "/tour/", true)) : guideHeader(guide)) +
    `<article class="reading ${isAbout ? "about" : "guide"}">
    ${isAbout ? `<h2>What is Martyn?</h2><p>${escape(guide.deck)}</p>` : ""}
    <aside class="toc">${isAbout ? "" : '<div class="ticks" aria-hidden="true">' + "<i></i>".repeat(guide.sections.length) + "</div>"}<nav aria-label="On this page">${guide.sections.map(({ title }, i) => `<a href="#step-${i + 1}"${i ? "" : ' aria-current="location"'}>${escape(title)}</a>`).join("")}</nav></aside>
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
    "Start your first AI pentest",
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
      "Answers about AI pentesting, Hugging Face deployment, automated fine-tuning, uncensored models and privacy.",
        `<div class="banner questions-header"><canvas data-motion="dots" aria-hidden="true"></canvas>
        <h1>FAQ</h1><p>Answers about AI pentesting, Hugging Face deployment, automated fine-tuning, uncensored models and privacy.</p></div>` + faq(t, "en") + end,
    ],
    ...[about, ...guides].map((g) => [
      g === about ? "about" : "guides/" + g.slug,
      escape(g.title),
      escape(g.deck),
      article(g),
    ]),
  ];
}
