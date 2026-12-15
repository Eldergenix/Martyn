import { fetchSandAccess } from "../account/access.js";
import { createCursorAccountEdgePort, createTranscriptionManagerEnsure, type AccountRuntime } from "../account/cursor-auth-wiring.js";
import { resolveCursorAvatarDataUrl } from "../account/cursor-avatar.js";
import {
  cancelSandTrial,
  fetchSandUsageSummary,
  fetchSandWeeklyUsage,
  fetchUserPrivacyModeEnabled,
  invokeSandDashboardAction,
} from "../account/cursor-profile.js";
import { fetchSandPrReviewPreferences } from "../account/cursor-pr-review.js";
import type { ProductionServiceContext } from "../main-production-services.js";
import type { ElectronProductionAdapterBindings } from "../production-adapters.js";
import { DashboardService } from "../../packages/proto/generated/aiserver/v1/dashboard_connect.js";
import { createSandCursorBackendClient } from "../../shared/node/cursor-backend/cursor-inference.js";
import { SAND_PRODUCT_DISPLAY_NAME } from "../../shared/product-name.js";
import type { SandAccessBackend } from "../account/access.js";
import { createPraxaAccountService } from "../account/praxa-account.js";
import { readPraxaAgentSession } from "../account/praxa-agent-session.js";
import { createAccountBoundPraxaClient } from "../../shared/node/praxa-agent-client.js";

function accountRuntimeOf(context: Pick<ProductionServiceContext, "requireCoordinator">): AccountRuntime | null | undefined {
  try {
    const runtime = context.requireCoordinator().getAccountRuntime?.();
    if (runtime != null && typeof (runtime as { observe?: unknown }).observe === "function" && typeof (runtime as { whenIdle?: unknown }).whenIdle === "function") {
      return runtime as AccountRuntime;
    }
  } catch {
    // The immutable root constructs the edge before the coordinator. Runtime
    // lookup remains lazy until an account operation actually settles.
  }
  return null;
}

function machineId(context: Pick<ProductionServiceContext, "machineId">): () => Promise<string> {
  return async () => context.machineId;
}

/** Artifact anchor: main.cjs:506294, `cursorAccount: createCursorAccountEdgePort({`. */
export function createElectronProductionCursorAccountBinding(): ElectronProductionAdapterBindings["cursorAccount"] {
  return {
    create(context) {
      const getMachineId = machineId(context);
      const praxaAccount = createPraxaAccountService({
        async resolveContext() {
          const session = await readPraxaAgentSession(context);
          const lifecycle = context.accountLifecycle;
          const fence = () => {
            if (!lifecycle.isSignedIn() || lifecycle.isAccountDeparting() || lifecycle.getAccountScope() !== session.accountScope
              || (lifecycle.getGeneration?.() ?? 0) !== session.epoch) throw new Error("The signed-in Praxa account changed.");
          };
          const getSession = async () => { fence(); const current = await readPraxaAgentSession(context); fence(); return current; };
          const assertCurrent = async () => {
            const current = await getSession();
            if (current.userId !== session.userId || current.apiUrl !== session.apiUrl || current.productId !== session.productId) throw new Error("The signed-in Praxa account or workspace changed.");
          };
          const status = await (await context.requireAccount().getAuthService()).getStatus();
          await assertCurrent();
          return { userId: session.userId, ...(status.kind !== "logged-in" || status.email == null ? {} : { email: status.email }),
            client: createAccountBoundPraxaClient({ session, getSession, assertCurrent: fence }), assertCurrent };
        },
        openExternal: url => context.shell.openInSystemBrowser(url),
        fetchReferrals: async account => account.client.referrals.get({ signal: AbortSignal.timeout(20_000) }),
      });
      return createCursorAccountEdgePort({
        praxaAccount,
        async onProfileUpdated(service, profile) {
          const status = await service.getStatus();
          if (status.kind !== "logged-in" || status.authId !== profile.userId) throw new Error("The signed-in Praxa account changed.");
          context.requireAccount().deliverCursorAuthStatus({ ...status, displayName: profile.displayName,
            ...(profile.avatarUrl == null ? {} : { profilePictureUrl: profile.avatarUrl }) });
        },
        ensureCursorAuthService: () => context.requireAccount().getAuthService(),
        currentAuthStatusFreshness: () => context.requireAccount().currentAuthStatusFreshness(),
        getAccountRuntime: () => accountRuntimeOf(context),
        getBoxRuntime: () => context.settings.settingsStore.getBoxRuntime(),
        readSandAccess: (getAccessToken) => fetchSandAccess(getAccessToken, {
          createClient: (credentials) => createSandCursorBackendClient(DashboardService, credentials) as unknown as SandAccessBackend,
          getMachineId,
        }),
        resetMcpManager: () => context.requireMcp().resetMcpManager(),
        refreshHostMcp: () => context.requireMcp().refreshHostMcp(),
        resolveAvatar: (authId, preferredUrl) => resolveCursorAvatarDataUrl(authId, { ...(preferredUrl == null ? {} : { preferredUrl }) }),
        fetchWeeklyUsage: (getAccessToken) => fetchSandWeeklyUsage(getAccessToken, { getMachineId }),
        isUsagePageEnabled: () => context.requireExperiments().checkFeatureGate("sand_usage_page"),
        fetchUsageSummary: (getAccessToken) => fetchSandUsageSummary(getAccessToken, { getMachineId }),
        fetchPrReviewPreferences: (getAccessToken) => fetchSandPrReviewPreferences(getAccessToken),
        fetchPrivacyModeEnabled: (getAccessToken) => fetchUserPrivacyModeEnabled(getAccessToken, { getMachineId }),
        cancelTrial: (getAccessToken) => cancelSandTrial(getAccessToken, { getMachineId }),
        invokeDashboardAction: (getAccessToken, request) => invokeSandDashboardAction(getAccessToken, request, { getMachineId }),
        productDisplayName: SAND_PRODUCT_DISPLAY_NAME,
      });
    },
    createTranscriptionManager(context) {
      return createTranscriptionManagerEnsure({
        ensureCursorAuthService: () => context.requireAccount().getAuthService(),
        getMachineId: machineId(context),
      });
    },
  };
}
