import type { VaultDocument } from "../../../../source/shared/vault";

export type Note = {
  id: string; title: string; text: string; kind: "Source" | "Wiki" | "Output";
  updated: number; file?: Omit<VaultDocument, "id" | "text">; edited?: boolean; indexOf?: string;
};
const guides = [
  ["Vault index", "Collect originals in [[Source notes]], connect ideas with [[Wiki links]], and keep useful answers in [[Research outputs]].\n\nUse Import to copy notes from an Obsidian folder, Markdown files, or a public GitHub repository. Open the graph to explore their connections."],
  ["Source notes", "Imported documents keep their relative paths. Editing a copy here leaves the original file untouched. Reimporting refreshes unedited copies.\n\nUse [[Wiki links]] to refer to a document from a new page."],
  ["Wiki links", "Wrap a page title in double brackets to link it. For example, [[Vault index|the index]] points to this vault’s home. A page lists the links it receives under Backlinks.\n\nOpen a missing link to write its page."],
  ["Research outputs", "Use Save to vault on a chat reply to add it to Outputs. Add links back to your [[Source notes]] so you can check the answer against its sources. Review an excerpt before sharing it in a new chat."],
];

const key = (s: string) => s.trim().normalize("NFC").toLowerCase();

let db: Promise<IDBDatabase> | undefined;
async function connect() {
  db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("nullwright-vault", 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore("notes", { keyPath: "id" });
      guides.forEach(([title, text], i) => store.add({
        id: "guide-" + i, title, text, kind: "Wiki", updated: Date.now() - i,
      } satisfies Note));
    };
    req.onerror = () => { db = undefined; reject(req.error); };
    req.onsuccess = () => resolve(req.result);
  });
  return db;
}

async function transact<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore, notes: Note[]) => T): Promise<T> {
  const database = await connect();
  return new Promise<T>((resolve, reject) => {
    const tx = database.transaction("notes", mode);
    const store = tx.objectStore("notes");
    const request = store.getAll();
    let result: T;
    request.onsuccess = () => {
      try { result = operation(store, request.result); }
      catch (error) { tx.abort(); reject(error); }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error ?? new Error("Could not save vault. Check local storage."));
  });
}

// A repository with few authored links still has a navigable, clearly labeled index.
// Rebuild these views from current snapshots, keeping them out of retrieval and storage.
export function withIndexes(notes: Note[]) {
  const libraries = new Map<string, Note[]>();
  for (const note of notes) {
    if (!note.file) continue;
    const { library } = note.file;
    if (!libraries.has(library)) libraries.set(library, []);
    libraries.get(library)!.push(note);
  }
  const indexes: Note[] = [];
  for (const [library, group] of libraries) {
    if (group.length < 2) continue;
    group.sort((a, b) => a.file!.path.localeCompare(b.file!.path));
    const title = "Index · " + group[0].file!.source;
    const text = "Generated from " + group.length + " imported notes.\n\n" + group
      .map(n => "- [[" + encodeURIComponent(n.file!.path) + "|" + n.file!.path.replace(/[\]\n|]/g, " ") + "]]").join("\n");
    indexes.push({ id: "index-" + library, indexOf: library, title, text, kind: "Wiki",
      updated: group.reduce((latest, n) => Math.max(latest, n.updated), 0) });
  }
  return [...notes, ...indexes].sort((a, b) => b.updated - a.updated || Number(!!b.indexOf) - Number(!!a.indexOf) || a.title.localeCompare(b.title));
}

export function loadNotes() {
  return transact("readonly", (_, rows) => withIndexes(rows));
}

export async function putNote(note: Note, suffixOnConflict = false) {
  await transact("readwrite", (store, rows) => {
    const title = note.title.trim();
    if (!title) throw new Error("Enter a note title.");
    const reserved = new Set(rows.filter(n => n.id !== note.id).map(n => key(n.title)));
    let unique = title;
    if (suffixOnConflict) {
      for (let i = 2; reserved.has(key(unique)); i++) unique = title + " (" + i + ")";
    } else if (reserved.has(key(title)) && !rows.some(n => n.id === note.id && key(n.title) === key(title))) {
      throw new Error("That title already exists. Choose another to keep links unambiguous.");
    }
    store.put({ ...note, title: unique, updated: Date.now(), edited: true });
  });
}

export async function saveVaultOutput(title: string, text: string) {
  await putNote({
    id: crypto.randomUUID(), title: title.trim().slice(0, 120) || "Chat response", text,
    kind: "Output", updated: Date.now(),
  }, true);
}

export async function removeNote(id: string) {
  await transact("readwrite", store => { store.delete(id); });
}

export function mergeDocuments(documents: VaultDocument[]) {
  return transact("readwrite", (store, rows) => {
    const existing = new Map(rows.map(row => [row.id, row]));
    let changes = 0, protectedEdits = 0;
    for (const { id, text, ...file } of documents) {
      const current = existing.get(id);
      if (current?.edited) { protectedEdits++; continue; }
      if (current?.text === text && current.file?.url === file.url) continue;
      const title = file.path.split("/").at(-1)!.replace(/\.(?:md|markdown|txt)$/i, "");
      const kind = /^wiki\//i.test(file.path) ? "Wiki" : /^output\//i.test(file.path) ? "Output" : "Source";
      const note: Note = { id, text, title, file, kind, updated: Date.now() };
      store.put(note);
      existing.set(id, note);
      changes++;
    }
    return { changes, protectedEdits };
  });
}

export const provenance = (n: Note) => n.file ? n.file.source + "/" + n.file.path : n.title;

export function noteExcerpt(note: Note) {
  return "[" + provenance(note).slice(0, 300) + "]\n" + note.text.slice(0, 8000) + (note.text.length > 8000 ? "…" : "");
}

export function rankNotes(notes: Note[], query: string) {
  const words = [...new Set(key(query).match(/[\p{L}\p{N}]+/gu) ?? [])]
    .filter(w => (w.length > 1 || /[^a-z]/.test(w)) && !/^(the|of|for|and|to|in|from|what|is|my|are|do|on|how|this|please|with|can|you|about|use|tell|me|it|or|have|who|where|was|which|had|by|much|answer|one|sentence|give|number|source|cite|sources|does|that|would|should|there|has|when|at|as|an|be|if|not|your)$/.test(w))
    .slice(0, 24);
  if (!words.length) return [];
  // Match whole Latin words so short terms don't match in the middle of unrelated titles.
  const patterns = words.map(word => /^[a-z0-9]+$/.test(word) ? new RegExp("\\b" + word + "\\b") : word);
  return notes.flatMap(note => {
    const title = key(note.title);
    const body = note.text.toLowerCase();
    let score = 0, offset = -1;
    for (const pattern of patterns) {
      if (title.search(pattern) >= 0) score += 4;
      const index = body.search(pattern);
      if (index >= 0) {
        score++;
        if (offset < 0) offset = index;
      }
    }
    if (!score) return [];
    const start = Math.max(0, offset - 160);
    const excerpt = note.text.slice(start, start + 650).trim();
    if (!excerpt) return [];
    return [{ score, title: provenance(note), ...(note.file?.url && {url:note.file.url}), text: (start ? "…" : "") + excerpt + (start + 650 < note.text.length ? "…" : "") }];
  }).sort((a, b) => b.score - a.score).slice(0, 4).map(({ score: _, ...source }) => source);
}

export async function searchVault(query: string): Promise<Array<{ title: string; text: string }>> {
  return rankNotes((await loadNotes()).filter(n => !n.indexOf), query);
}
