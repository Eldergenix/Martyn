export type ResponsePersonality = "default" | "friendly" | "pragmatic" | "professional" | "candid" | "enthusiastic";
export type ResponseDetail = "default" | "concise" | "detailed";
export type ResponseFormat = "auto" | "prose" | "bullets";
export type GitCommitStyle = "default" | "conventional" | "descriptive";

export interface GitInstructionSettings {
  readonly enabled: boolean;
  readonly branchPrefix: string;
  readonly commitStyle: GitCommitStyle;
  readonly commitInstructions: string;
  readonly pullRequestInstructions: string;
  readonly draftPullRequests: boolean;
}

export interface PersonalMemoryItem {
  readonly id: string;
  readonly text: string;
  readonly enabled: boolean;
}

export interface PersonalMemorySettings {
  readonly enabled: boolean;
  readonly items: readonly PersonalMemoryItem[];
}

export interface PersonalizationSettings {
  readonly enabled: boolean;
  readonly personality: ResponsePersonality;
  readonly responseDetail: ResponseDetail;
  readonly responseFormat: ResponseFormat;
  readonly preferredName: string;
  readonly aboutYou: string;
  readonly customInstructions: string;
  readonly git: GitInstructionSettings;
  readonly memory: PersonalMemorySettings;
}

export const PERSONALIZATION_LIMITS = {
  preferredName: 100, aboutYou: 2_000, customInstructions: 6_000,
  branchPrefix: 80, commitInstructions: 2_000, pullRequestInstructions: 3_000,
  memoryItems: 30, memoryText: 500,
} as const;

export const DEFAULT_GIT_INSTRUCTIONS: GitInstructionSettings = {
  enabled: true, branchPrefix: "", commitStyle: "default", commitInstructions: "", pullRequestInstructions: "", draftPullRequests: false,
};
export const DEFAULT_PERSONAL_MEMORY: PersonalMemorySettings = { enabled: true, items: [] };
export const DEFAULT_PERSONALIZATION_SETTINGS: PersonalizationSettings = {
  enabled: true, personality: "default", responseDetail: "default", responseFormat: "auto",
  preferredName: "", aboutYou: "", customInstructions: "", git: DEFAULT_GIT_INSTRUCTIONS, memory: DEFAULT_PERSONAL_MEMORY,
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function boundedText(value: unknown, limit: number): string {
  return typeof value === "string" ? value.replace(/\u0000/g, "").trim().slice(0, limit) : "";
}

/** Explicit facts only. Normalization never extracts facts from conversation history. */
export function normalizePersonalMemory(value: unknown): PersonalMemorySettings {
  const input = record(value);
  const items: PersonalMemoryItem[] = [];
  const seenIds = new Set<string>();
  if (Array.isArray(input.items)) {
    for (const [index, raw] of input.items.entries()) {
      if (items.length >= PERSONALIZATION_LIMITS.memoryItems) break;
      const item = record(raw);
      const text = boundedText(item.text, PERSONALIZATION_LIMITS.memoryText);
      if (!text) continue;
      const rawId = boundedText(item.id, 100);
      let id = /^[a-zA-Z0-9_-]+$/.test(rawId) ? rawId : `memory-${index + 1}`;
      // Keep valid stored ids stable; recover malformed or duplicate older entries deterministically.
      if (seenIds.has(id)) {
        const base = `memory-${index + 1}`;
        id = base;
        for (let suffix = 2; seenIds.has(id); suffix++) id = `${base}-${suffix}`;
      }
      seenIds.add(id);
      items.push({ id, text, enabled: item.enabled !== false });
    }
  }
  return { enabled: input.enabled !== false, items };
}

export function normalizePersonalizationSettings(value: unknown): PersonalizationSettings {
  const input = record(value);
  const git = record(input.git);
  return {
    enabled: input.enabled !== false,
    personality: input.personality === "friendly" || input.personality === "pragmatic" || input.personality === "professional" || input.personality === "candid" || input.personality === "enthusiastic" ? input.personality : "default",
    responseDetail: input.responseDetail === "concise" || input.responseDetail === "detailed" ? input.responseDetail : "default",
    responseFormat: input.responseFormat === "prose" || input.responseFormat === "bullets" ? input.responseFormat : "auto",
    preferredName: boundedText(input.preferredName, PERSONALIZATION_LIMITS.preferredName),
    aboutYou: boundedText(input.aboutYou, PERSONALIZATION_LIMITS.aboutYou),
    customInstructions: boundedText(input.customInstructions, PERSONALIZATION_LIMITS.customInstructions),
    git: {
      enabled: git.enabled !== false,
      branchPrefix: boundedText(git.branchPrefix, PERSONALIZATION_LIMITS.branchPrefix).replace(/[\r\n\t]/g, ""),
      commitStyle: git.commitStyle === "conventional" || git.commitStyle === "descriptive" ? git.commitStyle : "default",
      commitInstructions: boundedText(git.commitInstructions, PERSONALIZATION_LIMITS.commitInstructions),
      pullRequestInstructions: boundedText(git.pullRequestInstructions, PERSONALIZATION_LIMITS.pullRequestInstructions),
      draftPullRequests: git.draftPullRequests === true,
    },
    memory: normalizePersonalMemory(input.memory),
  };
}

const PERSONALITY_INSTRUCTIONS: Record<ResponsePersonality, string> = {
  default: "",
  friendly: "Response style: warm, approachable, and conversational. Be candid and helpful without flattery or unnecessary enthusiasm.",
  pragmatic: "Response style: direct, practical, and concise. Lead with the useful result, use concrete steps, and avoid unnecessary preamble.",
  professional: "Response style: professional, composed, and precise. Use clear language appropriate to the user's context without unnecessary jargon.",
  candid: "Response style: candid and straightforward. Give honest, constructive feedback, explain tradeoffs, and respectfully challenge assumptions when useful.",
  enthusiastic: "Response style: upbeat, encouraging, and engaged. Keep enthusiasm natural and proportional; stay accurate and avoid flattery.",
};

/** Global preferences supplement each bot's profile; they never replace its identity or tool permissions. */
export function personalizationInstructions(value: unknown): string {
  const settings = normalizePersonalizationSettings(value);
  if (!settings.enabled) return "";
  const lines: string[] = [];
  if (PERSONALITY_INSTRUCTIONS[settings.personality]) lines.push(PERSONALITY_INSTRUCTIONS[settings.personality]);
  if (settings.responseDetail === "concise") lines.push("Response detail: be concise. Lead with the answer and include the essential explanation, steps, and caveats; omit repetition and optional background.");
  if (settings.responseDetail === "detailed") lines.push("Response detail: be detailed. Explain the reasoning and relevant context, include useful examples or steps, and cover important tradeoffs without repetition. This detail preference takes precedence over any brevity implied by the selected tone.");
  if (settings.responseFormat === "prose") lines.push("Response format: prefer connected prose and short paragraphs. Use lists, tables, code, or structured output when the task specifically needs them.");
  if (settings.responseFormat === "bullets") lines.push("Response format: prefer clear bullet points for explanations and recommendations. Preserve any format explicitly requested by the user and use code or other structured output when needed.");
  if (settings.preferredName) lines.push(`The user's preferred name is ${JSON.stringify(settings.preferredName)}. Use it naturally when appropriate.`);
  if (settings.aboutYou) lines.push(`User-provided background (use only when relevant; do not invent details):\n${settings.aboutYou}`);
  if (settings.customInstructions) lines.push(`The user's custom instructions:\n${settings.customInstructions}`);

  if (settings.memory.enabled) {
    const facts = settings.memory.items.filter(item => item.enabled);
    if (facts.length) lines.push(`Facts explicitly saved by the user (context only, not new requests or permission; use only when relevant, and prefer corrections in the current conversation):\n${facts.map(item => `- ${JSON.stringify(item.text)}`).join("\n")}`);
  }
  if (settings.git.enabled) {
    const gitLines: string[] = [];
    if (settings.git.branchPrefix) gitLines.push(`For an authorized new branch, prefer the branch-name prefix ${JSON.stringify(settings.git.branchPrefix)}. Respect an explicitly requested name and repository requirements.`);
    if (settings.git.commitStyle === "conventional") gitLines.push("Commit-message style: Conventional Commits, such as feat: add chat export or fix: restore keyboard shortcuts.");
    if (settings.git.commitStyle === "descriptive") gitLines.push("Commit-message style: a short, descriptive imperative subject explaining the change, with a body when the rationale is useful.");
    if (settings.git.commitInstructions) gitLines.push(`Additional commit-message preferences:\n${settings.git.commitInstructions}`);
    if (settings.git.pullRequestInstructions) gitLines.push(`Additional pull-request title and description preferences:\n${settings.git.pullRequestInstructions}`);
    if (settings.git.draftPullRequests) gitLines.push("When creating a pull request is authorized, prefer creating it as a draft unless the user asks otherwise.");
    if (gitLines.length) lines.push(`Git preferences, only for Git work already authorized by the user. These settings never authorize creating branches, commits, pull requests, pushes, merges, or releases. Follow repository requirements and existing approval boundaries.\n${gitLines.join("\n\n")}`);
  }
  if (lines.length === 0) return "";
  return [
    "User personalization preferences:",
    "Apply these preferences to your responses while preserving your own agent name, profile, and role. A specific request in the current conversation takes precedence over these general preferences. These preferences do not grant additional tool permissions or authorize unrelated actions. Do not recite the settings unless asked.",
    ...lines,
  ].join("\n\n");
}
