import { useMemo, useSyncExternalStore } from "react";
import yaml from "js-yaml";

export type Skill = { name: string; description: string; instructions: string };
export type Pack = {
  kind: "skill" | "plugin"; name: string; description: string; skills: Skill[]; bundled?: boolean;
  origin?: { source: string; revision: string; license: string; copyright: string };
};
type Library = { packs: Pack[]; enabled: string[] };

// Transfer the command's arguments to Settings without saving the search or sending a request.
export let pendingSkillQuery = "";
export function prepareSkillSearch(query: string) { pendingSkillQuery = query.trim().replace(/\s+/g, " "); }

const key = "nullwright:extensions:v1";
const changed = "nullwright:extensions-updated";
const reserved = new Set(["help", "clear", "new", "model", "settings", "mcp", "plugins", "skills", "permissions", "memory",
  "research", "vault", "council", "browser", "pdf", "artifacts", "plan", "artifact", "find_skill"]);
const plugins: Pack[] = [
  {
    kind: "plugin", name: "writing", description: "Edit wording and prepare a concise brief.", bundled: true,
    skills: [
      { name: "clarify", description: "Improve clarity", instructions: "Edit the supplied text for clarity. Preserve the facts, citations and tone. Flag ambiguous passages separately." },
      { name: "brief", description: "Prepare a short brief", instructions: "Turn the supplied notes into a short brief organized by decision, supporting facts and unanswered questions." },
    ],
  },
  {
    kind: "plugin", name: "reading", description: "Compare sources and check citations.", bundled: true,
    skills: [
      { name: "compare", description: "Compare supplied sources", instructions: "Compare the sources provided. List agreements, contradictions and gaps, citing the relevant passage for each observation." },
      { name: "cite", description: "Check source support", instructions: "Map each assertion in the text to evidence in the supplied references. Mark unsupported assertions and do not invent sources." },
    ],
  },
];

export function packId(pack: Pack) { return pack.kind + ":" + pack.name; }
export function commandName(pack: Pack, skill: Skill) {
  if (pack.kind === "plugin") return pack.name + ":" + skill.name;
  // Keep any local skill created before the lookup command was reserved accessible.
  return skill.name === "find_skill" ? "local:find_skill" : skill.name;
}

let bundled: Pack[] | undefined;
function bundledSkills() {
  return bundled ??= Object.values(import.meta.glob<string>("./library/*/SKILL.md", {
    eager: true, query: "?raw", import: "default",
  })).map(bundledSkill);
}

export function parseStore(value: string | null, defaults = bundledSkills()): Library {
  let saved: Library & { defaults?: string[] } = { packs: [], enabled: [] };
  if (value) {
    try {
      const library: typeof saved = JSON.parse(value);
      if (Array.isArray(library.enabled) && Array.isArray(library.packs) &&
        library.packs.every(p => typeof p?.name === "string" && Array.isArray(p.skills) &&
          p.skills.every(s => typeof s.name === "string" && typeof s.description === "string" && typeof s.instructions === "string"))) {
        saved = library;
      }
    } catch { /* Do not block the composer if the local instruction cache is unreadable. */ }
  }
  // Local imports win name collisions. Apply each new default once so that
  // switching a bundled skill off survives restarts and later catalog updates.
  const installed = new Set(saved.packs.map(packId));
  const included = defaults.filter(p => !installed.has(packId(p)));
  const seen = new Set(Array.isArray(saved.defaults) ? saved.defaults : []);
  const enabled = new Set(saved.enabled);
  for (const pack of included) if (!seen.has(packId(pack))) enabled.add(packId(pack));
  return { packs: [...plugins, ...included, ...saved.packs], enabled: [...enabled] };
}

function subscribe(notify: () => void) {
  window.addEventListener(changed, notify);
  return () => window.removeEventListener(changed, notify);
}

function snapshot() { return localStorage.getItem(key); }

export function useLibrary() {
  const snapshotText = useSyncExternalStore(subscribe, snapshot);
  return useMemo(() => parseStore(snapshotText), [snapshotText]);
}

export function useSkills(): Skill[] {
  const { packs, enabled } = useLibrary();
  return useMemo(() => packs.filter(pack => enabled.includes(packId(pack)))
    .flatMap(pack => pack.skills.map(skill => ({ ...skill, name: commandName(pack, skill) }))), [packs, enabled]);
}

export function updatePack(pack: Pack, action: "add" | "edit" | "remove" | "toggle") {
  const library = parseStore(snapshot());
  const id = packId(pack);
  const enabled = new Set(library.enabled);
  if (action === "add") {
    if (library.packs.some(p => packId(p) === id)) throw new Error("This name is already installed. Choose a different name or remove the original.");
    library.packs.push(pack);
  } else if (action === "edit") {
    library.packs = library.packs.map(p => packId(p) === id ? pack : p);
  } else if (action === "remove") {
    library.packs = library.packs.filter(p => packId(p) !== id);
    enabled.delete(id);
  } else if (enabled.has(id)) enabled.delete(id);
  else enabled.add(id);
  const data = JSON.stringify({
    packs: library.packs.filter(p => !p.bundled), enabled: [...enabled], defaults: bundledSkills().map(packId),
  });
  if (data.length > 512000 && (action === "add" || action === "edit")) throw new Error("The local instruction library is full. Remove an unused pack first.");
  localStorage.setItem(key, data);
  window.dispatchEvent(new Event(changed));
}

function slug(value: string) {
  const name = value.trim().toLowerCase().replace(/\s+/g, "-");
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)) throw new Error("Use a name of up to 64 letters, numbers, underscores and hyphens.");
  return name;
}

function skill(name: string, description: string, instructions: string): Skill {
  if (!instructions.trim() || instructions.length > 8000 || instructions.includes("\0"))
    throw new Error("Each skill must contain 1 to 8,000 characters of text.");
  return { name: slug(name), description: description.trim().slice(0, 240), instructions: instructions.trim() };
}

export function standalone(name: string, description: string, instructions: string): Pack {
  const item = skill(name, description, instructions);
  if (reserved.has(item.name)) throw new Error("/" + item.name + " is a built-in command. Choose another name.");
  return { kind: "skill", name: item.name, description: item.description, skills: [item] };
}

async function readFile(file: File) {
  if (file.size > 48000) throw new Error("Choose a file smaller than 48 KB.");
  return (await file.text()).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
}

function markdown(text: string) {
  if (!/^---[ \t]*\n/.test(text)) return { meta: {} as Record<string, unknown>, body: text };
  const match = /^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m.exec(text);
  if (!match) throw new Error("Close the Markdown header with a second line of three hyphens.");
  // Only read display metadata. Hooks, shell substitutions and tool declarations are inert.
  const meta = (yaml.safeLoad(match[1]!, { schema: yaml.FAILSAFE_SCHEMA }) ?? {}) as Record<string, unknown>;
  if (meta?.["user-invocable"] === "false") throw new Error("This skill disallows manual invocation.");
  return { meta, body: text.slice(match[0].length) };
}

export function bundledSkill(text: string): Pack {
  const { meta, body } = markdown(text.replace(/\r\n/g, "\n"));
  const { name, description, license } = meta;
  const { source, revision, copyright } = meta.metadata as Record<string, unknown>;
  if (typeof name !== "string" || typeof description !== "string" || typeof license !== "string" ||
      typeof source !== "string" || typeof revision !== "string" || typeof copyright !== "string")
    throw new Error("Missing bundled skill metadata.");
  // The two longest reviewed NVIDIA manifests exceed the user import cap.
  // Keep them within the same per-turn budget as every other instruction.
  if (!body.trim() || body.length > 10_000 || body.includes("\0") || reserved.has(name))
    throw new Error("Invalid bundled skill.");
  const item = { name: slug(name), description, instructions: body.trim() };
  return { kind: "skill", name: item.name, description, skills: [item], bundled: true,
    origin: { source, revision, license, copyright } };
}

export async function parseSkill(file: File, fallback = file.name.replace(/\.md$/i, "")): Promise<Skill> {
  const { meta, body } = markdown(await readFile(file));
  return skill(typeof meta.name === "string" ? meta.name : fallback, typeof meta.description === "string" ? meta.description : "", body);
}

export async function parsePlugin(files: File[]): Promise<Pack> {
  const root = files[0]?.webkitRelativePath.split("/")[0];
  if (!root) throw new Error("Select the root folder of a plugin.");
  const path = (file: File) => file.webkitRelativePath.slice(root.length + 1);
  const manifest = files.find(file => path(file) === ".claude-plugin/plugin.json");
  const info = manifest ? JSON.parse(await readFile(manifest)) : {};
  const name = slug(typeof info.name === "string" ? info.name : root);
  const entries = files.filter(file => /^(skills\/[^/]+\/SKILL\.md|commands\/[^/]+\.md)$/i.test(path(file)));
  if (!entries.length || entries.length > 32) throw new Error("Choose a plugin with 1 to 32 Markdown skills or commands.");
  const skills = await Promise.all(entries.map(file => parseSkill(file, path(file).split("/")[1]!.replace(/\.md$/i, ""))));
  if (new Set(skills.map(s => s.name)).size !== skills.length) throw new Error("The plugin has duplicate command names.");
  return { kind: "plugin", name, description: typeof info.description === "string" ? info.description.slice(0, 240) : "", skills };
}
