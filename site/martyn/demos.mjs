import { locales } from "../../frontend/src/bounty/i18n/locales.ts";
import { icon } from "./shared.mjs";

const types = [
  ["Research notes", 74, "#ff72c9"],
  ["Source documents", 51, "#b084ff"],
  ["Chat threads", 42, "#788aff"],
  ["Data tables", 33, "#66c8ef"],
  ["Reports", 29, "#f5a36c"],
];

export function activity() {
  return `<div class="demo-activity" lang="en" dir="ltr" role="group" aria-label="Illustrative research workspace with sample data">
    <div class="demo-card demo-chart">
      <div class="demo-total">
        <span class="demo-count">${types.reduce((sum, [, n]) => sum + n, 0)}</span>
        <span class="demo-change">↑ 8%</span>sample items
      </div>
      <div class="demo-legend" role="group" aria-label="Highlight one item type">
        ${types.map(([name, count, color]) => `<button type="button" style="--dot:${color}" aria-pressed="false"><span>${name}</span><span>${count}</span></button>`).join("")}
      </div>
      <div class="demo-timeline">
        <canvas role="img" aria-label="Sample workspace activity over time by item type"></canvas>
        <div class="demo-tip" hidden></div>
      </div>
    </div>
    <div class="demo-grid">
      <div class="demo-card demo-hours">
        <div class="demo-head">Items by hour
          <div class="demo-select">
            <button class="demo-trigger" type="button" aria-haspopup="menu" aria-controls="demo-periods" aria-expanded="false" aria-label="Period: 30 days"><span>30 days</span>${icon("ChevronDown",12)}</button>
            <div id="demo-periods" class="demo-menu" role="menu" aria-label="Period" hidden>
              ${["24 hours", "7 days", "30 days", "90 days"].map((period, i) => `<button type="button" role="menuitemradio" aria-checked="${i === 2}" tabindex="-1">${period}</button>`).join("")}
            </div>
          </div>
        </div>
        <div class="demo-bars" role="img" aria-label="Sample activity at each hour of the day"></div>
        <div class="demo-axis"><span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span></div>
      </div>
      <div class="demo-card demo-most">
        Most active
        <div class="demo-tabs" role="tablist" aria-label="Group activity by">
          ${["Projects", "Topics", "Tasks", "Formats"].map((tab, i) => `<button type="button" role="tab" aria-selected="${!i}" aria-controls="demo-ranks" tabindex="${i ? -1 : 0}">${tab}</button>`).join("")}
        </div>
        <div class="demo-ranks" id="demo-ranks" role="tabpanel" aria-live="polite"></div>
      </div>
      <div class="demo-card demo-feed">Recent activity<div><ul></ul></div></div>
    </div>
  </div>`;
}

// Example groupings for browsing. The full set of languages is available everywhere.
const regions = [
  ["North America", "en es fr", -101, 38],
  ["South America", "pt-BR es en fr", -60, -18],
  ["Europe", "en fr de es it ru", 12, 50],
  ["Africa", "ar en fr", 17, 4],
  ["West &amp; Central Asia", "ar tr ru en", 48, 34],
  ["South Asia", "hi bn ur en", 80, 23],
  ["East Asia &amp; Pacific", "zh-CN zh-TW ja ko id vi en", 122, 18],
];

export function globe() {
  const list = regions.map(([region, codes]) => codes.split(" ").map(code => locales.find(l => l.code === code)));
  return `<div class="demo-globe" lang="en" dir="ltr" role="group" aria-label="Explore Martyn’s interface languages">
    <div class="demo-map">
      <canvas role="img" aria-label="Globe showing language regions. Drag to rotate or select a region in the list."></canvas>
      <div class="demo-zoom">
        <button type="button" aria-label="Zoom in">+</button>
        <button type="button" aria-label="Zoom out" disabled>−</button>
      </div>
      <div class="demo-tip" hidden></div>
    </div>
    <div class="demo-info">
      <div class="demo-places">
        <div class="demo-select">
          <button type="button" class="demo-trigger" aria-label="Choose region: Worldwide" aria-haspopup="listbox" aria-controls="demo-regions" aria-expanded="false"><span>Worldwide</span>${icon("ChevronDown",17)}</button>
          <div class="demo-menu" hidden>
            <input type="text" role="combobox" aria-label="Find a region or language" aria-autocomplete="list" aria-expanded="true" aria-controls="demo-regions" autocomplete="off" spellcheck="false" placeholder="Search regions or languages">
            <div role="listbox" id="demo-regions" aria-label="Regions">
              ${[["Worldwide", "", -19, 7], ...regions].map(([name,,lon,lat], i) => `<div role="option" id="region-${i}" data-index="${i}" data-lon="${lon}" data-lat="${lat}" aria-selected="${!i}">${name}</div>`).join("")}
            </div>
            <div class="demo-empty" hidden>No matching region</div>
          </div>
        </div>
      </div>
      <div class="demo-stats" aria-live="polite">
        ${["Languages", "Left to right", "Right to left"].map((label, i) => `<div><span>${[locales.length,locales.filter(l => l.dir !== "rtl").length,locales.filter(l => l.dir === "rtl").length][i]}</span><span style="--dot:${["#ff57d4","#ffa372","#fff"][i]}">${label}</span></div>`).join("")}
      </div>
      <div class="demo-choices">
        ${regions.map(([name], i) => `<button type="button">${name}<span>${list[i].map(l => l.name.split(" ")[0]).filter((word, j, all) => all.indexOf(word) === j).join(", ")}</span></button>`).join("")}
      </div>
      ${list.map(group => `<div class="demo-choices" hidden>${group.map(l => `<a href="${l.code === "en" ? "/?lang=en" : "/" + l.code + "/"}" hreflang="${l.code}">${l.name}<span><bdi lang="${l.code}" dir="${l.dir || "ltr"}">${l.native}</bdi></span></a>`).join("")}</div>`).join("")}
    </div>
  </div>`;
}
