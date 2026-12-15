export interface ComposerPasteTarget {
  readonly element: HTMLElement;
  readonly isPrimary: boolean;
  focus(): void;
}

interface RegisteredTarget extends ComposerPasteTarget {
  readonly onFocus: () => void;
}

interface RoutingState {
  readonly targets: Map<HTMLElement, RegisteredTarget>;
  active: RegisteredTarget | null;
  readonly onKeyDown: (event: KeyboardEvent) => void;
  readonly onPaste: (event: ClipboardEvent) => void;
}

const routes = new WeakMap<Document, RoutingState>();
const BOUNDARY = '[inert], [hidden], [aria-hidden="true"], [data-composer-paste-boundary]';
const OVERLAY = 'dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

function available(target: RegisteredTarget): boolean {
  return target.element.isConnected && target.element.closest(BOUNDARY) == null;
}

function selected(state: RoutingState): RegisteredTarget | null {
  if (state.active && state.targets.get(state.active.element) === state.active && available(state.active)) return state.active;
  state.active = null;
  let fallback: RegisteredTarget | null = null;
  for (const target of state.targets.values()) {
    if (!available(target)) continue;
    if (target.isPrimary) return target;
    fallback ??= target;
  }
  return fallback;
}

function editingTarget(document: Document, value: EventTarget | null): boolean {
  const HTMLElementClass = document.defaultView?.HTMLElement;
  if (!HTMLElementClass || !(value instanceof HTMLElementClass)) return false;
  return value.isContentEditable || value.matches('input, textarea, select, iframe, webview')
    || value.closest('[contenteditable="true"], [contenteditable=""], [data-composer-paste-boundary]') != null;
}

function blocked(document: Document, event: Event): boolean {
  if (event.defaultPrevented || editingTarget(document, document.activeElement)) return true;
  if (event.composedPath().some(target => editingTarget(document, target))) return true;
  return [...document.querySelectorAll<HTMLElement>(OVERLAY)].some(overlay => overlay.dataset.state !== "closed"
    && overlay.closest('[inert], [hidden], [aria-hidden="true"]') == null && overlay.getClientRects().length > 0);
}

/** Codex VVn/LM routes the complete clipboard to the last active composer,
 * then the primary visible composer. The editor owns parsing and file staging.
 * @evidence Codex 26.930.51102 app-initial-f9b16fbf8fc7.js#char=2485496 */
export function registerComposerPasteTarget(target: ComposerPasteTarget): () => void {
  const document = target.element.ownerDocument;
  let state = routes.get(document);
  if (!state) {
    const targets = new Map<HTMLElement, RegisteredTarget>();
    const created: RoutingState = {
      targets, active: null,
      onKeyDown: event => {
        if (event.isComposing || !(event.metaKey || event.ctrlKey) || event.altKey
          || event.key.toLowerCase() !== "v" || blocked(document, event)) return;
        selected(created)?.focus();
      },
      onPaste: event => {
        if (blocked(document, event) || !event.clipboardData) return;
        const owner = selected(created);
        if (!owner) return;
        const EventClass = document.defaultView?.Event;
        if (!EventClass) return;
        event.preventDefault();
        owner.focus();
        const paste = new EventClass("paste", { bubbles: true, cancelable: true, composed: true });
        Object.defineProperty(paste, "clipboardData", { value: event.clipboardData });
        owner.element.dispatchEvent(paste);
      },
    };
    state = created;
    routes.set(document, state);
    document.addEventListener("keydown", state.onKeyDown, true);
    document.addEventListener("paste", state.onPaste, true);
  }
  const ownerState = state;
  const registration: RegisteredTarget = { ...target, onFocus: () => {
    if (ownerState.targets.get(target.element) === registration && available(registration)) ownerState.active = registration;
  } };
  const previous = state.targets.get(target.element);
  previous && target.element.removeEventListener("focusin", previous.onFocus);
  state.targets.set(target.element, registration);
  target.element.addEventListener("focusin", registration.onFocus);
  if (target.element.contains(document.activeElement)) registration.onFocus();
  return () => {
    target.element.removeEventListener("focusin", registration.onFocus);
    if (ownerState.targets.get(target.element) !== registration) return;
    ownerState.targets.delete(target.element);
    if (ownerState.active === registration) ownerState.active = null;
    if (ownerState.targets.size !== 0) return;
    document.removeEventListener("keydown", ownerState.onKeyDown, true);
    document.removeEventListener("paste", ownerState.onPaste, true);
    routes.delete(document);
  };
}
