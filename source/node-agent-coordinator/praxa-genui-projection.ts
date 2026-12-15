import { GenUiSurfaceSchema, type GenUiSurface, type Money } from "@praxa/agent-sdk/contracts";
import { intelligentUiComponentSchema, type IntelligentUiComponent } from "../shared/intelligent-ui.js";

type ComponentInput = Record<string, unknown>;
export type SurfaceResult = { surfaceId: string; revision: number; content: string; surface: GenUiSurface };
const surfaceListSchema = GenUiSurfaceSchema.array().max(20);

function money(value: Money): string {
  const negative = value.amountMinor.startsWith("-"), digits = value.amountMinor.replace(/^-/, "").padStart(value.exponent + 1, "0");
  const amount = value.exponent ? `${digits.slice(0, -value.exponent)}.${digits.slice(-value.exponent)}` : digits;
  return `${negative ? "-" : ""}${amount} ${value.currency}`;
}
function chunks<T>(values: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(values.length / size) }, (_, index) => values.slice(index * size, (index + 1) * size));
}
function cards(title: string, body: string): ComponentInput[] {
  const content = title.length > 240 ? `${title}\n${body}` : body, parts: string[] = [];
  for (let offset = 0; offset < content.length;) {
    let end = Math.min(offset + 2_000, content.length);
    if (end < content.length && /[\uD800-\uDBFF]/u.test(content[end - 1]!)) end--;
    parts.push(content.slice(offset, end)); offset = end;
  }
  return (parts.length ? parts : [""]).map((part, index) => ({ type: "card",
    title: index ? `${title.slice(0, 220)} (continued)` : title.slice(0, 240), body: part }));
}
function table(title: string, columns: string[], rows: string[][]): ComponentInput[] {
  // Ten rows also keeps the largest schema-supported table below the per-record byte limit.
  return chunks(rows, 10).map(part => ({ type: "table", title, columns, rows: part }));
}
function metrics(title: string, items: { label: string; value: string; detail?: string }[]): ComponentInput[] {
  return chunks(items, 12).map(part => ({ type: "metrics", title, items: part }));
}
function state(value: string): string { return value.replace(/_/g, " "); }

function reportComponents(surface: Extract<GenUiSurface, { family: "research" | "shopping" | "places" }>): ComponentInput[] {
  if (surface.family === "research") return [
    ...cards(surface.data.title, [`Status: ${state(surface.data.state)}`, surface.data.summary, ...surface.data.warnings].filter(Boolean).join("\n")),
    ...surface.data.sections.flatMap(section => cards(section.title, section.body)),
  ];
  if (surface.family === "shopping") return [
    ...cards(surface.data.title, [`Status: ${state(surface.data.state)}`, ...surface.data.warnings].join("\n")),
    ...surface.data.products.flatMap(product => [
      ...cards(product.title, [product.description, `Seller: ${product.seller}`, product.priceText ? `Price: ${product.priceText}` : undefined].filter(Boolean).join("\n")),
      ...table(product.title.slice(0, 240), ["Specification", "Value"], product.fields?.map(field => [field.label, field.value]) ?? []),
    ]),
  ];
  if (surface.family === "places") return [
    ...cards(surface.data.query, [`Status: ${state(surface.data.state)}`, surface.data.message].filter(Boolean).join("\n")),
    ...surface.data.places.flatMap(place => cards(place.name, [place.address, place.category, place.description,
      place.rating === undefined ? undefined : `Rating: ${place.rating} / 5`,
      place.distanceMeters === undefined ? undefined : `Distance: ${place.distanceMeters} m`,
      place.isOpen === undefined ? undefined : place.isOpen ? "Open" : "Closed", place.hoursLabel, ...(place.tips ?? [])].filter(Boolean).join("\n"))),
  ];
  return [];
}

function documentComponents(surface: Extract<GenUiSurface, { family: "plan_task" | "finance" | "pdf" }>): ComponentInput[] {
  if (surface.family === "plan_task") return [
    ...cards(surface.data.title, [`Status: ${state(surface.data.state)}`, surface.data.summary].filter(Boolean).join("\n")),
    ...table("Steps", ["Step", "Status", "Result"], surface.data.steps.map(step => [step.label, state(step.state), step.result?.slice(0, 500) ?? ""])),
    ...surface.data.steps.filter(step => step.result && step.result.length > 500).flatMap(step => cards(step.label, step.result!)),
  ];
  if (surface.family === "pdf") return [
    ...cards(surface.data.title, [`Status: ${state(surface.data.state)}`, `Pages: ${surface.data.pageCount}`, ...surface.data.limitations].join("\n")),
    ...table("Document fields", ["Field", "Value", "Required", "Uncertain"], surface.data.fields.map(field => [
      field.label, field.value === undefined ? "Not provided" : String(field.value).slice(0, 500), field.required ? "Yes" : "No", field.uncertain ? "Yes" : "No",
    ])),
    ...surface.data.fields.filter(field => typeof field.value === "string" && field.value.length > 500).flatMap(field => cards(field.label, String(field.value))),
  ];
  return [
    ...cards("Finance import", [surface.data.totalTransactions === undefined ? undefined : `Transactions: ${surface.data.totalTransactions}`,
      surface.data.importErrorCount === undefined ? undefined : `Import errors: ${surface.data.importErrorCount}`].filter(Boolean).join("\n")),
    ...metrics("Totals", surface.data.totals.map(total => ({ label: total.label, value: money(total.amount) }))),
    ...table("Transactions", ["Date", "Description", "Amount", "Category", "Uncertain"], surface.data.transactions.map(item => [
      item.date, item.description, money(item.amount), item.category, item.categoryUncertain ? "Yes" : "No",
    ])),
    ...table("Import errors", ["Row", "Reason"], surface.data.importErrors.map(error => [String(error.row), error.reason])),
  ];
}

function eventComponents(surface: Extract<GenUiSurface, { family: "email" | "flight" | "reservation" | "listing" | "calendar" }>): ComponentInput[] {
  if (surface.family === "email") return cards(surface.data.subject || "Email", [
    `Status: ${state(surface.data.state)}`, surface.data.from ? `From: ${surface.data.from.name ?? surface.data.from.address}` : undefined,
    `To: ${surface.data.to.map(item => item.name ? `${item.name} (${item.address})` : item.address).join(", ")}`,
    surface.data.bodyText, surface.data.attachmentIds.length ? `Attachments: ${surface.data.attachmentIds.length}` : undefined,
  ].filter(Boolean).join("\n"));
  if (surface.family === "flight") return [
    ...cards("Flight", [`Status: ${state(surface.data.state)}`, surface.data.mode ? `Mode: ${surface.data.mode}` : undefined,
      `Total: ${money(surface.data.total)}`, surface.data.fareTerms, surface.data.expiresAt ? `Offer expires: ${surface.data.expiresAt}` : undefined].filter(Boolean).join("\n")),
    ...table("Flight segments", ["Route", "Departure", "Arrival", "Flight"], surface.data.segments.map(segment => [
      `${segment.origin} → ${segment.destination}`, `${segment.departure}${segment.departureTimeZone ? ` (${segment.departureTimeZone})` : ""}`,
      `${segment.arrival}${segment.arrivalTimeZone ? ` (${segment.arrivalTimeZone})` : ""}`, `${segment.carrier} ${segment.flightNumber}`,
    ])),
  ];
  if (surface.family === "reservation") return cards(surface.data.venue, [
    `Status: ${state(surface.data.state)}`, `Provider: ${surface.data.provider}`, `Time: ${surface.data.startsAt} (${surface.data.timeZone})`,
    `Party size: ${surface.data.partySize}`, surface.data.total ? `Total: ${money(surface.data.total)}` : undefined, surface.data.terms,
  ].filter(Boolean).join("\n"));
  if (surface.family === "listing") return cards(surface.data.title, [
    `Status: ${state(surface.data.state)}`, surface.data.location, `Stay: ${surface.data.checkIn} to ${surface.data.checkOut}`,
    `Guests: ${surface.data.guests}`, surface.data.total ? `Total: ${money(surface.data.total)}` : undefined, surface.data.terms,
  ].filter(Boolean).join("\n"));
  return cards(surface.data.title, [
    `Status: ${state(surface.data.state)}`, `${surface.data.allDay ? "All-day event" : "Time"}: ${surface.data.startsAt} to ${surface.data.endsAt} (${surface.data.timeZone})`,
    surface.data.location, surface.data.description,
    surface.data.attendees.length ? `Attendees: ${surface.data.attendees.map(item => item.name ? `${item.name} (${item.address})` : item.address).join(", ")}` : undefined,
  ].filter(Boolean).join("\n"));
}

function components(surface: GenUiSurface): ComponentInput[] {
  switch (surface.family) {
    case "research": case "shopping": case "places": return reportComponents(surface);
    case "plan_task": case "finance": case "pdf": return documentComponents(surface);
    case "email": case "flight": case "reservation": case "listing": case "calendar": return eventComponents(surface);
    // Approval decisions and browser ownership retain their existing authenticated UI owners.
    case "approval": case "browser_takeover": return [];
  }
}
function markdown(value: string): string { return value.replace(/[\r\n]/g, " ").replace(/[\\`*_\[\]<>]/g, "\\$&"); }
function sources(surface: GenUiSurface): string {
  const links = new Map<string, string>();
  const add = (url: string, label: string) => { if (!links.has(url)) links.set(url, markdown(label)); };
  for (const source of surface.sources) if (source.kind === "url") add(source.url, source.label ?? "Source");
  if (surface.family === "research") for (const section of surface.data.sections) for (const url of section.sourceUrls) add(url, section.title);
  if (surface.family === "shopping") for (const product of surface.data.products) add(product.url, product.title);
  const linkText = [...links].map(([url, label]) => `[${label}](${url.replace(/[\s()<>]/g, character => encodeURIComponent(character))})`);
  const labels = surface.sources.flatMap(source => source.kind !== "url" && source.label ? [markdown(source.label)] : []);
  return [...linkText, ...labels].length ? `Sources: ${[...linkText, ...labels].join(", ")}` : "";
}
function serialize(values: IntelligentUiComponent[]): string {
  // Separate bounded blocks preserve long provider results without enlarging the shared protocol limits.
  const blocks: string[] = []; let records: string[] = [], length = 0;
  for (const value of values) {
    const record = JSON.stringify(value);
    if (records.length >= 24 || length + record.length + 1 > 131_072) { blocks.push(records.join("\n")); records = []; length = 0; }
    records.push(record); length += record.length + 1;
  }
  if (records.length) blocks.push(records.join("\n"));
  return blocks.map(block => `\`\`\`praxa-ui\n${block}\n\`\`\``).join("\n\n");
}

/** Project authenticated, governed public surfaces; no action reference ever becomes a renderer instruction. */
export function projectPraxaGenUi(value: unknown): SurfaceResult[] {
  if (!Array.isArray(value) || value.length > 20) return [];
  try { if (JSON.stringify(value).length > 1_048_576) return []; } catch { return []; }
  const parsed = surfaceListSchema.safeParse(value);
  if (!parsed.success || new Set(parsed.data.map(surface => surface.surfaceId)).size !== parsed.data.length) return [];
  return parsed.data.flatMap(surface => {
    // These families have existing authenticated approval and live-browser owners.
    if (surface.family === "approval" || surface.family === "browser_takeover") return [];
    const rendered = components(surface).map((component, index) => intelligentUiComponentSchema.safeParse({ ...component, id: `native_${index}` }));
    const values = rendered.flatMap(result => result.success ? [result.data] : []);
    const legacyCompatible = rendered.length > 0 && rendered.every(result => result.success) &&
      values.every(component => JSON.stringify(component).length <= 16_384);
    // Preserve provider identity, source timestamps, artifacts and domain fields directly.
    // A valid canonical result must not disappear because the legacy visual catalog is smaller.
    const content = [legacyCompatible ? serialize(values) : `Recorded ${state(surface.family)} result`, sources(surface)].filter(Boolean).join("\n\n");
    return [{ surfaceId: surface.surfaceId, revision: surface.revision, content, surface }];
  });
}
