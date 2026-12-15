export interface PraxaAgentConfiguration {
  readonly apiUrl: string;
  readonly productId: string;
}

/** Public installation settings shared with the Praxa mobile product. */
export const DEFAULT_PRAXA_AGENT_CONFIGURATION: PraxaAgentConfiguration = Object.freeze({
  apiUrl: "https://agent.praxa.io",
  productId: "praxa-ios",
});

/** Public routing only. Runtime management keys belong to the authenticated Agent API. */
export function normalizePraxaAgentConfiguration(value: unknown): PraxaAgentConfiguration {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Enter the Praxa Agent API URL used by the mobile app.");
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.apiUrl !== "string" || !raw.apiUrl.trim() || raw.apiUrl.length > 2048) {
    throw new Error("Enter the Praxa Agent API URL used by the mobile app.");
  }
  let url: URL;
  try { url = new URL(raw.apiUrl.trim()); }
  catch { throw new Error("Enter a valid Praxa Agent API URL."); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash
    || (url.protocol !== "https:" && !(loopback && url.protocol === "http:"))) {
    throw new Error("Use the authenticated HTTPS Praxa Agent API URL from the mobile app.");
  }
  const productId = typeof raw.productId === "string" ? raw.productId.trim() : DEFAULT_PRAXA_AGENT_CONFIGURATION.productId;
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(productId)) throw new Error("Invalid Praxa product identity.");
  return { apiUrl: url.toString().replace(/\/$/, ""), productId };
}
