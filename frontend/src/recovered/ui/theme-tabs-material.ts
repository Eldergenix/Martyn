/** The same measured material controller serves React tabs and editor-owned menus. */
export interface ThemeTabsMaterialOptions {
  readonly keyboardNavigation?: boolean;
  readonly preserveFocus?: boolean;
  readonly selectedSurfaceSelector?: string;
}

const TRIGGER = 'button:is([role="tab"],.praxa-tab)';
const SELECTED = ':is([aria-selected="true"],[aria-pressed="true"],[aria-current="page"],[data-tab-selected="true"])';
type Rect = [number, number, number, number];

export function navigateThemeTabs(root: HTMLElement, event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return false;
  const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>(TRIGGER) : null;
  if (!button || button.closest(".praxa-tabs") !== root) return false;
  const tabs = [...root.querySelectorAll<HTMLButtonElement>(TRIGGER)].filter(tab => tab.closest(".praxa-tabs") === root && !tab.disabled && tab.getAttribute("aria-disabled") !== "true" && !tab.closest('[hidden],[inert]'));
  const index = tabs.indexOf(button), vertical = root.getAttribute("aria-orientation") === "vertical", rtl = getComputedStyle(root).direction === "rtl";
  const forward = vertical ? "ArrowDown" : rtl ? "ArrowLeft" : "ArrowRight";
  const backward = vertical ? "ArrowUp" : rtl ? "ArrowRight" : "ArrowLeft";
  const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : event.key === forward ? (index + 1) % tabs.length : event.key === backward ? (index - 1 + tabs.length) % tabs.length : -1;
  if (next < 0 || !tabs[next]) return false;
  event.preventDefault(); tabs[next].click(); tabs[next].focus({ preventScroll: true }); return true;
}

export function mountThemeTabsMaterial(root: HTMLElement, options: ThemeTabsMaterialOptions = {}): () => void {
  root.classList.add("praxa-tabs");
  const indicator = document.createElement("span");
  indicator.className = "praxa-tabs__indicator";
  indicator.setAttribute("aria-hidden", "true");
  indicator.hidden = true;
  root.append(indicator);
  let current: Rect | null = null;
  let target: Rect | null = null;
  let velocity: Rect = [0, 0, 0, 0];
  let frame = 0;
  let previousTime = 0;
  let immediate = false;
  let disposed = false;
  const observed = new Set<Element>();

  const paint = () => {
    if (!current) return;
    indicator.style.transform = `translate3d(${current[0]}px,${current[1]}px,0)`;
    indicator.style.width = `${Math.max(0, current[2])}px`;
    indicator.style.height = `${Math.max(0, current[3])}px`;
  };
  const snap = () => {
    cancelAnimationFrame(frame); frame = 0;
    current = target && [...target]; velocity = [0, 0, 0, 0]; paint();
  };
  const move = (now: number) => {
    if (!current || !target || disposed) { frame = 0; return; }
    if (getComputedStyle(root).getPropertyValue("--praxa-tabs-motion").trim() === "0") { snap(); return; }
    // Damped spring from the reference: one small overshoot, about .6s to settle.
    // Keep velocity on retarget, so rapid selections do not restart the motion.
    const elapsed = Math.min((now - previousTime) / 1000, 1 / 30);
    previousTime = now;
    const steps = Math.max(1, Math.ceil(elapsed / (1 / 120)));
    const dt = elapsed / steps;
    for (let step = 0; step < steps; step++) for (let i = 0; i < 4; i++) {
      velocity[i] += ((target[i] - current[i]) * 529 - velocity[i] * 35.4) * dt;
      current[i] += velocity[i] * dt;
    }
    paint();
    if (current.every((value, i) => Math.abs(value - target![i]) < .02 && Math.abs(velocity[i]) < .1)) snap();
    else frame = requestAnimationFrame(move);
  };
  const measure = () => {
    if (disposed) return;
    if (indicator.parentElement !== root) root.append(indicator);
    const triggers = [...root.querySelectorAll<HTMLButtonElement>(TRIGGER)].filter(button => button.closest(".praxa-tabs") === root);
    for (const node of observed) if (!triggers.includes(node as HTMLButtonElement)) { resize.unobserve(node); observed.delete(node); }
    for (const button of triggers) if (!observed.has(button)) { resize.observe(button); observed.add(button); }
    const active = triggers.find(button => button.matches(SELECTED));
    if (!options.preserveFocus) for (const button of triggers) if (button.getAttribute("role") === "tab") button.tabIndex = button === active ? 0 : -1;
    const surface = options.selectedSurfaceSelector ? active?.closest<HTMLElement>(options.selectedSurfaceSelector) : active;
    if (!surface || !root.getClientRects().length || !surface.getClientRects().length) {
      if (!indicator.hidden) indicator.hidden = true;
      target = null; current = null; cancelAnimationFrame(frame); frame = 0; return;
    }
    const base = root.getBoundingClientRect(), rect = surface.getBoundingClientRect();
    const next: Rect = [rect.left - base.left + root.scrollLeft - root.clientLeft, rect.top - base.top + root.scrollTop - root.clientTop, rect.width, rect.height];
    const changed = !target || next.some((value, i) => Math.abs(value - target![i]) > .01);
    if (indicator.hidden) indicator.hidden = false;
    if (!changed) return;
    if (current && !frame) velocity = next.map((value, i) => (value - current![i]) * 13.5) as Rect;
    target = next;
    if (!current || immediate || getComputedStyle(root).getPropertyValue("--praxa-tabs-motion").trim() === "0") { snap(); return; }
    if (!frame) { previousTime = performance.now(); frame = requestAnimationFrame(move); }
  };
  const resize = new ResizeObserver(measure);
  resize.observe(root);
  const observer = new MutationObserver(records => { if (records.some(record => record.target !== indicator)) measure(); });
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-selected", "aria-pressed", "aria-current", "data-tab-selected", "hidden", "disabled"] });
  const keyCapture = () => { immediate = true; snap(); };
  const pointer = () => { immediate = false; };
  const navigate = (event: KeyboardEvent) => {
    if (options.keyboardNavigation !== false && !options.preserveFocus) navigateThemeTabs(root, event);
  };
  root.addEventListener("keydown", keyCapture, true);
  root.addEventListener("keydown", navigate);
  root.addEventListener("pointerdown", pointer, true);
  document.fonts.addEventListener("loadingdone", measure);
  measure();
  return () => {
    disposed = true; cancelAnimationFrame(frame); resize.disconnect(); observer.disconnect();
    root.removeEventListener("keydown", keyCapture, true); root.removeEventListener("keydown", navigate); root.removeEventListener("pointerdown", pointer, true);
    document.fonts.removeEventListener("loadingdone", measure); indicator.remove();
  };
}
