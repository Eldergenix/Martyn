import type { Note } from "./store";

const key = (s: string) => s.normalize("NFC").trim().toLowerCase().replace(/\.(md|markdown|txt)$/i, "");
function relativePath(base: string, path: string) {
  const parts = base.split("/").slice(0, -1);
  for (const chunk of path.split("/")) {
    if (chunk === "..") parts.pop();
    else if (chunk && chunk !== ".") parts.push(chunk);
  }
  return key(parts.join("/"));
}

// Obsidian aliases, headings and block references do not change the destination page.
export function targets(text: string) {
  const names = new Set<string>();
  const prose = text.replace(/^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[^\n]*$/gm, "").replace(/`[^`\n]+`/g, "");
  for (const match of prose.matchAll(/\[\[([^\]\n]{1,512})\]\]|\[[^\]\n]{0,512}\]\(<?([^)>\n]{1,512})>?\)/g)) {
    const path = (match[1] ?? match[2]).split(/[|#]/)[0].trim();
    if (!path || /^[a-z]+:|^\/\//i.test(path)) continue;
    if (match[2] && !/\.(md|markdown|txt)$/i.test(path)) continue;
    if (/\.(png|jpeg|jpg|svg|webp|gif|pdf|mp[34]|wav)$/i.test(path)) continue;
    try { names.add(decodeURIComponent(path)); }
    catch { names.add(path); }
    if (names.size >= 500) break;
  }
  return names;
}

type Links = { outgoing: Note[]; incoming: Note[]; missing: string[]; destinations: Map<string, Note> };
export function linkIndex(notes: Note[]) {
  const links = new Map<string, Links>();
  const indexed = new Map<string, Note | null>();
  function add(name: string, note: Note) {
    if (indexed.get(name) !== note) indexed.set(name, indexed.has(name) ? null : note);
  }
  for (const note of notes) {
    links.set(note.id, { outgoing: [], incoming: [], missing: [], destinations: new Map() });
    add(key(note.title), note);
    if (note.file) {
      const prefix = note.file.library + ":";
      add(prefix + "/" + key(note.file.path), note);
      add(prefix + key(note.title), note);
      add(key(note.file.source + "/" + note.file.path), note);
      add(key(note.file.path), note);
    }
  }
  for (const note of notes) {
    const entry = links.get(note.id)!;
    const file = note.file;
    const visited = new Set<string>();
    for (const path of targets(note.text)) {
      const name = key(path).replace(/^\//, "");
      const library = file?.library ?? note.indexOf;
      const prefix = library ? library + ":" : "";
      const relative = file && !path.startsWith("/") && indexed.get(prefix + "/" + relativePath(file.path, path));
      const other = relative || indexed.get(prefix + "/" + name) || indexed.get(prefix + name) || indexed.get(name);
      if (!other) { entry.missing.push(path); continue; }
      entry.destinations.set(path, other);
      if (other === note || visited.has(other.id)) continue;
      visited.add(other.id);
      entry.outgoing.push(other);
      links.get(other.id)!.incoming.push(note);
    }
  }
  return links;
}
