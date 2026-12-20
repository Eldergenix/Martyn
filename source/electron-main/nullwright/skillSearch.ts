import type { SkillMatch } from "../../shared/extensions.js";

// Use the same public catalog search as the Skills CLI. Never request a result's
// URL, download package contents, or pass a model prompt or local files here.
export async function findSkill(query: string, signal?: AbortSignal): Promise<SkillMatch[]> {
  if (typeof query !== "string" || !query.trim() || query.length > 120 || /[\r\n\0]/.test(query)) {
    throw new Error("Enter up to 120 characters of search terms.");
  }
  const url = new URL("https://skills.sh/api/search");
  url.searchParams.set("q", query.trim());
  const timeout = AbortSignal.timeout(10000);
  const response = await fetch(url, {
    headers: { Accept: "application/json" }, redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error("skills.sh returned HTTP " + response.status);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    if ((size += chunk.length) > 512 * 1024) throw new Error("skills.sh returned too much data.");
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!Array.isArray(data?.skills)) throw new Error("Unexpected response from skills.sh.");
  const results = new Map<string, SkillMatch>();
  for (const item of data.skills) {
    const { source, skillId = item?.name, installs } = item ?? {};
    if (typeof source !== "string" || !/^[a-z\d][a-z\d-]{0,38}\/[a-z\d_][a-z\d_.-]{0,99}$/i.test(source) ||
        typeof skillId !== "string" || !/^[a-z\d][a-z\d_-]{0,63}$/i.test(skillId) ||
        !Number.isSafeInteger(installs) || installs < 0) continue;
    const link = "https://skills.sh/" + source + "/" + skillId;
    results.set(link.toLowerCase(), { name: skillId, source, installs, url: link });
    if (results.size === 12) break;
  }
  return [...results.values()];
}
