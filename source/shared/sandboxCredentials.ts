export const sandboxProviders = {
  e2b: "E2B",
  daytona: "Daytona",
  modal: "Modal",
  deepinfra: "DeepInfra Sandboxes",
  vercel: "Vercel Sandbox",
  cloudflare: "Cloudflare Sandbox",
  baseten: "Baseten Sandboxes",
} as const;
export type SandboxProvider = keyof typeof sandboxProviders;

/** What each provider's key field asks for, shown on Settings → Sandboxes. */
export const sandboxKeyFields: Record<SandboxProvider, { label: string; placeholder: string; note?: string }> = {
  e2b: { label: "API key", placeholder: "e2b_…" },
  daytona: { label: "API key", placeholder: "Paste here" },
  modal: { label: "Token secret", placeholder: "as-…", note: "Agents can't use Modal yet: its sandboxes need Modal's SDK." },
  deepinfra: { label: "API key with the compute:sandbox scope", placeholder: "Paste here", note: "Sandboxes always have internet access." },
  vercel: { label: "Team ID, project ID and access token", placeholder: "team_…:prj_…:token", note: "Separate them with colons." },
  cloudflare: { label: "Worker address and token", placeholder: "https://….workers.dev#token",
    note: "Deploy the Worker in sandboxes/cloudflare-worker first. The token is its NULLWRIGHT_TOKEN secret." },
  baseten: { label: "API key", placeholder: "Paste here", note: "Sandboxes always have internet access." },
};

/** The format problem with a key, if any. Saving and sandbox starts both check it. */
export function sandboxKeyProblem(provider: SandboxProvider, secret: string): string | undefined {
  if (provider === "vercel" && !/^[^:\s]+:[^:\s]+:\S+$/.test(secret)) return "Enter the Vercel key as TEAM_ID:PROJECT_ID:ACCESS_TOKEN.";
  if (provider === "cloudflare" && !/^https:\/\/[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+\/?#[A-Za-z0-9_-]{32,256}$/.test(secret))
    return "Enter the Worker address, #, then a token of 32 or more letters, digits, - or _.";
  return undefined;
}

export type SandboxKeyChange =
  | { action: "save"; provider: SandboxProvider; secret: string; tokenId?: string }
  | { action: "remove"; provider: SandboxProvider };

// Only local save times cross back into the settings window.
export type SandboxKeyDates = Partial<Record<SandboxProvider, number>>;
export interface SandboxSettingsBridge {
  sandboxSample(provider: SandboxProvider): Promise<string>;
  sandboxKeys(change?: SandboxKeyChange): Promise<SandboxKeyDates>;
}
