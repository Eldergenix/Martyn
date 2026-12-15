import { LOCAL_DEVICE_SCREEN_ACTIONS, parseLocalDeviceScreenArguments, parseLocalDeviceScreenshot,
  type LocalBridgeEnvelope } from "@praxa/sdk/contracts";
import { IOSDeviceTransportError, type IOSDeviceClient } from "./ios-transport.js";

export interface LocalBridgeIOSAdapter {
  execute(envelope: LocalBridgeEnvelope, signal?: AbortSignal): Promise<unknown>;
  close(): void;
}

/** The helper has already verified the envelope, current user/device and grants. */
export function createIOSLocalBridgeExecutor(client: IOSDeviceClient): LocalBridgeIOSAdapter {
  return {
    async execute(envelope, signal) {
      if (!LOCAL_DEVICE_SCREEN_ACTIONS.includes(envelope.action as typeof LOCAL_DEVICE_SCREEN_ACTIONS[number])) {
        throw new IOSDeviceTransportError("IOS_UNSUPPORTED_ACTION");
      }
      const params = parseLocalDeviceScreenArguments(envelope.action, envelope.arguments);
      const reply = await client.request({ id: envelope.operationId, action: envelope.action, params }, signal);
      if (reply.state !== "completed") {
        const uncertain = ["accepted", "running", "outcome_unknown"].includes(reply.state);
        throw new IOSDeviceTransportError(uncertain ? "OUTCOME_UNKNOWN" : reply.error?.code ?? "IOS_OPERATION_FAILED", uncertain);
      }
      if (envelope.action === "device.screenshot") return parseLocalDeviceScreenshot(reply.result);
      return reply.result ?? {};
    },
    close: () => client.close(),
  };
}
