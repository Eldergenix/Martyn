// Matching stays in the browser. On macOS even Apple silicon browsers may
// advertise "MacIntel", so only trust an explicit architecture hint.
async function recommend(nav) {
  const ua = nav.userAgent || "";
  const hints = nav.userAgentData;
  const platform = hints?.platform || nav.platform || "";
  if (
    hints?.mobile ||
    /Android|iPhone|iPad|iPod|CrOS|Windows Phone/i.test(ua) ||
    (/Mac/i.test(platform) && nav.maxTouchPoints > 1)
  )
    return {};
  const mac = /Mac/i.test(platform) || /Macintosh/.test(ua);
  const windows = /^Win/i.test(platform) || /Windows NT/.test(ua);
  const linux = /Linux/i.test(platform + " " + ua);
  if (!mac && !windows && !linux) return {};

  let cpu;
  try {
    cpu = await hints?.getHighEntropyValues?.(["architecture", "bitness"]);
  } catch {}
  const arch = cpu?.architecture?.toLowerCase();
  const arm = arch
    ? /^(arm|arm64|aarch64)$/.test(arch)
    : /arm64|aarch64|armv[78]/i.test(platform + " " + ua);
  const x64 = arch
    ? /^(x86|x64|x86_64)$/.test(arch) && cpu.bitness !== "32"
    : !arm && /Win64|WOW64|x64|x86_64|amd64/i.test(platform + " " + ua);
  if (mac) return { os: "macOS", key: arm ? "mac-arm" : x64 ? "mac-x64" : undefined };
  if (!x64 || cpu?.bitness === "32") return {};
  if (windows) return { os: "Windows", key: "win" };
  return { os: "Linux", key: /Ubuntu|Debian/i.test(ua) ? "deb" : "linux" };
}

const menu = document.querySelector(".menu");
const header = document.querySelector("header");
const scrim = document.querySelector(".scrim");
const groups = [...header.querySelectorAll(".nav-group")];
const desktop = matchMedia("(min-width:1024px)");
let current, leaveTimer;
function expand(group) {
  clearTimeout(leaveTimer);
  if (current === group) return;
  current = group;
  for (const item of groups) {
    item.querySelector("button").setAttribute("aria-expanded", String(item === group));
    item.querySelector(".mega").inert = item !== group;
  }
  scrim.classList.toggle("visible", desktop.matches && Boolean(group));
}
function closeNav() {
  expand(null);
  menu.setAttribute("aria-expanded", "false");
  document.querySelector("main").inert = false;
  document.querySelector("footer").inert = false;
}
menu.addEventListener("click", () => {
  if (menu.getAttribute("aria-expanded") === "true") closeNav();
  else {
    menu.setAttribute("aria-expanded", "true");
    document.querySelector("main").inert = true;
    document.querySelector("footer").inert = true;
    document.querySelector(".nav-items").scrollTop = 0;
    expand(groups[2]);
  }
});
for (const group of groups) {
  const button = group.querySelector("button");
  group.addEventListener("pointerenter", (e) => {
    if (desktop.matches && e.pointerType === "mouse") expand(group);
  });
  button.addEventListener("click", (e) => {
    if (desktop.matches && e.detail && button.matches(":hover") && e.pointerType !== "touch") expand(group);
    else expand(current === group ? null : group);
  });
  button.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown") return;
    e.preventDefault();
    expand(group);
    group.querySelector("a").focus();
  });
}
header.addEventListener("pointerenter", () => clearTimeout(leaveTimer));
header.addEventListener("pointerleave", () => {
  if (desktop.matches) leaveTimer = setTimeout(() => expand(null), 120);
});
header.querySelectorAll(".nav-items>a,.head-github,.head-signin,.head-cta,.brand").forEach((a) =>
  a.addEventListener("pointerenter", () => {
    if (desktop.matches) expand(null);
  }),
);
header.addEventListener("click", (e) => {
  if (e.target.closest("a")) closeNav();
});
desktop.addEventListener("change", closeNav);
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const active = document.querySelector(".languages[open]");
  if (active) {
    active.open = false;
    active.querySelector("summary").focus();
  } else if (current) {
    current.querySelector("button").focus();
    expand(null);
  } else if (menu.getAttribute("aria-expanded") === "true") {
    closeNav();
    menu.focus();
  }
});
for (const event of ["pointerdown", "focusin"])
  document.addEventListener(event, (e) => {
    if (!header.contains(e.target)) closeNav();
    else if (desktop.matches && event === "focusin" && !current?.contains(e.target)) expand(null);
    for (const item of document.querySelectorAll(".languages[open]"))
      if (!item.contains(e.target)) item.open = false;
  });
for (const link of document.querySelectorAll("a[hreflang]")) {
  link.addEventListener("click", () => {
    document.cookie = "martyn_lang=" + link.hreflang + "; Path=/; Max-Age=31536000; SameSite=Lax; Secure";
  });
}

const primary = document.querySelector("#primary");
if (primary)
  recommend(navigator).then(({ os, key }) => {
    const file = key && document.querySelector('[data-build="' + key + '"]');
    if (!file) {
      primary.hidden = true;
      return;
    }
    primary.textContent = primary.dataset.label.replace("{os}", os);
    primary.href = file.href;
    file.setAttribute("aria-current", "true");
    document.querySelector("#platform").textContent =
      file.querySelector("span").textContent + " · " + file.querySelector("small").textContent;
  });

const player = document.querySelector("video");
if (player) {
  const chapters = [...document.querySelectorAll("[data-time]")];
  for (const chapter of chapters)
    chapter.addEventListener("click", () => {
      player.currentTime = Number(chapter.dataset.time);
      player.play().catch(() => player.focus());
      if (player.getBoundingClientRect().top < 64) player.scrollIntoView({ block: "center" });
    });
  player.addEventListener("timeupdate", () => {
    const current = chapters.findLast((ch) => Number(ch.dataset.time) <= player.currentTime);
    for (const ch of chapters) {
      if (ch === current) ch.setAttribute("aria-current", "true");
      else ch.removeAttribute("aria-current");
    }
  });
  document
    .querySelector('.banner a[href="#tour"]')
    ?.addEventListener("click", () => player.play().catch(() => player.focus()));
}

// Preserve bookmarks from the single-page tour.
function oldLink() {
  if (location.pathname === "/" && ["#tour", "#faq", "#download"].includes(location.hash))
    location.replace("/" + location.hash.slice(1) + "/" + location.hash);
}
oldLink();
addEventListener("hashchange", oldLink);

// All three sequences pause outside the viewport. Direct input hands
// control to the reader until the next page visit.
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
function cycle(root, duration, advance, media) {
  let timer, visible = false, stopped = false;
  function refresh() {
    clearInterval(timer);
    const playing = visible && !document.hidden && !stopped &&
      !reducedMotion.matches && (!media || media.matches);
    root.classList.toggle("cycling", playing);
    if (playing) timer = setInterval(advance, duration);
  }
  function stop() {
    stopped = true;
    refresh();
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    refresh();
  });
  observer.observe(root);
  reducedMotion.addEventListener("change", refresh);
  media?.addEventListener("change", refresh);
  document.addEventListener("visibilitychange", refresh);
  for (const event of ["focusin", "pointerdown", "wheel"])
    root.addEventListener(event, stop, { once: true, passive: true });
  return stop;
}

function steps(root, selector, duration, change) {
  if (!root) return;
  const buttons = [...root.querySelectorAll(selector)];
  let index = buttons.findIndex((button) => button.getAttribute("aria-pressed") === "true");
  function select(i) {
    index = i;
    buttons.forEach((b, j) => b.setAttribute("aria-pressed", String(i === j)));
    change(root, buttons[i], i);
  }
  const stop = cycle(root, duration, () => select((index + 1) % buttons.length));
  function bind(button, i) {
    const choose = () => {
      stop();
      select(i);
    };
    button.addEventListener("click", choose);
    button.addEventListener("focus", choose);
    button.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "mouse") choose();
    });
  }
  buttons.forEach(bind);
  root.querySelectorAll(".orbit button").forEach(bind);
}
steps(document.querySelector(".council"), ".orbit + div button", 2500,
  (root, button, i) => (root.dataset.step = i));
steps(document.querySelector(".pipeline"), "button", 2600,
  (root, button) => (root.querySelector("output").textContent = button.dataset.detail));

const previews = document.querySelector(".previews");
if (previews) {
  const pager = previews.nextElementSibling;
  const dots = [...pager.querySelectorAll("button")];
  const direction = document.dir === "rtl" ? -1 : 1;
  const index = () => Math.round(Math.abs(previews.scrollLeft) / previews.clientWidth);
  function slide(i) {
    previews.scrollTo({
      left: direction * i * previews.clientWidth,
      behavior: reducedMotion.matches ? "instant" : "smooth",
    });
  }
  cycle(previews.parentElement, 4500, () => slide((index() + 1) % dots.length),
    matchMedia("(max-width: 767px)"));
  dots.forEach((button, i) => button.addEventListener("click", () => slide(i)));
  previews.addEventListener("scroll", () => {
    const current = index();
    dots.forEach((b, i) => b.setAttribute("aria-pressed", String(i === current)));
  });
}

function revealLanguages() {
  if (location.hash === "#language") {
    const picker = document.querySelector("#language details");
    if (picker) picker.open = true;
  }
}
addEventListener("hashchange", revealLanguages);
revealLanguages();

// Keep question text and answers searchable, including collapsed answers.
const search = document.querySelector(".question-filter input");
if (search) {
  const answers = [...document.querySelectorAll("#answers details")];
  search.addEventListener("input", () => {
    const terms = search.value.trim().toLowerCase().split(/\s+/);
    for (const item of answers) {
      const text = item.textContent.toLowerCase();
      item.hidden = !terms.every((term) => text.includes(term));
    }
    document.querySelector("#answers [role=status]").hidden = answers.some((item) => !item.hidden);
  });
}

const copy = document.querySelector("[data-copy-link]");
if (copy) {
  let timer;
  copy.addEventListener("click", async () => {
    clearTimeout(timer);
    const status = copy.parentElement.querySelector("[role=status]");
    try {
      await navigator.clipboard.writeText(document.querySelector("link[rel=canonical]").href);
      copy.classList.add("copied");
      status.textContent = "Link copied";
    } catch {
      status.textContent = "Copy the URL from your address bar.";
    }
    timer = setTimeout(() => {
      copy.classList.remove("copied");
      status.textContent = "";
    }, 2400);
  });
}

const toc = document.querySelector(".toc");
if (toc) {
  const nav = toc.querySelector("nav");
  const links = [...nav.querySelectorAll("a")];
  const sections = links.map((link) => document.querySelector(link.hash));
  const ticks = [...toc.querySelectorAll("i")];
  const article = toc.closest("article");
  let currentSection, pending;
  function update() {
    pending = false;
    const line = window.innerHeight * 0.34;
    const index = Math.max(0, sections.findLastIndex((section) => section.getBoundingClientRect().top <= line));
    toc.classList.toggle("past", article.getBoundingClientRect().bottom < line);
    if (currentSection === index) return;
    currentSection = index;
    links.forEach((link, i) => {
      if (i === index) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
      ticks[i]?.classList.toggle("active", i === index);
    });
    if (!desktop.matches && ticks.length) {
      const link = links[index];
      nav.scrollTo({ left: link.offsetLeft - (nav.clientWidth - link.offsetWidth) / 2 });
    }
  }
  function schedule() {
    if (!pending) requestAnimationFrame(update);
    pending = true;
  }
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", schedule);
  update();
}
