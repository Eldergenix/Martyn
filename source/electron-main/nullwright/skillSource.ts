import type { Confirm } from "./agentTools.js";
import { publicEndpoint, publicRequest } from "./extensions.js";
import { findSkill } from "./skillSearch.js";

export const skillName = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const repoName = /^[a-z\d][a-z\d-]{0,38}\/[a-z\d_][a-z\d_.-]{0,99}$/i;
const component = /^(?:[\w-][\w .()+-]*|\.(?:agents|claude|codex|curated|experimental|system|github))$/;
export function skillPath(path: string) {
  return path.length <= 380 && path.split("/").every(part => component.test(part) && !/[. ]$/.test(part));
}

export type SkillSource = {
  source: string;
  repo: string;
  ref: string;
  path: string;
  selector: string;
  file: boolean;
};

/** Parse the source before asking for consent. No requests, redirects, credentials or executable installers. */
export function parseSkillSource(value: string): SkillSource {
  const separator = value.lastIndexOf("@");
  if (separator > 0 && repoName.test(value.slice(0, separator)) && skillName.test(value.slice(separator + 1)))
    value = "https://skills.sh/" + value.slice(0, separator) + "/" + value.slice(separator + 1);
  const url = publicEndpoint(repoName.test(value) ? "https://github.com/" + value : value);
  const github = ["skills.sh", "github.com", "raw.githubusercontent.com"].includes(url.hostname);
  if (github) url.pathname = url.pathname.replace(/\/$/, "");
  const source = url.href;
  const parts = url.pathname.slice(1).split("/").map(part => decodeURIComponent(part));
  if (!parts.every(part => component.test(part))) throw new Error("Invalid skill URL path.");
  const [owner, name, ...rest] = parts;
  const repo = owner + "/" + (name ?? "").replace(/\.git$/, "");
  const base = { source, repo, ref: "HEAD", path: "", selector: "", file: false };
  if (!github) {
    if (parts.at(-1)?.toLowerCase() !== "skill.md") throw new Error("Provide a public HTTPS link to SKILL.md.");
    return { ...base, repo: "", file: true };
  }
  if (!repoName.test(repo)) throw new Error("Expected a GitHub owner and repository.");
  if (url.hostname === "skills.sh") {
    if (rest.length !== 1 || !skillName.test(rest[0]!)) throw new Error("Expected https://skills.sh/owner/repository/skill.");
    return { ...base, selector: rest[0]!.toLowerCase() };
  }
  if (url.hostname === "github.com" && !rest.length) return base;
  const format = url.hostname === "github.com" ? rest.shift() : "raw";
  if (format === "raw" && rest[0] === "refs" && ["heads", "tags"].includes(rest[1]!)) rest.splice(0, 2);
  const ref = rest.shift(), file = format !== "tree";
  if (!ref || !skillName.test(ref) || !format || !["tree", "blob", "raw"].includes(format) ||
      (file && rest.pop()?.toLowerCase() !== "skill.md") || (rest.length && !skillPath(rest.join("/"))))
    throw new Error("Use a GitHub repository, tree, or SKILL.md file URL with a branch, tag or commit.");
  return { ...base, ref, file, path: rest.join("/") };
}

export async function lookupSkill(name: string, confirm: Confirm, signal: AbortSignal) {
  if (!await confirm({ message: "Search skills.sh for this skill?", detail: name, label: "Search" }))
    throw new Error("Skill search declined. Do not retry unless the user asks.");
  signal.throwIfAborted();
  const results = await findSkill(name, signal);
  const exact = results.filter(row => row.name.toLowerCase() === name);
  if (exact.length === 1) return parseSkillSource(exact[0]!.url);
  if (!results.length) throw new Error("No matching skills. Ask the user for a skill URL.");
  const choices = (exact.length ? exact : results).slice(0, 6).map(row => row.url);
  throw new Error("Ask the user to choose one of these skill URLs.\n" + choices.join("\n"));
}

async function get(url: string, accept: string, signal: AbortSignal, limit: number) {
  const endpoint = publicEndpoint(url);
  const response = await publicRequest(endpoint, { Accept: accept, "User-Agent": "Martyn" }, undefined,
    AbortSignal.any([signal, AbortSignal.timeout(20000)]));
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error(endpoint.hostname + " returned HTTP " + response.statusCode + ".");
  }
  let size = 0;
  const chunks: Uint8Array[] = [];
  for await (const chunk of response) {
    if ((size += chunk.length) > limit) throw new Error("The skill download exceeds the size limit.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function githubRevision({ repo, ref }: SkillSource, signal: AbortSignal) {
  if (/^[a-f\d]{40}$/i.test(ref)) return ref.toLowerCase();
  const sha = (await get("https://api.github.com/repos/" + repo + "/commits/" + ref,
    "application/vnd.github.sha", signal, 256)).toString().trim();
  if (!/^[a-f\d]{40}$/.test(sha)) throw new Error("GitHub did not return a commit for this skill.");
  return sha;
}

export async function skillDocument(source: string, signal: AbortSignal, limit: number) {
  return get(source, "text/markdown, text/plain, application/octet-stream", signal, limit);
}
