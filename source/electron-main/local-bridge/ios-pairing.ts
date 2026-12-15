import { isAbsolute, join } from "node:path";
import { createPraxaClient, parsePairLocalDeviceRequest } from "@praxa/sdk";
import type { LocalBridgeHelper } from "./helper.js";
import { startIOSLocalBridge, type IOSLocalBridgeOptions } from "./ios-relay.js";
import { parseIOSDeviceConnection } from "./ios-transport.js";

export type IOSPairingOptions = Pick<IOSLocalBridgeOptions, "apiUrl" | "stateDir" | "port" | "signal"> & { productId: string };
export interface IOSPairingDependencies {
  readonly fetch?: typeof fetch;
  readonly startRelay?: typeof startIOSLocalBridge;
}
export class IOSPairingCleanupError extends Error {
  readonly code = "IOS_PAIRING_REVOKE_FAILED";
  constructor() { super("The temporary iPhone pairing could not be revoked. Revoke it in Praxa before reconnecting."); }
}

function parsePairing(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid iPhone pairing input.");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !["accessToken", "label", "ios", "capabilities"].includes(key)) ||
      typeof input.accessToken !== "string" || !input.accessToken || input.accessToken.length > 32_768 ||
      input.accessToken.trim() !== input.accessToken || /[\x00-\x20\x7f]/.test(input.accessToken) ||
      !Array.isArray(input.capabilities) || !input.capabilities.length ||
      input.capabilities.some(capability => !["screen.read", "input.act"].includes(String(capability)))) {
    throw new Error("Supply an access token and explicit screen/input capabilities.");
  }
  const request = parsePairLocalDeviceRequest({ label: input.label, platform: "ios", transport: "outbound",
    roots: [], browserOrigins: [], backgroundEnabled: false, capabilities: input.capabilities });
  return { accessToken: input.accessToken, request, ios: parseIOSDeviceConnection(input.ios) };
}

function validateOptions(options: IOSPairingOptions): void {
  const url = new URL(options.apiUrl);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) ||
      !isAbsolute(options.stateDir) || !/^[A-Za-z0-9_.:-]{1,80}$/.test(options.productId) ||
      options.port !== undefined && (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535)) {
    throw new Error("Supply an HTTPS API origin, product ID, absolute state directory and valid helper port.");
  }
}

/** Explicit developer pairing; authenticated platform ownership remains the only cloud authority. */
export async function startPairedIOSLocalBridge(value: unknown, options: IOSPairingOptions,
  dependencies: IOSPairingDependencies = {}): Promise<LocalBridgeHelper> {
  const input = parsePairing(value); validateOptions(options);
  if (options.signal?.aborted) throw new Error("iPhone pairing was cancelled.");
  let token = input.accessToken;
  const client = createPraxaClient({ baseUrl: options.apiUrl, productId: options.productId, getAccessToken: async () => token,
    ...(dependencies.fetch ? { fetch: dependencies.fetch } : {}) }).localDevices;
  // Do not retry this request or abort it on SIGINT: first recover its ID so a
  // successful pairing can be revoked even when shutdown arrives during setup.
  const paired = await client.pair(input.request, { signal: AbortSignal.timeout(30_000) });
  const revoke = async () => {
    try { await client.revoke(paired.device.id, { signal: AbortSignal.timeout(15_000) }); }
    catch { throw new IOSPairingCleanupError(); }
    finally { token = ""; }
  };
  try {
    if (options.signal?.aborted) throw new Error("iPhone pairing was cancelled.");
    if (paired.device.platform !== "ios" || paired.device.transport !== "outbound" || paired.device.backgroundEnabled ||
        paired.device.roots.length || paired.device.browserOrigins.length ||
        paired.device.capabilities.length !== input.request.capabilities.length ||
        paired.device.capabilities.some(capability => !input.request.capabilities.includes(capability))) {
      throw new Error("The iPhone pairing returned different permissions.");
    }
    const helper = await (dependencies.startRelay ?? startIOSLocalBridge)({ ...options, device: paired.device,
      deviceToken: paired.deviceToken, signingSecret: paired.signingSecret, ios: input.ios,
      stateDir: join(options.stateDir, paired.device.id) });
    let stopping: Promise<void> | undefined;
    return { ...helper, stop: () => {
      stopping ??= (async () => { try { await helper.stop(); } finally { await revoke(); } })();
      return stopping;
    } };
  } catch (error) { await revoke(); throw error; }
}
