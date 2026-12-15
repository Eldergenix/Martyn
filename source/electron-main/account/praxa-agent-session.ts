import type { ProductionServiceContext } from "../main-production-services.js";
import { readPraxaAgentConfiguration, type PraxaDesktopSession } from "../../shared/node/praxa-agent-client.js";
import { readPraxaAuthConfig } from "./praxa-auth.js";
import { readPraxaEnvironment } from "../../shared/node/praxa-environment.js";

/** This control-port capability is private to the owned coordinator process, never the renderer. */
export async function readPraxaAgentSession(context: Pick<ProductionServiceContext, "env" | "settings" | "accountLifecycle" | "requireAccount">): Promise<PraxaDesktopSession> {
  const configuration = readPraxaAgentConfiguration(context.env, context.settings.settingsStore.getPraxaAgentConfiguration());
  if (!configuration) throw new Error("Configure the same Praxa Agent API URL used by the mobile app in Computer settings.");
  const lifecycle = context.accountLifecycle;
  const scope = lifecycle.getAccountScope();
  const epoch = lifecycle.getGeneration?.() ?? 0;
  const assertCurrent = () => {
    const currentConfiguration = readPraxaAgentConfiguration(context.env, context.settings.settingsStore.getPraxaAgentConfiguration());
    if (!scope || !lifecycle.isSignedIn() || lifecycle.isAccountDeparting()
      || lifecycle.getAccountScope() !== scope || (lifecycle.getGeneration?.() ?? 0) !== epoch
      || currentConfiguration?.apiUrl !== configuration.apiUrl || currentConfiguration?.productId !== configuration.productId) {
      throw new Error("Sign in to the current Praxa account to use its shared workspace.");
    }
  };
  assertCurrent();
  const service = await context.requireAccount().getAuthService();
  if (Reflect.get(service, "identityProvider") !== "supabase") throw new Error("Sign in using the same Praxa account as the mobile app.");
  const status = await service.getStatus();
  assertCurrent();
  if (status.kind !== "logged-in" || !status.authId || !/^[0-9a-f-]{36}$/i.test(status.authId)) {
    throw new Error("A current Praxa Supabase session is required.");
  }
  const auth = readPraxaAuthConfig(readPraxaEnvironment(context.env));
  const accessToken = await service.getValidAccessToken({ backendUrl: auth.supabaseUrl });
  assertCurrent();
  return { ...configuration, userId: status.authId, accountScope: scope!, epoch, accessToken };
}
