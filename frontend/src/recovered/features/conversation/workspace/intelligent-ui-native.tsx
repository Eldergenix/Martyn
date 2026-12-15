import { ThemeTab, ThemeTabs } from "../../../ui/theme-tabs";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { GenUiSurfaceSchema, type GenUiActionReference, type GenUiArtifactReference, type GenUiSourceReference, type GenUiSurface, type NativePlace } from "@praxa/agent-sdk/contracts";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { useIntelligentUiDraft, type IntelligentUiStateScope } from "./intelligent-ui-state";
import "./intelligent-ui-native.css";

export interface IntelligentUiNativeProps {
  surface: GenUiSurface;
  stateScope?: IntelligentUiStateScope;
  onOpenArtifact?: (artifact: GenUiArtifactReference, surface: GenUiSurface) => void | Promise<void>;
  onOpenExternal?: (url: string) => void;
  onAction?: (action: GenUiActionReference, surface: GenUiSurface) => Promise<{ status: string; operationId?: string }>;
}
type SurfaceOf<F extends GenUiSurface["family"]> = Extract<GenUiSurface, { family: F }>;
const label = (value: string) => value.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/^./, first => first.toUpperCase());
function timestamp(value: string) { const date = new Date(value); return Number.isNaN(date.valueOf()) ? value : date.toLocaleString(); }
function sourceName(url: string) { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "Source"; } }
function safeUrl(url: string) { try { const parsed = new URL(url); return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null; } catch { return null; } }
// This only names local display choices, never an action identity or security grant.
function choiceSignature(value: string) {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < value.length; index++) hash = BigInt.asUintN(64, (hash ^ BigInt(value.charCodeAt(index))) * 0x100000001b3n);
  return hash.toString(16).padStart(16, "0");
}

function SourceLink({ url, children, onOpenExternal }: { url: string; children?: ReactNode; onOpenExternal?: (url: string) => void }) {
  const href = safeUrl(url);
  return href ? <a href={href} target="_blank" rel="noreferrer noopener" onClick={onOpenExternal ? event => { event.preventDefault(); onOpenExternal(href); } : undefined}>{children ?? sourceName(href)}</a> : <span>{children ?? "Source unavailable"}</span>;
}
function SourceReference({ source, onOpenExternal }: { source: GenUiSourceReference; onOpenExternal?: (url: string) => void }) {
  return <li>{source.kind === "url" ? <SourceLink url={source.url} onOpenExternal={onOpenExternal}>{source.label ?? sourceName(source.url)}</SourceLink> : <span>{source.label ?? label(source.kind)} <span className="sand-native-ui__identity">{source.kind === "resource" ? source.resourceId : source.operationId}</span></span>}
    <small>{source.kind === "url" ? "Retrieved" : "Observed"} <time dateTime={source.kind === "url" ? source.retrievedAt : source.observedAt}>{timestamp(source.kind === "url" ? source.retrievedAt : source.observedAt)}</time>{source.kind === "resource" ? ` · Revision ${source.revision}` : ""}</small></li>;
}
function SurfaceSources({ surface, onOpenExternal }: Pick<IntelligentUiNativeProps, "surface" | "onOpenExternal">) {
  return <details className="sand-native-ui__sources"><summary>Sources ({surface.sources.length})</summary><ul>{surface.sources.map((source, index) => <SourceReference key={`${source.kind}-${index}`} source={source} onOpenExternal={onOpenExternal} />)}</ul></details>;
}
function useExpiry(expiresAt?: string) {
  const deadline = expiresAt ? Date.parse(expiresAt) : NaN;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    if (!Number.isFinite(deadline) || deadline <= Date.now()) return;
    let timer: number;
    const schedule = () => { timer = window.setTimeout(() => { setNow(Date.now()); if (deadline > Date.now()) schedule(); }, Math.min(deadline - Date.now() + 1, 2_147_483_647)); };
    schedule();
    return () => window.clearTimeout(timer);
  }, [deadline]);
  return Number.isFinite(deadline) && deadline <= now;
}
function Status({ surface }: { surface: GenUiSurface }) {
  const data = surface.data;
  const recorded = "state" in data ? data.state : undefined;
  const expiresAt = "expiresAt" in data ? data.expiresAt : undefined;
  const expired = useExpiry(expiresAt);
  const loading = recorded === "pending" || recorded === "running";
  const attention = recorded === "failed" || recorded === "outcome_unknown" || recorded === "permission_required" || recorded === "location_unavailable" || recorded === "unsupported";
  return <div className="sand-native-ui__status" data-attention={attention || expired || undefined} role={loading || attention || expired ? "status" : undefined}>
    {recorded ? <span>{label(recorded)}</span> : null}{loading && !expired ? <span className="sand-native-ui__spinner" aria-hidden="true" /> : null}
    {expired ? <span>{loading ? "Recorded deadline passed; awaiting an updated result" : "Recorded result expired"}</span> : null}
    {"observedAt" in data && data.observedAt ? <span>Observed <time dateTime={data.observedAt}>{timestamp(data.observedAt)}</time></span> : null}
    {expiresAt ? <span>{expired ? "Expired" : "Expires"} <time dateTime={expiresAt}>{timestamp(expiresAt)}</time></span> : null}
    <span>Revision {surface.revision}</span>
  </div>;
}
function Warnings({ warnings }: { warnings: readonly string[] }) { return warnings.length ? <ul className="sand-native-ui__warnings" role="status">{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul> : null; }

/** Equal-scale geographic coordinates, wrapping across the antimeridian. No map tiles or inferred roads. */
export function projectNativePlaceCoordinates(places: readonly Pick<NativePlace, "id" | "latitude" | "longitude">[]) {
  if (!places.length) return [];
  const anchor = places[0]!.longitude;
  const latCenter = places.reduce((sum, place) => sum + place.latitude, 0) / places.length;
  const longitudeScale = Math.max(.05, Math.cos(latCenter * Math.PI / 180));
  const coordinates = places.map(place => ({ ...place, geoX: (anchor + ((place.longitude - anchor + 540) % 360) - 180) * longitudeScale }));
  const left = Math.min(...coordinates.map(place => place.geoX)), right = Math.max(...coordinates.map(place => place.geoX));
  const bottom = Math.min(...coordinates.map(place => place.latitude)), top = Math.max(...coordinates.map(place => place.latitude));
  const scale = Math.min(400 / Math.max(.02, right - left), 180 / Math.max(.02, top - bottom));
  return coordinates.map(place => ({ id: place.id, x: 240 + (place.geoX - (left + right) / 2) * scale, y: 130 - (place.latitude - (bottom + top) / 2) * scale }));
}
function Places({ surface, onOpenExternal, stateScope }: { surface: SurfaceOf<"places">; onOpenExternal?: (url: string) => void; stateScope?: IntelligentUiStateScope }) {
  const places = surface.data.places;
  const idsSignature = JSON.stringify(places.map(place => place.id)), signature = choiceSignature(idsSignature);
  const options = places.map((_, index) => `place_${signature}_${index}`);
  const draft = useIntelligentUiDraft(stateScope ? { ...stateScope, componentId: `${surface.surfaceId}:places`, schemaSignature: idsSignature } : undefined,
    { selected: { type: "choice", options: options.length ? options : ["no_place"] } });
  const selectedIndex = options.indexOf(String(draft.values.selected ?? options[0]));
  const selectedId = places[Math.max(0, selectedIndex)]?.id;
  const setSelectedId = (id: string) => { const index = places.findIndex(place => place.id === id); if (index !== -1) draft.setValue("selected", options[index]!); };
  const selected = places.find(place => place.id === selectedId) ?? places[0];
  const coordinates = useMemo(() => projectNativePlaceCoordinates(places), [places]);
  const instance = useId();
  if (!places.length) return <p className="sand-native-ui__empty" role="status">{surface.data.message ?? (surface.data.state === "pending" ? "Looking up places…" : surface.data.state === "empty" ? "No recorded places match this search." : label(surface.data.state))}</p>;
  return <>{surface.data.message ? <p>{surface.data.message}</p> : null}<div className="sand-native-ui__places">
    <div className="sand-native-ui__map-column"><div className="sand-native-ui__map" aria-label="Geographic coordinate map">
      <svg viewBox="0 0 480 260" aria-hidden="true"><path className="sand-native-ui__map-grid" d="M80 0V260 M160 0V260 M240 0V260 M320 0V260 M400 0V260 M0 65H480 M0 130H480 M0 195H480" /><text x="463" y="20" className="sand-native-ui__north">N ↑</text></svg>
      {coordinates.map((point, index) => <SandButton size="sm" shape="pill" variant="secondary" key={point.id} className="sand-native-ui__marker" style={{ left: `${point.x / 480 * 100}%`, top: `${point.y / 260 * 100}%` }} aria-label={`Select ${places[index]!.name}`} aria-pressed={selected?.id === point.id} aria-controls={`${instance}-place-detail`} onClick={() => setSelectedId(point.id)}>{index + 1}</SandButton>)}
    </div><small>Coordinates from {label(surface.data.provider)}. Roads and travel routes are not shown.</small></div>
    <ol className="sand-native-ui__place-list">{places.map((place, index) => <li key={place.id}><SandButton size="sm" variant="secondary" className="sand-native-ui__place-choice" aria-pressed={selected?.id === place.id} aria-controls={`${instance}-place-detail`} onClick={() => setSelectedId(place.id)}><span className="sand-native-ui__place-number">{index + 1}</span><span>{place.name}<small>{[place.category, place.distanceMeters === undefined ? undefined : place.distanceMeters < 1000 ? `${Math.round(place.distanceMeters)} m` : `${(place.distanceMeters / 1000).toFixed(1)} km`].filter(Boolean).join(" · ")}</small></span></SandButton></li>)}</ol>
  </div>{selected ? <section className="sand-native-ui__place-detail" id={`${instance}-place-detail`} aria-live="polite" data-place-id={selected.id}><h4>{selected.name}</h4><p>{selected.address}</p><div className="sand-native-ui__inline-meta">{selected.rating === undefined ? null : <span>{selected.rating}/5 rating</span>}{selected.priceLevel ? <span>{"$".repeat(selected.priceLevel)}</span> : null}{selected.isOpen === undefined ? null : <span>{selected.isOpen ? "Open" : "Closed"}</span>}{selected.hoursLabel ? <span>{selected.hoursLabel}</span> : null}</div>
    {selected.description ? <p>{selected.description}</p> : null}{selected.tips?.length ? <ul>{selected.tips.map((tip, index) => <li key={index}>{tip}</li>)}</ul> : null}
    <div className="sand-native-ui__inline-meta">{selected.website ? <SourceLink url={selected.website} onOpenExternal={onOpenExternal}>Website</SourceLink> : null}{selected.phone ? <span>{selected.phone}</span> : null}<span>{selected.latitude.toFixed(5)}, {selected.longitude.toFixed(5)}</span></div>
    {selected.photoUrls?.length ? <details className="sand-native-ui__sources"><summary>Photos ({selected.photoUrls.length})</summary><ul>{selected.photoUrls.map((url, index) => <li key={`${url}-${index}`}><SourceLink url={url} onOpenExternal={onOpenExternal}>Photo {index + 1}</SourceLink></li>)}</ul></details> : null}
  </section> : null}</>;
}
function Research({ surface, onOpenExternal }: { surface: SurfaceOf<"research">; onOpenExternal?: (url: string) => void }) {
  return <>{surface.data.summary ? <p>{surface.data.summary}</p> : null}<Warnings warnings={surface.data.warnings} />{!surface.data.sections.length ? <p className="sand-native-ui__empty">No recorded research sections are available.</p> : null}
    {surface.data.sections.map((section, index) => <section key={`${section.title}-${index}`} className="sand-native-ui__research-section"><h4>{section.title}</h4><p>{section.body}</p><ul className="sand-native-ui__section-citations" aria-label={`Sources for ${section.title}`}>{section.sourceUrls.map((url, sourceIndex) => {
      const reference = surface.sources.find(source => source.kind === "url" && source.url === url);
      return <li key={`${url}-${sourceIndex}`}><SourceLink url={url} onOpenExternal={onOpenExternal}>{reference?.label ?? sourceName(url)}</SourceLink>{reference?.kind === "url" ? <small>Retrieved <time dateTime={reference.retrievedAt}>{timestamp(reference.retrievedAt)}</time></small> : null}</li>;
    })}</ul></section>)}</>;
}
function Tabs({ selected, onSelect, options, panelId }: { selected: string; onSelect: (value: string) => void; options: readonly { id: string; label: string }[]; panelId: string }) {
  return <ThemeTabs role="tablist" aria-label="Result view" className="sand-native-ui__tabs">{options.map((option, index) => <ThemeTab key={option.id} id={`${panelId}-${option.id}`} role="tab" aria-selected={selected === option.id} aria-controls={panelId} tabIndex={selected === option.id ? 0 : -1} onClick={() => onSelect(option.id)} onKeyDown={event => {
    const next = event.key === "ArrowRight" ? (index + 1) % options.length : event.key === "ArrowLeft" ? (index + options.length - 1) % options.length : event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 : undefined;
    if (next !== undefined) { event.preventDefault(); onSelect(options[next]!.id); const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]'); buttons?.[next]?.focus(); }
  }}>{option.label}</ThemeTab>)}</ThemeTabs>;
}
function Shopping({ surface, onOpenExternal, stateScope }: { surface: SurfaceOf<"shopping">; onOpenExternal?: (url: string) => void; stateScope?: IntelligentUiStateScope }) {
  const draft = useIntelligentUiDraft(stateScope ? { ...stateScope, componentId: `${surface.surfaceId}:shopping`, schemaSignature: "native-shopping-view-v1" } : undefined,
    { view: { type: "choice", options: ["compare", "details"] } });
  const view = String(draft.values.view ?? "compare"), setView = (value: string) => draft.setValue("view", value);
  const panelId = useId();
  const products = surface.data.products;
  const fields = [...new Set(products.flatMap(product => product.fields?.map(field => field.label) ?? []))];
  if (!products.length) return <><Warnings warnings={surface.data.warnings} /><p className="sand-native-ui__empty">No recorded products are available.</p></>;
  return <><Warnings warnings={surface.data.warnings} /><Tabs selected={view} onSelect={setView} panelId={panelId} options={[{ id: "compare", label: "Compare" }, { id: "details", label: "Product details" }]} />
    <div role="tabpanel" id={panelId} aria-labelledby={`${panelId}-${view}`} tabIndex={0}>{view === "compare" ? <div className="sand-native-ui__table" role="region" aria-label="Product comparison" tabIndex={0}><table><thead><tr><th scope="col">Product</th>{products.map(product => <th scope="col" key={product.id} data-product-id={product.id}><SourceLink url={product.url} onOpenExternal={onOpenExternal}>{product.title}</SourceLink></th>)}</tr></thead><tbody>
      <tr><th scope="row">Seller</th>{products.map(product => <td key={product.id}>{product.seller}</td>)}</tr><tr><th scope="row">Price</th>{products.map(product => <td key={product.id}>{product.priceText ?? "Not provided"}</td>)}</tr>
      {fields.map(field => <tr key={field}><th scope="row">{field}</th>{products.map(product => <td key={product.id}>{product.fields?.find(item => item.label === field)?.value ?? "Not provided"}</td>)}</tr>)}
      <tr><th scope="row">Observed</th>{products.map(product => <td key={product.id}><time dateTime={product.observedAt}>{timestamp(product.observedAt)}</time></td>)}</tr>
    </tbody></table></div> : <div className="sand-native-ui__products">{products.map(product => <section key={product.id} data-product-id={product.id}><h4><SourceLink url={product.url} onOpenExternal={onOpenExternal}>{product.title}</SourceLink></h4><p>{product.description}</p><div className="sand-native-ui__inline-meta"><span>{product.seller}</span><span>{product.priceText ?? "Price not provided"}</span></div>{product.fields?.length ? <dl>{product.fields.map(field => <div key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl> : null}<small>Observed <time dateTime={product.observedAt}>{timestamp(product.observedAt)}</time></small></section>)}</div>}</div></>;
}
function Pdf({ surface }: { surface: SurfaceOf<"pdf"> }) {
  return <><p>{surface.data.pageCount} {surface.data.pageCount === 1 ? "page" : "pages"}</p><Warnings warnings={surface.data.limitations} />{surface.data.fields.length ? <div className="sand-native-ui__table" role="region" aria-label="Document fields" tabIndex={0}><table><thead><tr><th scope="col">Field</th><th scope="col">Value</th><th scope="col">Status</th></tr></thead><tbody>{surface.data.fields.map(field => <tr key={field.fieldId} data-field-id={field.fieldId}><th scope="row">{field.label}<small>{label(field.kind)}</small></th><td>{field.value === undefined ? "Not provided" : typeof field.value === "boolean" ? field.value ? "Checked" : "Unchecked" : field.value}</td><td>{[field.required ? "Required" : undefined, field.uncertain ? "Needs confirmation" : undefined].filter(Boolean).join(" · ") || "Recorded"}</td></tr>)}</tbody></table></div> : <p className="sand-native-ui__empty">No document fields were recorded.</p>}</>;
}
function CanonicalValue({ value }: { value: unknown }): ReactNode {
  if (value === null || value === undefined) return <span className="sand-native-ui__muted">Not provided</span>;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) return value.length ? <ol className="sand-native-ui__values">{value.map((item, index) => <li key={typeof item === "object" && item && "stepId" in item ? String(item.stepId) : index}><CanonicalValue value={item} /></li>)}</ol> : <span className="sand-native-ui__muted">None recorded</span>;
  if ("amountMinor" in value && "currency" in value && "exponent" in value && typeof value.amountMinor === "string" && typeof value.currency === "string" && typeof value.exponent === "number") {
    const negative = value.amountMinor.startsWith("-"), digits = value.amountMinor.replace(/^-/, "").padStart(value.exponent + 1, "0");
    return `${negative ? "-" : ""}${value.exponent ? `${digits.slice(0, -value.exponent)}.${digits.slice(-value.exponent)}` : digits} ${value.currency}`;
  }
  const entries = Object.entries(value);
  return <dl className="sand-native-ui__fields">{entries.map(([key, item]) => <div key={key}><dt>{label(key)}</dt><dd>{key === "state" && typeof item === "string" ? label(item) : <CanonicalValue value={item} />}</dd></div>)}</dl>;
}
function ArtifactList({ surface, onOpenArtifact }: Pick<IntelligentUiNativeProps, "surface" | "onOpenArtifact">) {
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState<string>();
  const owner = `${surface.surfaceId}:${surface.revision}`, currentOwner = useRef(owner);
  currentOwner.current = owner;
  useEffect(() => { setPending(undefined); setError(undefined); }, [surface.surfaceId, surface.revision]);
  return surface.artifacts.length ? <section className="sand-native-ui__artifacts"><h4>Files</h4><ul>{surface.artifacts.map(artifact => <li key={artifact.artifactId}><div><span>{artifact.name}</span><small>{artifact.mediaType} · {new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(artifact.sizeBytes / 1024)} KB</small></div>{onOpenArtifact ? <SandButton size="sm" shape="pill" variant="secondary" disabled={pending !== undefined} pending={pending === artifact.artifactId} onClick={async () => {
    setPending(artifact.artifactId); setError(undefined); try { await onOpenArtifact(artifact, surface); } catch { if (currentOwner.current === owner) setError(`Could not open ${artifact.name}. Try again.`); } finally { if (currentOwner.current === owner) setPending(undefined); }
  }}>Open</SandButton> : <small>File reference recorded</small>}</li>)}</ul>{error ? <p role="alert">{error}</p> : null}</section> : null;
}
function GovernedActionButton({ action, surface, disabled, pending, onClick }: { action: GenUiActionReference; surface: GenUiSurface; disabled: boolean; pending: boolean; onClick: () => void }) {
  const expired = useExpiry(action.expiresAt);
  const unavailable = expired || action.surfaceRevision !== surface.revision;
  return <SandButton size="sm" shape="pill" variant="secondary" disabled={disabled || unavailable} pending={pending} title={expired ? "This recorded action has expired. Request an updated result." : undefined} onClick={onClick}>{action.label}</SandButton>;
}
function GovernedActions({ surface, onAction }: Pick<IntelligentUiNativeProps, "surface" | "onAction">) {
  const [pending, setPending] = useState<string>();
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();
  const [blocked, setBlocked] = useState<Record<string, boolean>>({});
  const owner = `${surface.surfaceId}:${surface.revision}`;
  const currentOwner = useRef(owner), inFlight = useRef(false);
  currentOwner.current = owner;
  useEffect(() => { setPending(undefined); setFeedback(undefined); setBlocked({}); inFlight.current = false; }, [owner]);
  if (!onAction || !surface.actions.length) return null;
  return <div className="sand-native-ui__actions">{surface.actions.map(action => <GovernedActionButton key={action.actionId} action={action} surface={surface} disabled={pending !== undefined || blocked[action.actionId] === true} pending={pending === action.actionId} onClick={async () => {
    if (inFlight.current || blocked[action.actionId] || action.surfaceRevision !== surface.revision || Date.parse(action.expiresAt) <= Date.now()) return;
    inFlight.current = true; setPending(action.actionId); setFeedback(undefined);
    try {
      const result = await onAction(action, surface);
      if (currentOwner.current !== owner) return;
      // Effectful or unsettled requests wait for a new authoritative surface revision.
      if (!((action.kind === "pdf.open" || action.kind === "email.open") && (result.status === "completed" || result.status === "succeeded"))) setBlocked(current => ({ ...current, [action.actionId]: true }));
      const messages: Record<string, string> = {
        awaiting_approval: "Review the approval request to continue.", pending_approval: "Review the approval request to continue.",
        waiting_for_approval: "Review the approval request to continue.",
        waiting_for_device: "The operation is waiting for the connected device.",
        waiting_for_provider: "The operation is waiting for the provider.",
        needs_reconciliation: "The operation needs a status check before it can continue.",
        outcome_unknown: "The operation outcome is unknown. Check its status before trying again.",
        failed: "The operation reported a failure.", cancelled: "The operation was cancelled.",
        running: "The operation is running.", pending: "The operation is pending.", accepted: "The request was accepted.",
        completed: "The operation reported completion.", succeeded: "The operation reported completion.",
      };
      setFeedback({ message: messages[result.status] ?? `Operation status: ${label(result.status)}`, error: result.status === "failed" });
    } catch {
      if (currentOwner.current === owner) { setBlocked(current => ({ ...current, [action.actionId]: true })); setFeedback({ message: "The action could not be completed. Check the operation status before trying again.", error: true }); }
    } finally {
      if (currentOwner.current === owner) { inFlight.current = false; setPending(undefined); }
    }
  }} />)}{feedback ? <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p> : null}</div>;
}
function surfaceTitle(surface: GenUiSurface) {
  switch (surface.family) {
    case "places": return surface.data.query;
    case "email": return surface.data.subject || "Email";
    case "finance": return "Finance import";
    case "flight": return surface.data.segments.map(segment => `${segment.origin} → ${segment.destination}`).join(" · ");
    case "reservation": return surface.data.venue;
    case "approval": return "Approval";
    default: return surface.data.title;
  }
}

/** Canonical results stay typed and inert. Actions remain with authenticated product owners. */
export function IntelligentUiNative({ surface: suppliedSurface, stateScope, onOpenArtifact, onOpenExternal, onAction }: IntelligentUiNativeProps) {
  const titleId = useId();
  const parsed = useMemo(() => GenUiSurfaceSchema.safeParse(suppliedSurface), [suppliedSurface]);
  if (!parsed.success) return <p className="sand-native-ui__empty" role="status">This recorded result could not be displayed.</p>;
  const surface = parsed.data;
  if (surface.family === "approval" || surface.family === "browser_takeover") return null;
  return <section className="sand-native-ui" data-native-surface={surface.surfaceId} data-native-family={surface.family} aria-labelledby={titleId}><header><h3 id={titleId}>{surfaceTitle(surface)}</h3><Status surface={surface} /></header>
    {surface.family === "places" ? <Places surface={surface} onOpenExternal={onOpenExternal} stateScope={stateScope} /> : surface.family === "research" ? <Research surface={surface} onOpenExternal={onOpenExternal} /> : surface.family === "shopping" ? <Shopping surface={surface} onOpenExternal={onOpenExternal} stateScope={stateScope} /> : surface.family === "pdf" ? <Pdf surface={surface} /> : <CanonicalValue value={surface.data} />}
    <ArtifactList surface={surface} onOpenArtifact={onOpenArtifact} /><GovernedActions surface={surface} onAction={onAction} /><SurfaceSources surface={surface} onOpenExternal={onOpenExternal} />
  </section>;
}
