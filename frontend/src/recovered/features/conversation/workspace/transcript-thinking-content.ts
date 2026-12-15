import MarkdownIt from "markdown-it";

// @evidence installed sites-end-resource-4e42d32ab50d.js#charOffset=234480 (uT)
// @evidence installed app-initial-f9b16fbf8fc7.js#charOffset=6089923 (IJa)
const thinkingMarkdown = new MarkdownIt({ html: false, linkify: false, typographer: false, maxNesting: 32 });

function afterLine(text: string, line: number): number {
  const endings = /\r\n|\r|\n/g;
  for (let index = 0; index < line; index += 1) {
    if (!endings.exec(text)) return text.length;
  }
  return endings.lastIndex;
}

/** Strip the native summary title for display, retaining the authored body. */
export function thinkingBodyText(text: string, unfinished: boolean): string {
  const leading = text.trimStart();
  if (unfinished) {
    const summary = leading.match(/^\*\*([^\n]*?)\*\*/);
    return (summary ? leading.slice(summary[0].length) : leading.startsWith("**") ? "" : leading).trimStart();
  }
  const summary = leading.match(/^\*\*[^\n]*?\*\*\s*/);
  if (summary) return leading.slice(summary[0].length).trim();
  const heading = text.match(/^#{1,3}[ \t]+([^#\\*_[\]`<>&\r\n]+)(?:\r?\n|$)/);
  if (heading?.[1]?.trim()) return text.slice(heading[0].length).trim();
  try {
    const tokens = thinkingMarkdown.parse(text, {});
    const first = tokens[0];
    const range = first?.map;
    const firstAuthoredLine = text.split(/\r\n|\r|\n/).findIndex(line => line.trim().length > 0);
    const inline = tokens[1]?.type === "inline" ? tokens[1].children?.filter(token => token.type !== "text" || token.content.length > 0) : undefined;
    let strongOnly = false;
    if (first?.type === "paragraph_open" && inline?.[0]?.type === "strong_open") {
      let depth = 0;
      strongOnly = inline.every((token, index) => {
        depth += token.nesting;
        return depth > 0 || index === inline.length - 1 && token.type === "strong_close";
      });
    }
    if ((first?.type === "heading_open" || strongOnly) && range != null && range[0] === firstAuthoredLine) return text.slice(afterLine(text, range[1])).trim();
  } catch { /* Keep the original body if its title cannot be parsed. */ }
  return text;
}
