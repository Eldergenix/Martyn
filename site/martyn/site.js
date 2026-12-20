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
let current;
function expand(group) {
  current = group;
  for (const item of groups) {
    item.querySelector("button").setAttribute("aria-expanded", String(item === group));
    item.querySelector(".mega").hidden = item !== group;
  }
  scrim.hidden = !desktop.matches || !group;
}
function closeNav() {
  expand(null);
  menu.setAttribute("aria-expanded", "false");
}
menu.addEventListener("click", () => {
  if (menu.getAttribute("aria-expanded") === "true") closeNav();
  else menu.setAttribute("aria-expanded", "true");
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
header.addEventListener("pointerleave", () => {
  if (desktop.matches) expand(null);
});
header.querySelectorAll("nav>a,.brand").forEach((a) =>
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

function steps(selector, change) {
  const buttons = [...document.querySelectorAll(selector)];
  buttons.forEach((button, i) => {
    const select = () => {
      buttons.forEach((b) => b.setAttribute("aria-pressed", String(button === b)));
      change(button, i);
    };
    button.addEventListener("click", select);
    button.addEventListener("focus", select);
    button.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "mouse") select();
    });
  });
}
steps(".council button", (b, i) => (b.closest(".council").dataset.step = i));
steps(
  ".pipeline button",
  (b) => (document.querySelector(".pipeline output").textContent = b.dataset.detail),
);
// The walkthrough cycles until the reader chooses a step.
const pipeline = document.querySelector(".pipeline");
if (pipeline && !matchMedia("(prefers-reduced-motion:reduce)").matches) {
  const buttons = [...pipeline.querySelectorAll("button")];
  let index = 1,
    timer;
  const observer = new IntersectionObserver(([entry]) => {
    clearInterval(timer);
    if (entry.isIntersecting)
      timer = setInterval(() => {
        index = (index + 1) % buttons.length;
        buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === index)));
        pipeline.querySelector("output").textContent = buttons[index].dataset.detail;
      }, 2600);
  });
  observer.observe(pipeline);
  function stop() {
    clearInterval(timer);
    observer.disconnect();
  }
  pipeline.addEventListener("focusin", stop, { once: true });
  pipeline.addEventListener("pointerover", (e) => {
    if (e.target.closest("button")) stop();
  });
}
const previews = document.querySelector(".previews");
if (previews) {
  const dots = [...document.querySelectorAll(".pager button")];
  dots.forEach((b, i) =>
    b.addEventListener("click", () =>
      previews.scrollTo({
        left: i * previews.clientWidth,
        behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "instant" : "smooth",
      }),
    ),
  );
  previews.addEventListener("scroll", () =>
    dots.forEach((b, i) =>
      b.setAttribute("aria-pressed", String(i === Math.round(previews.scrollLeft / previews.clientWidth))),
    ),
  );
}
