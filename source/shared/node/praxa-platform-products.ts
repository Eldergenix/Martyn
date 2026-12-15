import { PraxaApiError, type PraxaClient as LegacyClient } from "@praxa/agent-sdk";
import { PraxaError, type PraxaClient } from "@praxa/sdk";
import { platformRoutineCreate, platformRoutineUpdate, platformInstallationRegistration, platformInstallationUpdate, platformComputerInput } from "./praxa-platform-product-inputs.js";

/** Preserve existing product recovery branches when the shared SDK reports a structured error. */
function productErrors<T extends object>(resource: T): T {
  return Object.fromEntries(Object.entries(resource).map(([name, value]) => [name,
    typeof value === "function" ? async (...args: unknown[]) => {
      try { return await value(...args); }
      catch (error) {
        if (error instanceof PraxaError) throw new PraxaApiError(error.status, {
          error: { code: error.code, message: error.message,
            ...(error.details === undefined ? {} : { details: error.details }) },
        });
        throw error;
      }
    } : value && typeof value === "object" ? productErrors(value) : value,
  ])) as T;
}

export function createSharedPraxaProductResources(platform: PraxaClient) {
  const connections = productErrors(platform.connections);
  const routines = productErrors(platform.routines), installations = productErrors(platform.installations);
  const computer = productErrors(platform.computer);
  return { computer: { ...computer,
    input: (resource: Parameters<LegacyClient["computer"]["input"]>[0], input: Parameters<LegacyClient["computer"]["input"]>[1],
      context: Parameters<LegacyClient["computer"]["input"]>[2], options?: Parameters<LegacyClient["computer"]["input"]>[3]) => computer.input(resource, platformComputerInput(input), context, options),
  }, routines: { ...routines,
    create: (input: Parameters<LegacyClient["routines"]["create"]>[0], options?: Parameters<LegacyClient["routines"]["create"]>[1]) => routines.create(platformRoutineCreate(input), options),
    update: (id: string, input: Parameters<LegacyClient["routines"]["update"]>[1], options?: Parameters<LegacyClient["routines"]["update"]>[2]) => routines.update(id, platformRoutineUpdate(input), options),
  },
    connections: { ...connections, authorize: (input: Parameters<LegacyClient["connections"]["authorize"]>[0],
      options?: Parameters<LegacyClient["connections"]["authorize"]>[1]) => connections.authorize({ toolkit: input.toolkit,
        ...(input.alias === undefined ? {} : { alias: input.alias }) }, options) },
    notifications: productErrors(platform.notifications),
    installations: { ...installations,
      register: (input: Parameters<LegacyClient["installations"]["register"]>[0], options?: Parameters<LegacyClient["installations"]["register"]>[1]) => installations.register(platformInstallationRegistration(input), options),
      update: (id: string, input: Parameters<LegacyClient["installations"]["update"]>[1], options?: Parameters<LegacyClient["installations"]["update"]>[2]) => installations.update(id, platformInstallationUpdate(input), options),
    }, push: productErrors(platform.push) };
}
