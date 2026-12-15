import { readPraxaAgentConfiguration } from "../../shared/node/praxa-agent-client.js";
import type { PraxaPresenceAction, PraxaPresenceArguments, PraxaPresenceChallenge, PraxaPresenceFactor, PraxaPresenceResult, PraxaPresenceState, PraxaTotpEnrollment, PraxaTotpEnrollmentDisplay } from "../../shared/praxa-presence.js";
import type { ProductionServiceContext } from "../main-production-services.js";
import { SandPraxaAuthService, type PraxaMfaSession } from "./praxa-auth.js";

/** Native factor challenges remain bound to the original account, workspace and auth session. */
export function createProductionPraxaPresence(options: {
  readonly getContext: () => ProductionServiceContext | undefined;
}) {
  let generation = 0, disposed = false, busy = false;
  let lifetime = new AbortController();
  let owner: { readonly session: PraxaMfaSession; readonly assertCurrent: () => void } | undefined;
  let factors: readonly PraxaPresenceFactor[] = [];
  let challenge: PraxaPresenceChallenge | undefined;
  let enrollment: PraxaTotpEnrollment | undefined;
  let verified = false;
  const reset = () => {
    lifetime.abort(); lifetime = new AbortController(); generation++; busy = false;
    owner = undefined; factors = []; challenge = undefined; enrollment = undefined; verified = false;
  };
  const requireOwner = async (signal: AbortSignal, capturedGeneration: number) => {
    const retained = owner;
    if (retained) { retained.assertCurrent(); await retained.session.assertCurrent(); retained.assertCurrent(); return retained; }
    const captured = options.getContext();
    if (!captured || captured.settings.settingsStore.getBoxRuntime() !== "e2b") throw new Error("Use your shared Praxa workspace to verify this account.");
    const lifecycle = captured.accountLifecycle;
    const scope = lifecycle.getAccountScope(), epoch = lifecycle.getGeneration?.() ?? 0;
    const configuration = readPraxaAgentConfiguration(captured.env, captured.settings.settingsStore.getPraxaAgentConfiguration());
    if (!configuration) throw new Error("Configure your shared Praxa workspace before account verification.");
    const assertCurrent = () => {
      signal.throwIfAborted();
      const current = options.getContext();
      const currentConfiguration = current && readPraxaAgentConfiguration(current.env, current.settings.settingsStore.getPraxaAgentConfiguration());
      if (disposed || generation !== capturedGeneration || current !== captured || !scope
        || !lifecycle.isSignedIn() || lifecycle.isAccountDeparting() || lifecycle.getAccountScope() !== scope
        || (lifecycle.getGeneration?.() ?? 0) !== epoch || current?.settings.settingsStore.getBoxRuntime() !== "e2b"
        || currentConfiguration?.apiUrl !== configuration.apiUrl || currentConfiguration?.productId !== configuration.productId) {
        throw new Error("The signed-in account or workspace changed. Start account verification again.");
      }
    };
    assertCurrent();
    const service = await captured.requireAccount().getAuthService();
    assertCurrent();
    if (!(service instanceof SandPraxaAuthService)) throw new Error("Sign in with your Praxa account before account verification.");
    const session = await service.captureMfaSession({ assertCurrent, signal, productId: configuration.productId });
    assertCurrent();
    return owner = { session, assertCurrent };
  };
  const snapshot = (): PraxaPresenceState => ({ factors: factors.map(value => ({ ...value })),
    ...(challenge ? { challenge: { ...challenge } } : {}), ...(enrollment ? { totpEnrollment: { ...enrollment } } : {}), verified });
  return {
    reset,
    dispose() { reset(); disposed = true; },
    async dispatch(action: PraxaPresenceAction, args: PraxaPresenceArguments): Promise<PraxaPresenceResult> {
      if (disposed) throw new Error("Account verification is unavailable.");
      if (!["status", "challenge", "verify", "enrollTotp", "verifyTotpEnrollment", "cancelTotpEnrollment"].includes(action) || !args || typeof args !== "object"
        || Array.isArray(args) || Object.keys(args).some(key => !["factorId", "challengeId", "code", "enrollmentId"].includes(key))) {
        throw new Error("Choose a supported account verification action.");
      }
      if (busy) throw new Error("Wait for the current account verification step to finish.");
      const capturedGeneration = generation, signal = lifetime.signal;
      let display: PraxaTotpEnrollmentDisplay | undefined;
      busy = true;
      try {
        const captured = await requireOwner(signal, capturedGeneration);
        captured.assertCurrent();
        if (action === "status") {
          if (Object.keys(args).length) throw new Error("Refresh account verification without additional account data.");
          factors = await captured.session.listVerifiedFactors();
          captured.assertCurrent();
          enrollment = await captured.session.getTotpEnrollment(); captured.assertCurrent();
          if (challenge && (Date.parse(challenge.expiresAt) <= Date.now() || !factors.some(value => value.id === challenge!.factorId))) challenge = undefined;
        } else if (action === "challenge") {
          if (typeof args.factorId !== "string" || args.challengeId != null || args.code != null || args.enrollmentId != null) throw new Error("Choose an enrolled verification method.");
          verified = false; challenge = undefined;
          const next = await captured.session.challenge(args.factorId);
          captured.assertCurrent(); challenge = next;
          factors = await captured.session.listVerifiedFactors();
          captured.assertCurrent();
        } else if (action === "verify") {
          if (args.enrollmentId != null) throw new Error("Use the verification flow for the selected account method.");
          if (!challenge || typeof args.challengeId !== "string" || args.challengeId !== challenge.id
            || (args.factorId != null && args.factorId !== challenge.factorId)) throw new Error("Start a new account verification challenge.");
          if (typeof args.code !== "string" || !/^\d{6}$/.test(args.code.trim())) throw new Error("Enter the six-digit verification code.");
          // Supabase may consume a challenge even if its response is lost. Keep no replayable intent.
          challenge = undefined; verified = false;
          await captured.session.verify(args.challengeId, args.code);
          captured.assertCurrent(); verified = true;
        } else if (action === "enrollTotp") {
          if (Object.keys(args).length) throw new Error("Start authenticator setup without additional account data.");
          challenge = undefined; verified = false;
          const setup = await captured.session.enrollTotp(); captured.assertCurrent();
          enrollment = setup.enrollment; display = setup.display;
        } else if (action === "verifyTotpEnrollment") {
          if (!enrollment || typeof args.enrollmentId !== "string" || args.enrollmentId !== enrollment.id || args.factorId != null || args.challengeId != null
            || typeof args.code !== "string" || !/^\d{6}$/.test(args.code.trim())) throw new Error("Enter the six-digit code for the original authenticator setup.");
          verified = false; challenge = undefined;
          await captured.session.verifyTotpEnrollment(args.enrollmentId, args.code); captured.assertCurrent();
          enrollment = await captured.session.getTotpEnrollment(); captured.assertCurrent();
          factors = await captured.session.listVerifiedFactors(); captured.assertCurrent(); verified = true;
        } else {
          if (!enrollment || typeof args.enrollmentId !== "string" || args.enrollmentId !== enrollment.id || args.factorId != null || args.challengeId != null || args.code != null) {
            throw new Error("Choose the original unfinished authenticator setup to discard it.");
          }
          await captured.session.cancelTotpEnrollment(args.enrollmentId); captured.assertCurrent();
          enrollment = undefined; verified = false;
          factors = await captured.session.listVerifiedFactors(); captured.assertCurrent();
        }
        await captured.session.assertCurrent(); captured.assertCurrent();
        return { ...snapshot(), ...(display ? { enrollmentDisplay: display } : {}) };
      } catch (error) {
        if (signal.aborted || generation !== capturedGeneration) throw new Error("The signed-in account changed. Start account verification again.");
        throw error;
      } finally { display = undefined; if (generation === capturedGeneration) busy = false; }
    },
  };
}
