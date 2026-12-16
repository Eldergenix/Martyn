import { createElement as h, Fragment } from "react";
import { renderToReadableStream } from "react-server-dom-parcel/server";
import { parseCard, type Chart } from "../../shared/chart.js";

function BarChart({items}: Chart) {
  const max = Math.max(1, ...items.map(m => m.value));
  return h(Fragment, null, items.map((m, key) =>
    h("div", {className:"chartRow", key},
      h("span", null, m.label), h("meter", {"aria-label":m.label, min:0, max, value:m.value}), h("b", null, m.value))));
}

function Metrics({items}: Chart) {
  return h("dl", {className:"metricGrid"}, items.map((m, key) =>
    h("div", {key}, h("dt", null, m.label), h("dd", null, m.value))));
}

// Only the main process produces Flight. This tree has no actions or client module references.
export async function renderChart(block: string) {
  const data = parseCard(block);
  if (!data || data.type === "checklist") throw new Error("Invalid chart.");
  const tree = h("section", {className:"nwGenerated", "aria-label":data.title},
    h("header", null, h("strong", null, data.title)),
    h(data.type === "bars" ? BarChart : Metrics, data));
  return new Response(renderToReadableStream(tree)).text();
}
