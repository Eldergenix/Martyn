import MarkdownIt from "markdown-it";

export const renderer = new MarkdownIt({ html: false, linkify: false, breaks: true })
  .disable(["image", "link", "autolink"]);

const normalize = (value: string) => value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

// Check the actual Markdown structure, never a model's assertion of success.
export function documentIssue(text: string, sections: string[]): string | undefined {
  const tokens = renderer.parse(text, {});
  if (tokens[0]?.type !== "heading_open" || tokens[0].tag !== "h1" || !tokens[1]?.content.trim())
    return "The document needs a title at the top.";

  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const filled = new Set<string>();
  let section = "";
  let body = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === "heading_open") {
      const title = tokens[i + 1]?.content ?? "";
      if (token.level === 0 && (token.tag === "h1" || token.tag === "h2"))
        section = token.tag === "h2" ? normalize(title) : "";
      i += 2; // Heading text isn't evidence of a body.
      continue;
    }
    if (token.type === "fence" && token.map) {
      const [start, end] = token.map;
      const last = lines[end - 1]?.trim() ?? "";
      if (end <= start + 1 || last.length < token.markup.length || !last.split("").every(c => c === token.markup[0]))
        return "A code block appears unfinished. Check the end of the document.";
    }
    if (["inline", "fence", "code_block"].includes(token.type) && token.content.trim()) {
      body = true;
      if (section) filled.add(section);
    }
  }
  if (!body) return "The document has a title but no body.";
  const missing = sections.filter(name => !filled.has(normalize(name)));
  if (missing.length) return "Missing or empty sections — " + missing.join(", ") + ".";
}
