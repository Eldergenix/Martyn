export interface MessageTableClipboardContent {
  readonly text: string;
  readonly html: string;
}

const allowedTags = new Set(["TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD", "CAPTION", "P", "BR", "STRONG", "B", "EM", "I", "S", "DEL", "U", "CODE", "A", "SPAN", "BLOCKQUOTE", "UL", "OL", "LI"]);
const ignoredTags = new Set(["SCRIPT", "STYLE", "SVG", "IMG", "VIDEO", "AUDIO", "IFRAME", "OBJECT", "EMBED", "INPUT", "BUTTON"]);
const referenceAttributes = new Set(["data-type", "data-kind", "data-id", "data-label", "data-sourceagentid", "data-entryid", "data-serverid", "data-providerid", "data-provideridentifier", "data-iconurl", "data-icon-id", "data-icon-url", "data-provenance", "data-href", "data-title", "data-url", "data-pr-number"]);

function clipboardHref(value: string): string | null {
  if (value.length > 32_768 || /[\u0000-\u0020<>]/u.test(value)) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:", "app:", "plugin:", "skill:"].includes(url.protocol) ? value : null;
  } catch { return null; }
}

/** Copy only the safe rendered structure, including opaque reference attrs.
 * Icons, actions, event handlers and other active/resource content are omitted. */
export function messageTableClipboardContent(table: HTMLTableElement, markdownSource?: string): MessageTableClipboardContent {
  const document = table.ownerDocument;
  let remaining = 10_000;
  const copy = (node: Node, depth: number): Node | null => {
    if (--remaining < 0 || depth > 64) throw new Error("Table is too large to copy");
    if (node.nodeType === 3) return document.createTextNode(node.textContent ?? "");
    if (node.nodeType !== 1) return null;
    const element = node as Element;
    if (ignoredTags.has(element.tagName) || element.getAttribute("data-markdown-copy") === "exclude") return null;
    const clone = allowedTags.has(element.tagName) ? document.createElement(element.tagName.toLowerCase()) : document.createDocumentFragment();
    if (clone.nodeType === 1) {
      const target = clone as HTMLElement;
      for (const attribute of element.attributes) {
        if (referenceAttributes.has(attribute.name) || attribute.name === "title") target.setAttribute(attribute.name, attribute.value);
        else if (attribute.name === "dir" && ["auto", "ltr", "rtl"].includes(attribute.value)) target.setAttribute("dir", attribute.value);
        else if (attribute.name === "href" && target.tagName === "A") {
          const href = clipboardHref(attribute.value);
          if (href != null) target.setAttribute("href", href);
        } else if (["colspan", "rowspan"].includes(attribute.name) && ["TH", "TD"].includes(target.tagName)) {
          const span = Number(attribute.value);
          if (Number.isSafeInteger(span) && span > 1 && span <= 100) target.setAttribute(attribute.name, String(span));
        } else if (attribute.name === "scope" && target.tagName === "TH" && ["row", "col"].includes(attribute.value)) target.setAttribute("scope", attribute.value);
        else if (attribute.name === "start" && target.tagName === "OL" && /^\d{1,9}$/u.test(attribute.value)) target.setAttribute("start", attribute.value);
      }
      const alignment = (element as HTMLElement).style?.textAlign || element.getAttribute("align");
      if (["TH", "TD"].includes(target.tagName) && (alignment === "left" || alignment === "center" || alignment === "right")) target.style.textAlign = alignment;
    }
    for (const child of element.childNodes) { const content = copy(child, depth + 1); if (content != null) clone.appendChild(content); }
    return clone;
  };
  const copied = copy(table, 0);
  if (copied == null || copied.nodeType !== 1 || (copied as Element).tagName !== "TABLE") throw new Error("Table is unavailable to copy");
  const clean = copied as HTMLTableElement;
  const cellText = (node: Node): string => {
    if (node.nodeType === 3) return node.textContent ?? "";
    const tag = node.nodeType === 1 ? (node as Element).tagName : "";
    if (tag === "BR") return "\n";
    const content = Array.from(node.childNodes, cellText).join("");
    return ["P", "BLOCKQUOTE", "UL", "OL", "LI"].includes(tag) ? `${content}\n` : content;
  };
  const text = markdownSource ?? Array.from(clean.rows, row => Array.from(row.cells, cell => cellText(cell).replace(/\n$/u, "")).join("\t")).join("\n");
  return { text, html: clean.outerHTML };
}

/** Browser capability/permissions decide whether rich copy is available.
 * Plain text remains an actual clipboard fallback, never a simulated success. */
export async function writeMessageTableClipboard(content: MessageTableClipboardContent): Promise<void> {
  if (typeof navigator === "undefined" || navigator.clipboard == null) throw new Error("Clipboard unavailable");
  const clipboard = navigator.clipboard;
  if (typeof ClipboardItem !== "undefined" && typeof clipboard.write === "function") {
    try {
      await clipboard.write([new ClipboardItem({ "text/plain": new Blob([content.text], { type: "text/plain" }), "text/html": new Blob([content.html], { type: "text/html" }) })]);
      return;
    } catch (error) {
      if (typeof clipboard.writeText !== "function") throw error;
    }
  }
  if (typeof clipboard.writeText !== "function") throw new Error("Clipboard unavailable");
  await clipboard.writeText(content.text);
}
