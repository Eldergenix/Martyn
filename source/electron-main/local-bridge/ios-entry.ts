import { parseLocalDevice } from "@praxa/sdk/contracts";
import type { LocalBridgeHelper } from "./helper.js";
import { parseIOSDeviceConnection } from "./ios-transport.js";
import { startPairedIOSLocalBridge } from "./ios-pairing.js";
import { startIOSLocalBridge } from "./ios-relay.js";
export { startIOSLocalBridge, type IOSLocalBridgeOptions } from "./ios-relay.js";

function parseCLIFlags(argv: readonly string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index], value = argv[index + 1];
    if (flag === "--pair" && !flags.has(flag)) { flags.set(flag, "true"); continue; }
    if (!flag || !["--api-url", "--state-dir", "--product-id", "--port"].includes(flag) || !value || flags.has(flag)) {
      throw new Error("Use --api-url, --state-dir, optional --pair, --product-id and --port; provide pairing JSON on stdin.");
    }
    flags.set(flag, value); index++;
  }
  return flags;
}

async function readPairingInput(input: AsyncIterable<string | Buffer>): Promise<unknown> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of input) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); size += bytes.length;
    if (size > 128 * 1024) throw new Error("Pairing input exceeds the relay limit.");
    chunks.push(bytes);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("Pairing input is invalid."); }
  finally { for (const chunk of chunks) chunk.fill(0); }
}

function existingPairing(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Pairing input is invalid.");
  const pairing = value as Record<string, unknown>;
  if (Object.keys(pairing).some(key => !["device", "deviceToken", "signingSecret", "ios"].includes(key)) ||
      typeof pairing.deviceToken !== "string" || typeof pairing.signingSecret !== "string") throw new Error("Pairing input is invalid.");
  return { device: parseLocalDevice(pairing.device), deviceToken: pairing.deviceToken,
    signingSecret: pairing.signingSecret, ios: parseIOSDeviceConnection(pairing.ios) };
}

/** Stdin contains secrets; keep them in memory and never echo them or put them in argv. */
export async function runIOSLocalBridgeCLI(argv: readonly string[], input: AsyncIterable<string | Buffer>): Promise<void> {
  const flags = parseCLIFlags(argv), value = await readPairingInput(input);
  const port = flags.has("--port") ? Number(flags.get("--port")) : undefined;
  if (port !== undefined && (!Number.isInteger(port) || port < 0 || port > 65535)) throw new Error("Invalid helper port.");
  const apiUrl = flags.get("--api-url"), stateDir = flags.get("--state-dir");
  if (!apiUrl || !stateDir) throw new Error("Supply --api-url and an absolute --state-dir.");
  if (flags.has("--pair") && !flags.has("--product-id")) throw new Error("Pairing requires an explicit --product-id.");
  const controller = new AbortController();
  let release!: () => void;
  const stopped = new Promise<void>(resolve => { release = resolve; });
  const stop = () => { controller.abort(); release(); };
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  let helper: LocalBridgeHelper | undefined;
  try {
    const options = { apiUrl, stateDir, port, signal: controller.signal };
    helper = flags.has("--pair") ? await startPairedIOSLocalBridge(value, { ...options, productId: flags.get("--product-id")! }) :
      await startIOSLocalBridge({ ...existingPairing(value), ...options, ...(flags.has("--product-id") ? { productId: flags.get("--product-id")! } : {}) });
    if (!controller.signal.aborted) process.stdout.write(`iPhone Local Bridge listening at ${helper.url}\n`);
    await stopped;
  } finally {
    process.off("SIGINT", stop); process.off("SIGTERM", stop);
    await helper?.stop();
  }
}
