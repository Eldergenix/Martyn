import { locales } from "../../frontend/src/bounty/i18n/locales.ts";

const types = [
  ["Research notes", 74, "#ff72c9"],
  ["Source documents", 51, "#b084ff"],
  ["Chat threads", 42, "#788aff"],
  ["Data tables", 33, "#66c8ef"],
  ["Reports", 29, "#f5a36c"],
];

export function activity() {
  return `<div class="demo-activity" role="group" aria-label="Illustrative research workspace with sample data">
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
          <label class="demo-select">
            <select aria-label="Activity period">
              <option>24 hours</option><option>7 days</option><option selected>30 days</option><option>90 days</option>
            </select>
          </label>
        </div>
        <div class="demo-bars" role="img" aria-label="Sample activity at each hour of the day"></div>
        <div class="demo-axis"><span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span></div>
      </div>
      <div class="demo-card demo-most">
        Most active
        <div class="demo-tabs" role="group" aria-label="Group activity by">
          ${["Projects", "Topics", "Tasks", "Formats"].map((tab, i) => `<button type="button" aria-pressed="${!i}">${tab}</button>`).join("")}
        </div>
        <div class="demo-ranks" aria-live="polite"></div>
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
  return `<div class="demo-globe" role="group" aria-label="Explore Martyn’s interface languages">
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
        <label class="demo-select"><span>Worldwide</span>
          <select aria-label="Choose region">
            <option value="0" data-lon="-19" data-lat="7">Worldwide</option>
            ${regions.map(([name,,lon,lat], i) => `<option value="${i+1}" data-lon="${lon}" data-lat="${lat}">${name}</option>`).join("")}
          </select>
        </label>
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
