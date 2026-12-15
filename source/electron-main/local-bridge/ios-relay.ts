import { isAbsolute } from "node:path";
import { parseLocalDevice, type LocalDevice } from "@praxa/sdk/contracts";
import { startLocalBridgeHelper, type LocalBridgeHelper } from "./helper.js";
import { createIOSLocalBridgeExecutor } from "./ios-executor.js";
import { IOSDeviceClient, parseIOSDeviceConnection, type IOSDeviceConnection } from "./ios-transport.js";

export interface IOSLocalBridgeOptions {
  /** Existing platform pairing credentials; the relay does not mint a device or grant. */
  readonly device: LocalDevice;
  readonly deviceToken: string;
  readonly signingSecret: string;
  readonly ios: IOSDeviceConnection;
  readonly apiUrl: string;
  readonly productId?: string;
  readonly stateDir: string;
  readonly port?: number;
  readonly signal?: AbortSignal;
}

/** Foreground LAN relay using the existing signed helper and durable operation journal. */
export async function startIOSLocalBridge(options: IOSLocalBridgeOptions): Promise<LocalBridgeHelper> {
  const device = parseLocalDevice(options.device);
  if (device.platform !== "ios" || device.transport !== "outbound" || device.roots.length || device.browserOrigins.length ||
      device.capabilities.some(capability => !["screen.read", "input.act"].includes(capability))) {
    throw new Error("An iOS outbound pairing with explicit screen/input grants is required.");
  }
  if (!isAbsolute(options.stateDir) || !/^[A-Za-z0-9_-]{43}$/.test(options.signingSecret) ||
      typeof options.deviceToken !== "string" || options.deviceToken.length < 32) throw new Error("Invalid iOS relay configuration.");
  const client = new IOSDeviceClient(parseIOSDeviceConnection(options.ios));
  const ios = createIOSLocalBridgeExecutor(client);
  try {
    const helper = await startLocalBridgeHelper({ ...options, device, roots: [], ios,
      onRetired: () => client.close() });
    return { ...helper, stop: async () => { client.close(); await helper.stop(); } };
  } catch (error) { client.close(); throw error; }
}
