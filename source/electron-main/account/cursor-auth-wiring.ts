import { createSandAccessReader, readSandAccessOnce, type SandAccess } from "./access.js";
import { SandCursorAuthService, type AccessTokenReader, type SandAuthStatus, type SandCursorAuthServiceOptions } from "./cursor-auth.js";
import { fetchCursorProfile, fetchLocalToolPermissionCeiling, fetchUserPrivacyMode, updateCursorProfileName } from "./cursor-profile.js";
import { SandTranscriptionManager, type SandTranscriptionOptions } from "./cursor-transcribe.js";
import { syncSandSentryAccount } from "../telemetry/sentry.js";
import type { PrivacyMode } from "../../shared/observability/sentry-privacy-mode.js";
import type { SandBoxRuntime } from "../../shared/box-runtime.js";
import type { PraxaAccountService } from "./praxa-account.js";
import type { DesktopAccountOverview, DesktopAccountProfile } from "../../shared/account-profile.js";

export const SUPPORTED_DASHBOARD_ACTIONS = new Set(["requestLimitIncrease"] as const);
export const NO_SAND_PR_REVIEW_PREFERENCES = { user: undefined, team: undefined } as const;
export interface DashboardActionRequest { readonly action: "requestLimitIncrease"; readonly args: Readonly<Record<string, string>> }
export interface AccountRuntime {
  observe(status: SandAuthStatus): void;
  whenIdle(): Promise<SandAuthStatus | null | undefined>;
}
export interface AuthServicePort {
  readonly identityProvider?: "cursor" | "supabase";
  dispose?(): void;
  subscribe(listener: (status: SandAuthStatus) => void): () => void;
  getStatus(): Promise<SandAuthStatus>;
  getValidAccessToken(options?: { readonly backendUrl?: string }): Promise<string>;
  peekAccessToken?(): Promise<string | null>;
  revokeForAccountRefusal(): Promise<{ readonly kind: "completed"; readonly status: SandAuthStatus } | { readonly kind: "failed"; readonly status: SandAuthStatus; readonly error: unknown }>;
  login(): Promise<SandAuthStatus>;
  cancelLogin(): Promise<SandAuthStatus>;
  logout(): Promise<SandAuthStatus>;
  updateDisplayName(name: string): Promise<SandAuthStatus>;
  devLogin?(options: { readonly tier?: string; readonly email?: string }): Promise<SandAuthStatus>;
}

export function createCursorAuthWiring(deps: {
  readonly openExternal: (url: string) => void | Promise<void>;
  readonly serviceOptions?: Omit<SandCursorAuthServiceOptions, "openExternal">;
  readonly createAuthService?: (options: SandCursorAuthServiceOptions) => AuthServicePort;
  readonly fetchProfile?: (getAccessToken: AccessTokenReader) => Promise<{ readonly email?: string; readonly displayName?: string; readonly profilePictureUrl?: string; readonly isAnysphereUser: boolean } | null>;
  readonly updateProfileName?: (getAccessToken: AccessTokenReader, name: string) => Promise<void>;
  readonly reportSessionSettlement?: SandCursorAuthServiceOptions["reportSessionSettlement"];
  readonly getAccountRuntime: () => AccountRuntime | null | undefined;
  readonly emitAuthStatus: (status: SandAuthStatus & { readonly freshness: number }) => void;
  readonly sentryEnabled: boolean;
  readonly syncSentryAccount?: (status: SandAuthStatus, privacyMode: () => Promise<unknown>) => void | Promise<void>;
  readonly fetchUserPrivacyMode?: (getAccessToken: AccessTokenReader) => Promise<unknown>;
  readonly fetchLocalToolPermissionCeiling?: (getAccessToken: AccessTokenReader) => Promise<string | undefined>;
  readonly settingsStore: {
    getLocalToolPermission(): string;
    setLocalToolPermissionCeiling(ceiling: string | undefined): void;
  };
  readonly syncHostSettingsToBox: (settings: { readonly localToolPermission: string }) => Promise<void>;
  readonly reportFailure?: (domain: string, operation: string, error: unknown) => void;
}) {
  let cursorAuthService: AuthServicePort | undefined;
  let unsubscribeAuthStatus: (() => void) | undefined;
  let authStatusFreshness = 0;
  let localToolCeilingSyncSeq = 0;
  const readPrivacyMode = deps.fetchUserPrivacyMode ?? (async (getAccessToken: AccessTokenReader) => await fetchUserPrivacyMode(getAccessToken, {}));
  const readLocalToolPermissionCeiling = deps.fetchLocalToolPermissionCeiling ?? (async (getAccessToken: AccessTokenReader) => await fetchLocalToolPermissionCeiling(getAccessToken, {}));
  const syncSentryAccount = deps.syncSentryAccount ?? (async (status: SandAuthStatus, privacyMode: () => Promise<unknown>) => await syncSandSentryAccount(status as Parameters<typeof syncSandSentryAccount>[0], async () => await privacyMode() as PrivacyMode));

  async function syncLocalToolPermissionCeiling(service: AuthServicePort, status: SandAuthStatus): Promise<void> {
    // A Praxa identity cannot read or replace Cursor's account policy.
    if (service.identityProvider === "supabase") return;
    const sequence = ++localToolCeilingSyncSeq;
    const previous = deps.settingsStore.getLocalToolPermission();
    let ceiling: string | undefined;
    if (status.kind === "logged-in") ceiling = await readLocalToolPermissionCeiling((options) => service.getValidAccessToken(options));
    if (sequence !== localToolCeilingSyncSeq) return;
    deps.settingsStore.setLocalToolPermissionCeiling(ceiling);
    const effective = deps.settingsStore.getLocalToolPermission();
    if (effective === previous) return;
    try { await deps.syncHostSettingsToBox({ localToolPermission: effective }); }
    catch (error) { deps.reportFailure?.("host-settings", "local-tool-ceiling", error); }
  }

  function deliverCursorAuthStatus(service: AuthServicePort, status: SandAuthStatus): void {
    authStatusFreshness += 1;
    deps.emitAuthStatus({ ...status, freshness: authStatusFreshness });
    if (deps.sentryEnabled && service.identityProvider !== "supabase") void syncSentryAccount(status, () => readPrivacyMode((options) => service.getValidAccessToken(options)));
    void syncLocalToolPermissionCeiling(service, status);
  }

  async function ensureCursorAuthService(): Promise<AuthServicePort> {
    if (cursorAuthService != null) return cursorAuthService;
    const service = (deps.createAuthService ?? ((options) => new SandCursorAuthService(options)))({
      ...(deps.serviceOptions ?? {}),
      openExternal: deps.openExternal,
      fetchProfile: deps.fetchProfile ?? (async (getAccessToken) => {
        const profile = await fetchCursorProfile(getAccessToken, {});
        return profile == null ? null : {
          isAnysphereUser: profile.isAnysphereUser,
          ...(profile.email === undefined ? {} : { email: profile.email }),
          ...(profile.displayName === undefined ? {} : { displayName: profile.displayName }),
          ...(profile.profilePictureUrl === undefined ? {} : { profilePictureUrl: profile.profilePictureUrl }),
        };
      }),
      updateProfileName: deps.updateProfileName ?? ((getAccessToken, name) => updateCursorProfileName(getAccessToken, name, {})),
      ...(deps.reportSessionSettlement == null ? {} : { reportSessionSettlement: deps.reportSessionSettlement }),
    });
    unsubscribeAuthStatus = service.subscribe((status) => {
      const runtime = deps.getAccountRuntime();
      if (runtime == null) deliverCursorAuthStatus(service, status);
      else runtime.observe(status);
    });
    cursorAuthService = service;
    if (deps.sentryEnabled && service.identityProvider !== "supabase") void service.getStatus().then((status) => syncSentryAccount(status, () => readPrivacyMode((options) => service.getValidAccessToken(options))));
    void service.getStatus().then((status) => syncLocalToolPermissionCeiling(service, status));
    return service;
  }

  return {
    ensureCursorAuthService,
    deliverCursorAuthStatus,
    currentAuthStatusFreshness: () => authStatusFreshness,
    dispose(): void {
      unsubscribeAuthStatus?.();
      unsubscribeAuthStatus = undefined;
      cursorAuthService?.dispose?.();
      cursorAuthService = undefined;
      localToolCeilingSyncSeq += 1;
    },
  };
}

export function parseDashboardActionRequest(request: unknown): DashboardActionRequest | null {
  if (request == null || typeof request !== "object") return null;
  const { action, args } = request as { action?: unknown; args?: unknown };
  if (typeof action !== "string" || !SUPPORTED_DASHBOARD_ACTIONS.has(action as never)) return null;
  if (args == null || typeof args !== "object" || Array.isArray(args)) return null;
  const entries = Object.entries(args);
  if (!entries.every(([, value]) => typeof value === "string")) return null;
  return { action: action as DashboardActionRequest["action"], args: Object.fromEntries(entries) as Record<string, string> };
}

export function createCursorAccountEdgePort(deps: {
  readonly ensureCursorAuthService: () => Promise<AuthServicePort>;
  readonly currentAuthStatusFreshness: () => number;
  readonly getAccountRuntime: () => AccountRuntime | null | undefined;
  readonly readSandAccess: (getAccessToken: AccessTokenReader) => Promise<SandAccess>;
  readonly getBoxRuntime?: () => SandBoxRuntime;
  readonly resetMcpManager: () => void | Promise<void>;
  readonly refreshHostMcp: () => void | Promise<void>;
  readonly resolveAvatar: (authId: string, preferredUrl?: string) => Promise<string | null>;
  readonly fetchWeeklyUsage: (getAccessToken: AccessTokenReader) => Promise<unknown>;
  readonly isUsagePageEnabled: () => boolean | Promise<boolean>;
  readonly fetchUsageSummary: (getAccessToken: AccessTokenReader) => Promise<unknown>;
  readonly fetchPrReviewPreferences: (getAccessToken: AccessTokenReader) => Promise<unknown>;
  readonly fetchPrivacyModeEnabled: (getAccessToken: AccessTokenReader) => Promise<boolean>;
  readonly cancelTrial: (getAccessToken: AccessTokenReader) => Promise<unknown>;
  readonly invokeDashboardAction: (getAccessToken: AccessTokenReader, request: DashboardActionRequest) => Promise<unknown>;
  readonly productDisplayName?: string;
  readonly praxaAccount?: PraxaAccountService;
  readonly onProfileUpdated?: (service: AuthServicePort, profile: DesktopAccountProfile) => Promise<void>;
}) {
  let sandAccessReader: Promise<ReturnType<typeof createSandAccessReader>> | undefined;
  const settledStatus = async (getStatus: () => Promise<SandAuthStatus>) => await deps.getAccountRuntime()?.whenIdle() ?? await getStatus();
  const sandAccessDeps = async () => {
    const service = await deps.ensureCursorAuthService();
    return {
      getAuthStatus: () => service.identityProvider === "supabase" ? service.getStatus() : settledStatus(() => service.getStatus()),
      readAccess: async (): Promise<SandAccess> => {
        if (service.identityProvider !== "supabase") return deps.readSandAccess((options) => service.getValidAccessToken(options));
        // readSandAccessOnce requires a verified, identified session first.
        // Local application access does not confer access to Cursor services.
        return ["local-docker", "e2b"].includes(deps.getBoxRuntime?.() ?? "remote")
          ? { state: "granted", reason: "none" }
          : { state: "unavailable", reason: "notOffered" };
      },
    };
  };
  const ensureSandAccessReader = async () => {
    sandAccessReader ??= sandAccessDeps().then(createSandAccessReader);
    return await sandAccessReader;
  };
  const withService = async <T>(operation: (service: AuthServicePort) => Promise<T>): Promise<T> => await operation(await deps.ensureCursorAuthService());
  const tokenReader = (service: AuthServicePort): AccessTokenReader => (options) => service.getValidAccessToken(options);
  return {
    getAccountOverview: async (): Promise<DesktopAccountOverview> => withService(async (service) => {
      const status = await service.getStatus();
      if (status.kind !== "logged-in" || !status.authId) throw new Error("Sign in to view your account.");
      if (service.identityProvider === "supabase") {
        if (!deps.praxaAccount) throw new Error("Praxa account services are unavailable in this installation.");
        return deps.praxaAccount.getOverview();
      }
      return { provider: "cursor", profile: { userId: status.authId, revision: 0, displayName: status.displayName ?? "",
        ...(status.email == null ? {} : { email: status.email }), ...(status.profilePictureUrl == null ? {} : { avatarUrl: status.profilePictureUrl }) },
        billing: null, usage: null, activity: null, sharing: null, referral: { available: false, message: "Referrals require a Praxa account." },
        capabilities: { editProfile: true, editAvatar: false, manageSubscription: false },
        errors: { billing: "Plan details are unavailable for this account provider.", usage: "Product usage records require a Praxa account." } };
    }),
    updateProfile: async (raw: unknown): Promise<DesktopAccountProfile> => withService(async (service) => {
      if (service.identityProvider === "supabase") {
        if (!deps.praxaAccount) throw new Error("Praxa account services are unavailable in this installation.");
        const profile = await deps.praxaAccount.updateProfile(raw);
        await deps.onProfileUpdated?.(service, profile);
        return profile;
      }
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Enter a profile update.");
      const request = raw as Record<string, unknown>;
      if (Object.keys(request).some(key => !["revision", "displayName", "fullName"].includes(key))) throw new Error("This account provider supports name changes only.");
      const name = request.displayName ?? request.fullName;
      if (typeof name !== "string" || name.length > 160) throw new Error("Enter a name with at most 160 characters.");
      const status = await service.updateDisplayName(name);
      if (status.kind !== "logged-in" || !status.authId) throw new Error("Sign in to view your profile.");
      return { userId: status.authId, revision: 0, displayName: status.displayName ?? name, ...(status.email == null ? {} : { email: status.email }) };
    }),
    manageSubscription: async () => withService(async (service) => {
      if (service.identityProvider !== "supabase" || !deps.praxaAccount) throw new Error("Subscription management requires a Praxa account.");
      return deps.praxaAccount.manageSubscription();
    }),
    getProfileActivity: async (request: unknown) => withService(async (service) => {
      if (service.identityProvider !== "supabase" || !deps.praxaAccount) throw new Error("Profile activity requires a Praxa account.");
      return deps.praxaAccount.getProfileActivity(request);
    }),
    updateProfileSharing: async (request: unknown) => withService(async (service) => {
      if (service.identityProvider !== "supabase" || !deps.praxaAccount) throw new Error("Profile sharing requires a Praxa account.");
      return deps.praxaAccount.updateProfileSharing(request);
    }),
    getReferralInvitations: async (range: unknown) => withService(async (service) => {
      if (service.identityProvider !== "supabase" || !deps.praxaAccount) throw new Error("Referrals require a Praxa account.");
      return deps.praxaAccount.getReferralInvitations(range);
    }),
    sendReferralInvitations: async (request: unknown) => withService(async (service) => {
      if (service.identityProvider !== "supabase" || !deps.praxaAccount) throw new Error("Referrals require a Praxa account.");
      return deps.praxaAccount.sendReferralInvitations(request);
    }),
    resendReferralInvitation: async (request: unknown) => withService(async (service) => {
      if (service.identityProvider !== "supabase" || !deps.praxaAccount) throw new Error("Referrals require a Praxa account.");
      return deps.praxaAccount.resendReferralInvitation(request);
    }),
    getSandAccess: async () => await (await ensureSandAccessReader()).read(),
    getSandAccessFresh: async () => (await readSandAccessOnce(await sandAccessDeps())).access,
    getAuthStatus: async () => { const freshness = deps.currentAuthStatusFreshness(); const service = await deps.ensureCursorAuthService(); return { ...await settledStatus(() => service.getStatus()), freshness }; },
    login: async () => withService(async (service) => { const result = await service.login(); const settled = await deps.getAccountRuntime()?.whenIdle(); if (service.identityProvider !== "supabase") { await deps.resetMcpManager(); await deps.refreshHostMcp(); } return settled ?? result; }),
    cancelLogin: async () => withService(async (service) => { const result = await service.cancelLogin(); return await deps.getAccountRuntime()?.whenIdle() ?? result; }),
    logout: async () => withService(async (service) => { const result = await service.logout(); return await deps.getAccountRuntime()?.whenIdle() ?? result; }),
    updateAccountName: async (name: unknown) => {
      if (typeof name !== "string" || name.length > 200) throw new Error("updateCursorAccountName requires a bounded name string.");
      return await withService(async (service) => { const result = await service.updateDisplayName(name); return await deps.getAccountRuntime()?.whenIdle() ?? result; });
    },
    getAvatar: async () => withService(async (service) => { const status = await service.getStatus(); return status.kind !== "logged-in" || status.authId == null ? null : await deps.resolveAvatar(status.authId, status.profilePictureUrl); }),
    getWeeklyUsage: async () => withService(async (service) => service.identityProvider !== "supabase" && (await service.getStatus()).kind === "logged-in" ? await deps.fetchWeeklyUsage(tokenReader(service)) : null),
    getUsageSummary: async () => !await deps.isUsagePageEnabled() ? null : await withService(async (service) => service.identityProvider !== "supabase" && (await service.getStatus()).kind === "logged-in" ? await deps.fetchUsageSummary(tokenReader(service)) : null),
    getPrReviewPreferences: async () => withService(async (service) => service.identityProvider !== "supabase" && (await service.getStatus()).kind === "logged-in" ? await deps.fetchPrReviewPreferences(tokenReader(service)) : NO_SAND_PR_REVIEW_PREFERENCES),
    getPrivacyModeEnabled: async () => withService(async (service) => service.identityProvider !== "supabase" && (await service.getStatus()).kind === "logged-in" ? await deps.fetchPrivacyModeEnabled(tokenReader(service)) : true),
    cancelTrial: async () => !await deps.isUsagePageEnabled() ? { ok: false, message: "This isn’t available right now" } : await withService(async (service) => service.identityProvider !== "supabase" && (await service.getStatus()).kind === "logged-in" ? await deps.cancelTrial(tokenReader(service)) : { ok: false, message: "Sign in to Cursor to continue" }),
    invokeDashboardAction: async (raw: unknown) => {
      const request = parseDashboardActionRequest(raw);
      if (request == null) return { ok: false, message: `This action isn’t supported by this version of ${deps.productDisplayName ?? "Praxa"}` };
      return await withService(async (service) => service.identityProvider !== "supabase" && (await service.getStatus()).kind === "logged-in" ? await deps.invokeDashboardAction(tokenReader(service), request) : { ok: false, message: "Sign in to Cursor to continue" });
    },
  };
}

export function createTranscriptionManagerEnsure(deps: {
  readonly ensureCursorAuthService: () => Promise<AuthServicePort>;
  readonly getMachineId: () => Promise<string>;
  readonly createClient?: NonNullable<SandTranscriptionOptions["createClient"]>;
}) {
  let transcriptionManager: SandTranscriptionManager | undefined;
  return async (): Promise<SandTranscriptionManager> => {
    if (transcriptionManager != null) return transcriptionManager;
    const authService = await deps.ensureCursorAuthService();
    transcriptionManager = new SandTranscriptionManager({
      getCursorAccessToken: (options) => authService.getValidAccessToken(options),
      getMachineId: deps.getMachineId,
      ...(deps.createClient == null ? {} : { createClient: deps.createClient }),
    });
    return transcriptionManager;
  };
}
