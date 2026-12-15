export type MessageMarkdownLink = {
  label: string;
  destination: string;
  image: boolean;
  /** Absolute index immediately after the complete authored link. */
  end: number;
};

const maxLinkNesting = 32;
const markdownEscape = /^[!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~]$/u;

function skipSpace(text: string, start: number): number {
  let index = start;
  while (text[index] === " " || text[index] === "\t") index += 1;
  return index;
}

function titleEnd(text: string, start: number): number | null {
  const quote = text[start];
  if (quote !== '"' && quote !== "'") return null;
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] === "\r" || text[index] === "\n") return null;
    if (text[index] === "\\" && markdownEscape.test(text[index + 1] ?? "")) {
      index += 1;
      continue;
    }
    if (text[index] === quote) return index + 1;
  }
  return null;
}

/** Read syntax only; the caller owns destination permissions and navigation. */
export function readMessageMarkdownLink(text: string, start: number): MessageMarkdownLink | null {
  if (!Number.isSafeInteger(start) || start < 0 || start >= text.length) return null;
  const image = text[start] === "!" && text[start + 1] === "[";
  const labelStart = image ? start + 2 : start + 1;
  if ((!image && text[start] !== "[") || labelStart > text.length) return null;
  let precedingEscapes = 0;
  for (let index = start - 1; text[index] === "\\"; index -= 1) precedingEscapes += 1;
  if (precedingEscapes % 2 === 1) return null;

  let index = labelStart;
  let labelDepth = 1;
  for (; index < text.length; index += 1) {
    const character = text[index];
    if (character === "\r" || character === "\n") return null;
    if (character === "\\" && markdownEscape.test(text[index + 1] ?? "")) {
      index += 1;
      continue;
    }
    if (character === "[") {
      labelDepth += 1;
      if (labelDepth > maxLinkNesting) return null;
    } else if (character === "]") {
      labelDepth -= 1;
      if (labelDepth === 0) break;
    }
  }
  if (labelDepth !== 0 || text[index + 1] !== "(") return null;
  const label = text.slice(labelStart, index);
  const openingEnd = index + 2;
  index = skipSpace(text, openingEnd);

  // A separated quoted title may accompany an empty destination.
  if (index > openingEnd && (text[index] === '"' || text[index] === "'")) {
    const title = titleEnd(text, index);
    if (title == null) return null;
    const closing = skipSpace(text, title);
    return text[closing] === ")" ? { label, destination: "", image, end: closing + 1 } : null;
  }

  let destination = "";
  if (text[index] === "<") {
    index += 1;
    let closed = false;
    for (; index < text.length; index += 1) {
      const character = text[index]!;
      if (character.charCodeAt(0) < 32 || character === "<") return null;
      if (character === "\\" && markdownEscape.test(text[index + 1] ?? "")) {
        destination += text[index + 1];
        index += 1;
      } else if (character === ">") {
        index += 1;
        closed = true;
        break;
      } else {
        destination += character;
      }
    }
    if (!closed) return null;
  } else {
    let depth = 0;
    for (; index < text.length; index += 1) {
      const character = text[index]!;
      if (character === " " || character === "\t" || character === ")" && depth === 0) break;
      if (character === "<" || character === ">" || character.charCodeAt(0) < 32) return null;
      if (character === "\\" && markdownEscape.test(text[index + 1] ?? "")) {
        destination += text[index + 1];
        index += 1;
        continue;
      }
      if (character === "(") {
        depth += 1;
        if (depth > maxLinkNesting) return null;
      } else if (character === ")") {
        depth -= 1;
      }
      destination += character;
    }
    if (depth !== 0) return null;
  }

  const destinationEnd = index;
  index = skipSpace(text, index);
  if (text[index] !== ")") {
    if (index === destinationEnd) return null;
    const title = titleEnd(text, index);
    if (title == null) return null;
    index = skipSpace(text, title);
  }
  return text[index] === ")" ? { label, destination, image, end: index + 1 } : null;
}

/** Sentence punctuation is outside a bare URL; balanced URL brackets stay. */
export function trimMessageAutolink(raw: string): string {
  const depths = { ")": 0, "]": 0, "}": 0 };
  const openers: Record<string, keyof typeof depths> = { "(": ")", "[": "]", "{": "}" };
  const unmatched = new Set<number>();
  for (let index = 0; index < raw.length; index += 1) {
    const character = raw[index]!;
    const closing = openers[character];
    if (closing != null) {
      depths[closing] += 1;
    } else if (character === ")" || character === "]" || character === "}") {
      if (depths[character] > 0) depths[character] -= 1;
      else unmatched.add(index);
    }
  }
  let end = raw.length;
  while (end > 0 && (/[.,!?;:]/u.test(raw[end - 1]!) || unmatched.has(end - 1))) end -= 1;
  return raw.slice(0, end);
}
