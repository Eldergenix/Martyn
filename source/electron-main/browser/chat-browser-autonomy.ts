import type { ChatBrowserAction, ChatBrowserElement } from "../../shared/chat-browser.js";

/** Collected by the fixed native controller, never accepted from a tool caller. */
export interface ChatBrowserControl {
  readonly role: string;
  readonly inputType: string;
  readonly fieldName: string;
  readonly autocomplete: string;
  readonly href: string;
  readonly context: string;
  readonly editable: boolean;
  readonly submit: boolean;
  readonly search: boolean;
  readonly disclosure: boolean;
}

const consequential = /\b(?:pay|payment|purchase|buy|checkout|order|book|reserve|transfer|withdraw|donate|subscribe|unsubscribe|send|submit|publish|post|delete|remove|erase|purge|destroy|install|uninstall|authorize|grant|revoke|unlink|permission|permissions|credential|credentials|password|security|share|invite|connect|disconnect|sign|signup|signin|login|logout|agreement|contract|waiver|terms)\b|\b(?:accept|agree|allow|approve|confirm)\b|close[\s_-]*account/i;
const sensitiveField = /\b(?:ssn|social security|passport|medical|health|diagnosis|credit card|debit card|bank|routing|account number|password|credential|secret|token|authorization)\b|(?:card[_ -]?(?:number|cvc|cvv)|cc[_ -]?(?:number|csc|exp)|api[_ -]?key)/i;
const browsingKeys = new Set(["Tab", "Escape", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End", "PageDown", "PageUp"]);
const words = (value: string) => value.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ");

/** Unknown activations still ask. Routine work needs no additional consent. */
export function chatBrowserApprovalReason(action: ChatBrowserAction, target: ChatBrowserElement, control: ChatBrowserControl | null): string | null {
  if (action.type !== "click" && action.type !== "fill" && action.type !== "press") return null;
  if (control == null) return "The effect of this page control needs confirmation.";
  if (action.type === "press" && browsingKeys.has(action.key)) return null;
  const label = `${target.label} ${target.text}`.replace(/\s+/g, " ").trim();
  const field = words(`${label} ${control.fieldName} ${control.autocomplete} ${control.context}`);
  if (action.type === "fill") return sensitiveField.test(field)
    ? "Entering sensitive information needs confirmation." : null;
  if (control.editable && action.type === "click") return null;
  if (action.type === "press" && control.editable && ["Space", "Backspace", "Delete"].includes(action.key)) {
    return sensitiveField.test(field) ? "Changing sensitive information needs confirmation." : null;
  }
  let href = control.href;
  try { href = decodeURIComponent(href); } catch { /* Use the literal URL if malformed. */ }
  if (consequential.test(`${field} ${words(href)}`)) return "This control may submit, delete, purchase, or change access.";
  if (control.submit && !control.search) return "Submitting this form needs confirmation.";
  if (control.search) return null;
  // Enter on an arbitrary field may send a message or submit a form.
  if (action.type === "press" && control.editable) return "This key may submit the entered information.";
  if (control.href) {
    try {
      const url = new URL(control.href);
      if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) return null;
    } catch { /* An unrecognized link cannot receive automatic consent. */ }
    return "This link needs confirmation before activation.";
  }
  if (control.disclosure || ["tab", "checkbox", "radio", "switch", "combobox", "option"].includes(control.role)
    || ["checkbox", "radio"].includes(control.inputType)) return null;
  if (/^(?:back|next|previous|cancel|close|dismiss|menu|more|show|hide|view|preview|expand|collapse|sort|filter|search|find|open)(?:\s|$)/i.test(label)
    || /^(?:save|update) draft$/i.test(label)) return null;
  return "The effect of this page control needs confirmation.";
}
