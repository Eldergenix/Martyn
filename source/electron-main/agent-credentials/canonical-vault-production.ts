import { createAccountBoundPraxaClient, type PraxaDesktopSession } from "../../shared/node/praxa-agent-client.js";
import { readPraxaAgentSession } from "../account/praxa-agent-session.js";
import type { ProductionServiceContext } from "../main-production-services.js";
import { createCanonicalVaultService, type CanonicalVaultServiceOptions } from "./canonical-vault-service.js";
import { createCanonicalCookieImportDriver } from "./canonical-cookie-import-driver.js";

/** The renderer chooses an action; native code owns file selection, consent and credentials. */
export function createProductionCanonicalVault(options: {
  readonly dataDir: string;
  readonly getContext: () => ProductionServiceContext | undefined;
  readonly getAccountScope: () => string | null | undefined;
}) {
  const context = () => {
    const value = options.getContext();
    if (!value || value.settings.settingsStore.getBoxRuntime() !== "e2b") throw new Error("Use the shared Praxa Computer before importing account data.");
    return value;
  };
  const confirm = async (message: string, detail: string, button: string, signal: AbortSignal): Promise<boolean> => {
    const owner = context().getMainWindow();
    if (!owner || owner.isDestroyed()) throw new Error("Open Praxa to review this account change.");
    signal.throwIfAborted();
    const result = await (require("electron") as typeof import("electron")).dialog.showMessageBox(owner as unknown as import("electron").BrowserWindow, {
      type: "question", title: "Praxa shared vault", message, detail,
      buttons: [button, "Cancel"], defaultId: 1, cancelId: 1, noLink: true, signal,
    });
    signal.throwIfAborted(); return result.response === 0;
  };
  const pickImport: CanonicalVaultServiceOptions["pickImport"] = async (kind) => {
    const { dialog } = require("electron") as typeof import("electron");
    const owner = context().getMainWindow();
    if (!owner || owner.isDestroyed()) throw new Error("Open Praxa to choose an import file.");
    const selected = await dialog.showOpenDialog(owner as unknown as import("electron").BrowserWindow, {
      title: kind === "passwords" ? "Import passwords into your Praxa account" : "Import browser cookies",
      buttonLabel: "Review", properties: ["openFile"],
      filters: [{ name: kind === "passwords" ? "Password CSV export" : "Browser cookie JSON export", extensions: [kind === "passwords" ? "csv" : "json"] }],
    });
    return selected.canceled ? null : selected.filePaths[0] ?? null;
  };
  const approveImport: CanonicalVaultServiceOptions["approveImport"] = (request, signal) => confirm(
    `Import ${request.count} ${request.kind === "passwords" ? "passwords" : "cookies"} into your shared Praxa account?`,
    `Websites:\n${request.origins.slice(0, 12).join("\n")}${request.origins.length > 12 ? `\n…and ${request.origins.length - 12} more` : ""}\n\n${request.kind === "passwords" ? "Passwords are stored in your shared vault and kept out of chat. Agent use still requires its protected permission." : "Cookies grant browser sign-in access for the reviewed websites."}`,
    "Import", signal);
  const cookieImportDriver = createCanonicalCookieImportDriver({
    dataDir: options.dataDir, pickImport: () => pickImport("cookies"), approveImport,
  });
  return createCanonicalVaultService({
    dataDir: options.dataDir, getAccountScope: options.getAccountScope, cookieImportDriver,
    async resolveContext(agentId, signal) {
      const capturedContext = context(), session = await readPraxaAgentSession(capturedContext);
      const fence = () => {
        signal.throwIfAborted();
        const current = context(), lifecycle = current.accountLifecycle;
        if (current !== capturedContext || !lifecycle.isSignedIn() || lifecycle.isAccountDeparting()
          || lifecycle.getAccountScope() !== session.accountScope || (lifecycle.getGeneration?.() ?? 0) !== session.epoch) {
          throw new Error("The signed-in account changed. Reopen the shared vault.");
        }
      };
      const getSession = async (): Promise<PraxaDesktopSession> => { fence(); const value = await readPraxaAgentSession(capturedContext); fence(); return value; };
      const address = await capturedContext.coordinatorLegs.legs.resolvePraxaConversationContext!({ agentId });
      fence();
      if (!address || typeof address !== "object" || typeof Reflect.get(address, "conversationId") !== "string"
        || Reflect.get(address, "productId") !== session.productId) throw new Error("This chat is unavailable in the current shared workspace.");
      const conversationId = Reflect.get(address, "conversationId") as string;
      const assertCurrent = async () => {
        const current = await getSession();
        if (current.userId !== session.userId || current.accountScope !== session.accountScope || current.epoch !== session.epoch
          || current.apiUrl !== session.apiUrl || current.productId !== session.productId) throw new Error("The signed-in account or workspace changed.");
      };
      await assertCurrent();
      return { ownerId: session.userId, productId: session.productId, conversationId,
        client: createAccountBoundPraxaClient({ session, getSession, assertCurrent: fence }), assertCurrent };
    },
    pickImport, approveImport,
    approveRemove: (request, signal) => confirm("Remove this saved account from your shared vault?",
      `${request.item.label}\n${request.item.websiteOrigin}\n\nThis removes the saved vault item for this Praxa account.`, "Remove", signal),
  });
}
