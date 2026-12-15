import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CanonicalVaultAction, CanonicalVaultArguments, CanonicalVaultBridge, CanonicalVaultState } from "../../../../source/shared/canonical-vault";
import type { PraxaPresenceAction, PraxaPresenceBridge, PraxaPresenceState, PraxaTotpEnrollmentDisplay } from "../../../../source/shared/praxa-presence";
import { SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { CursorIcon } from "./CursorIcon";
import "./canonical-vault.css";

export interface CanonicalVaultPanelProps {
  readonly agentId: string;
  readonly accountGeneration: number;
  readonly bridge?: CanonicalVaultBridge;
  readonly presenceBridge?: PraxaPresenceBridge;
}
function VaultContent({ agentId, bridge, presenceBridge }: Omit<CanonicalVaultPanelProps, "accountGeneration">) {
  const alive = useRef(false), sequence = useRef(0), busy = useRef(false);
  const codeInput = useRef<HTMLInputElement>(null);
  const enrollmentCodeInput = useRef<HTMLInputElement>(null);
  const setupKeyInput = useRef<HTMLInputElement>(null), setupUriInput = useRef<HTMLTextAreaElement>(null);
  const setupDisplay = useRef<PraxaTotpEnrollmentDisplay | null>(null);
  const [showSetupDisplay, setShowSetupDisplay] = useState(false);
  const presenceRequest = useRef<{ code?: string } | null>(null);
  const [state, setState] = useState<CanonicalVaultState | null>(null);
  const [presence, setPresence] = useState<PraxaPresenceState | null>(null);
  const [factorId, setFactorId] = useState("");
  const [presenceError, setPresenceError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cookieSessionId, setCookieSessionId] = useState("");
  const [cookieItemId, setCookieItemId] = useState("");
  const clearSetupDisplay = (update = true) => {
    setupDisplay.current = null;
    if (setupKeyInput.current) setupKeyInput.current.value = "";
    if (setupUriInput.current) setupUriInput.current.value = "";
    if (update) setShowSetupDisplay(false);
  };
  const run = async (action: CanonicalVaultAction, label: string, extra?: Omit<CanonicalVaultArguments, "agentId">) => {
    if (!bridge || busy.current) return;
    busy.current = true;
    const request = ++sequence.current;
    setPending(label); setError(null);
    try {
      const [vaultResult, presenceResult] = await Promise.allSettled([
        bridge.dispatch(action, { agentId, ...extra }),
        action === "status" && presenceBridge ? presenceBridge.dispatch("status", {}) : Promise.resolve(null),
      ]);
      if (!alive.current || request !== sequence.current) return;
      if (presenceResult.status === "fulfilled" && presenceResult.value) {
        // Status is metadata only. Never retain an unexpected sensitive setup response.
        const { enrollmentDisplay: _ignored, ...metadata } = presenceResult.value;
        setPresence(metadata); setPresenceError(null);
        if (setupDisplay.current?.enrollmentId !== metadata.totpEnrollment?.id) clearSetupDisplay();
      } else if (presenceResult.status === "rejected") {
        setPresenceError("Account verification methods could not be refreshed. Try again.");
      }
      if (vaultResult.status === "rejected") throw vaultResult.reason;
      if (vaultResult.value.agentId === agentId) setState(vaultResult.value);
    } catch (cause) {
      // The trusted native service exposes only fixed, bounded user errors.
      if (alive.current && request === sequence.current) setError(cause instanceof Error && cause.message ? cause.message.slice(0, 500) : "The shared vault could not be refreshed. Try again.");
    } finally {
      if (alive.current && request === sequence.current) { busy.current = false; setPending(null); }
    }
  };
  const runPresence = async (action: PraxaPresenceAction, args: { factorId?: string; challengeId?: string; code?: string; enrollmentId?: string }) => {
    if (!presenceBridge || busy.current) { args.code = undefined; return; }
    busy.current = true;
    const request = ++sequence.current;
    presenceRequest.current = args;
    if (codeInput.current) codeInput.current.value = "";
    if (enrollmentCodeInput.current) enrollmentCodeInput.current.value = "";
    clearSetupDisplay();
    setPending(action === "enrollTotp" ? "Preparing authenticator setup…" : action === "verifyTotpEnrollment" ? "Completing authenticator setup…"
      : action === "cancelTotpEnrollment" ? "Discarding unfinished setup…" : action === "status" ? "Checking original setup…"
        : action === "challenge" ? "Starting account verification…" : "Verifying account…");
    setPresenceError(null); setError(null);
    // A consumed or uncertain challenge must never be automatically retried.
    setPresence(previous => previous ? { ...previous, challenge: undefined, verified: false } : previous);
    try {
      const response = await presenceBridge.dispatch(action, args).finally(() => { args.code = undefined; });
      if (!alive.current || request !== sequence.current) return;
      const { enrollmentDisplay, ...next } = response;
      if (action === "enrollTotp" && enrollmentDisplay && enrollmentDisplay.enrollmentId === next.totpEnrollment?.id
        && Date.parse(enrollmentDisplay.expiresAt) > Date.now()) {
        // The one-time setup secret lives only in this explicit display ref and DOM inputs.
        setupDisplay.current = enrollmentDisplay; setShowSetupDisplay(true);
      }
      setPresence(next);
      if ((action === "verify" || action === "verifyTotpEnrollment") && next.verified && bridge) {
        // Refresh metadata only. The user still chooses whether to import.
        try {
          const refreshed = await bridge.dispatch("status", { agentId });
          if (alive.current && request === sequence.current && refreshed.agentId === agentId) setState(refreshed);
        } catch {
          if (alive.current && request === sequence.current) setError("The account was verified, but vault status could not be refreshed. Refresh before importing.");
        }
      }
    } catch {
      if (alive.current && request === sequence.current) {
        setPresenceError(action === "enrollTotp" ? "Authenticator setup could not be completed. Check the original setup before starting another."
          : action === "verifyTotpEnrollment" ? "Authenticator verification could not be completed. Check the original setup before submitting another code."
            : action === "cancelTotpEnrollment" ? "The original setup discard needs its outcome checked. It will not be repeated automatically."
              : action === "challenge" ? "Account verification could not be started. Refresh the methods and try again."
                : "Account verification could not be completed. Start a new verification challenge before trying again.");
        if (action === "enrollTotp" || action === "verifyTotpEnrollment" || action === "cancelTotpEnrollment") {
          try {
            const { enrollmentDisplay: _ignored, ...metadata } = await presenceBridge.dispatch("status", {});
            if (alive.current && request === sequence.current) setPresence(metadata);
          } catch { /* Preserve metadata; an uncertain mutation is never retried. */ }
        }
      }
    } finally {
      args.code = undefined;
      if (presenceRequest.current === args) presenceRequest.current = null;
      if (alive.current && request === sequence.current) { busy.current = false; setPending(null); }
    }
  };
  useEffect(() => {
    alive.current = true; busy.current = false;
    void run("status", "Loading shared vault…");
    return () => {
      if (codeInput.current) codeInput.current.value = "";
      if (enrollmentCodeInput.current) enrollmentCodeInput.current.value = "";
      clearSetupDisplay(false);
      if (presenceRequest.current) presenceRequest.current.code = undefined;
      presenceRequest.current = null;
      alive.current = false; sequence.current++; busy.current = false;
    };
  }, [agentId, bridge, presenceBridge]);
  useEffect(() => { if (codeInput.current) { codeInput.current.value = ""; codeInput.current.focus(); } }, [presence?.challenge?.id]);
  useLayoutEffect(() => {
    const display = setupDisplay.current;
    if (!showSetupDisplay || !display || display.enrollmentId !== presence?.totpEnrollment?.id) return;
    if (setupKeyInput.current) setupKeyInput.current.value = display.secret;
    if (setupUriInput.current) setupUriInput.current.value = display.uri;
    const timer = setTimeout(() => clearSetupDisplay(), Math.max(0, Math.min(600_000, Date.parse(display.expiresAt) - Date.now())));
    return () => {
      clearTimeout(timer);
      if (setupKeyInput.current) setupKeyInput.current.value = "";
      if (setupUriInput.current) setupUriInput.current.value = "";
    };
  }, [showSetupDisplay, presence?.totpEnrollment?.id]);
  useEffect(() => {
    const enrollment = presence?.totpEnrollment;
    if (!enrollment?.canVerify) return;
    const timer = setTimeout(() => setPresence(previous => previous?.totpEnrollment?.id === enrollment.id
      ? { ...previous, totpEnrollment: { ...previous.totpEnrollment, canVerify: false } } : previous),
    Math.max(0, Math.min(600_000, Date.parse(enrollment.expiresAt) - Date.now())));
    return () => clearTimeout(timer);
  }, [presence?.totpEnrollment?.id, presence?.totpEnrollment?.canVerify]);
  const disabled = pending !== null || !bridge;
  const selectedFactor = presence?.factors.find(factor => factor.id === factorId);
  const cookieSession = state?.cookieSessions?.find(session => session.operationId === cookieSessionId);
  const cookieItems = state?.items.filter(item => item.state === "active" && item.itemClass !== "payment_method" && item.websiteOrigin === cookieSession?.origin) ?? [];
  const cookieItem = cookieItems.find(item => item.id === cookieItemId);
  return <section className="cw-canonical-vault" aria-label="Shared Praxa vault" aria-busy={pending !== null}>
    <div className="cw-canonical-vault__heading"><CursorIcon name="shield" size={22} /><div><h3>Shared passwords</h3><p>Your account vault is available across desktop and mobile.</p></div>
      <button type="button" disabled={disabled} onClick={() => { void run("status", "Refreshing shared vault…"); }}>Refresh</button>
    </div>
    <p>Choose a CSV exported from Google Password Manager, Safari, or Apple Passwords. Praxa asks for approval before storing those passwords in your protected account vault.</p>
    <p className="cw-canonical-vault__footnote">Hosted password import requires recent verification with an enrolled account sign-in factor. Import approval does not replace that verification.</p>
    {presenceBridge && <div className="cw-canonical-vault__presence-controls">
      <h3>Verify account</h3>
      {presence?.factors.length ? <>
        <label>Enrolled verification method<SandSelect ariaLabel="Enrolled verification method" value={factorId} disabled={disabled} onValueChange={value => { if (value !== factorId) { setFactorId(value); if (codeInput.current) codeInput.current.value = ""; } }} options={[
          { value: "", label: "Choose a verification method" },
          ...presence.factors.map(factor => ({ value: factor.id, label: `${factor.friendlyName || (factor.type === "totp" ? "Authenticator app" : "Phone")}${factor.friendlyName ? ` · ${factor.type === "totp" ? "Authenticator" : "SMS"}` : ""}` })),
        ]} /></label>
        <button aria-label="Verify account" type="button" disabled={disabled || !selectedFactor} onClick={() => { if (selectedFactor) void runPresence("challenge", { factorId: selectedFactor.id }); }}>Verify</button>
        {selectedFactor?.type === "phone" && <p className="cw-canonical-vault__footnote">Clicking Verify sends a code to your enrolled phone.</p>}
      </> : presence && !presence.totpEnrollment && <>
        <p>Add an authenticator app to verify your Praxa account before importing hosted passwords.</p>
        <p className="cw-canonical-vault__footnote">Completing setup signs out your other account sessions. Password imports still require their own approval.</p>
        <button aria-label="Set up authenticator" type="button" disabled={disabled} onClick={() => { void runPresence("enrollTotp", {}); }}>Setup</button>
      </>}
      {presence?.totpEnrollment && <div className="cw-canonical-vault__totp-setup" aria-label="Authenticator setup">
        <h3>Authenticator setup</h3>
        {showSetupDisplay && setupDisplay.current?.enrollmentId === presence.totpEnrollment.id ? <div className="cw-canonical-vault__setup-display sentry-mask" data-private="true">
          <p>In your authenticator app, add an account manually. Use this setup key with time-based codes, six digits, and a 30-second interval. Name the account Praxa.</p>
          <label>Setup key<input ref={setupKeyInput} className="cw-canonical-vault__setup-key" type="text" readOnly autoComplete="off" spellCheck={false} aria-label="Authenticator setup key" /></label>
          <label>Authenticator setup URI<textarea ref={setupUriInput} readOnly rows={3} autoComplete="off" spellCheck={false} aria-label="Authenticator setup URI" /></label>
          <p className="cw-canonical-vault__footnote">This key is shown only in this setup view. It is cleared when you submit a code, close the view, or at {new Date(presence.totpEnrollment.expiresAt).toLocaleTimeString()}.</p>
        </div> : presence.totpEnrollment.canVerify && <p>The setup key is hidden. Enter a code if you already added it to your authenticator app, or discard this unfinished setup and start again.</p>}
        {presence.totpEnrollment.canVerify && <form onSubmit={event => {
          event.preventDefault();
          let code = enrollmentCodeInput.current?.value ?? "";
          if (enrollmentCodeInput.current) enrollmentCodeInput.current.value = "";
          if (!/^\d{6}$/.test(code)) { code = ""; setPresenceError("Enter the six-digit code from your new authenticator."); return; }
          const args = { enrollmentId: presence.totpEnrollment!.id, code };
          code = "";
          void runPresence("verifyTotpEnrollment", args);
        }}>
          <label>Code from your new authenticator<input ref={enrollmentCodeInput} type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required disabled={disabled} onInput={event => { event.currentTarget.value = event.currentTarget.value.replace(/\D/g, "").slice(0, 6); }} /></label>
          <button aria-label="Verify authenticator setup" type="submit" disabled={disabled}>Verify</button>
        </form>}
        {!presence.totpEnrollment.canVerify && <p className="cw-canonical-vault__footnote">The original setup is {presence.totpEnrollment.state.replaceAll("_", " ")}. Check its result before taking another action. Verification requests are bounded and never replayed automatically.</p>}
        <div className="cw-canonical-vault__actions">
          <button aria-label="Check original setup" type="button" disabled={disabled} onClick={() => { void runPresence("status", {}); }}>Check</button>
          <button aria-label="Discard unfinished setup" type="button" disabled={disabled || !presence.totpEnrollment.canCancel} onClick={() => { void runPresence("cancelTotpEnrollment", { enrollmentId: presence.totpEnrollment!.id }); }}>Discard</button>
        </div>
      </div>}
      {presence?.challenge && presence.challenge.factorId === factorId && <form onSubmit={event => {
        event.preventDefault();
        let code = codeInput.current?.value ?? "";
        if (codeInput.current) codeInput.current.value = "";
        if (!/^\d{6}$/.test(code)) { code = ""; setPresenceError("Enter the six-digit verification code."); return; }
        const args = { challengeId: presence.challenge!.id, code };
        code = "";
        void runPresence("verify", args);
      }}>
        <p>{presence.challenge.type === "phone" ? "Enter the code sent to your enrolled phone." : "Enter the current code from your authenticator app."}</p>
        <label>Six-digit code<input ref={codeInput} type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required disabled={disabled} onInput={event => { event.currentTarget.value = event.currentTarget.value.replace(/\D/g, "").slice(0, 6); }} /></label>
        <button aria-label="Submit code" type="submit" disabled={disabled}>Submit</button>
        <p className="cw-canonical-vault__footnote">Expires at {new Date(presence.challenge.expiresAt).toLocaleTimeString()}. The code is cleared after submission.</p>
      </form>}
      {presence?.verified && <p role="status">Account verification was accepted. Choose Import when ready; vault permissions still apply.</p>}
      {presenceError && <p className="cw-canonical-vault__error" role="alert">{presenceError}</p>}
    </div>}
    <div className="cw-canonical-vault__actions">
      <button aria-label="Import password CSV" type="button" disabled={disabled || !state?.passwordImportAvailable} onClick={() => { void run("importPasswords", "Importing passwords…"); }}><CursorIcon name="plus" size={14} />Import</button>
    </div>
    {state?.cookieSupportAvailable ? <div className="cw-canonical-vault__cookie-controls">
      <h3>Browser cookies</h3><p>Take control of your Praxa Computer browser on the website, then choose that session and its exact saved account. Select an exported JSON file with up to 64 cookies.</p>
      <label>Controlled browser<SandSelect ariaLabel="Controlled browser" value={cookieSessionId} disabled={disabled} onValueChange={value => { if (value !== cookieSessionId) { setCookieSessionId(value); setCookieItemId(""); } }} options={[
        { value: "", label: "Choose a browser session" },
        ...(state.cookieSessions?.map(session => ({ value: session.operationId, label: `${session.origin} · expires ${new Date(session.expiresAt).toLocaleTimeString()}` })) ?? []),
      ]} /></label>
      <label>Saved website account<SandSelect ariaLabel="Saved website account" value={cookieItemId} disabled={disabled || !cookieSession} onValueChange={setCookieItemId} options={[
        { value: "", label: "Choose the exact account" }, ...cookieItems.map(item => ({ value: item.id, label: `${item.label}${item.accountLabel ? ` · ${item.accountLabel}` : ""}` })),
      ]} /></label>
      <button aria-label="Choose cookie JSON" type="button" disabled={disabled || !state.cookieImportAvailable || !cookieSession || !cookieItem} onClick={() => { if (cookieSession && cookieItem) void run("importCookies", "Importing browser cookies…", { cookieImport: { takeoverOperationId: cookieSession.operationId, itemId: cookieItem.id, expectedItemRevision: cookieItem.revision } }); }}>Import</button>
      {!state.cookieSessions?.length && <p className="cw-canonical-vault__footnote">No current browser control lease was returned. Take control in the Computer view, then refresh here.</p>}
      {cookieSession && !cookieItems.length && <p className="cw-canonical-vault__footnote">No active vault account matches this exact website. Import its password first or choose the matching website in your controlled browser.</p>}
    </div> : <p className="cw-canonical-vault__footnote">Protected cookie import is unavailable in this desktop session.</p>}
    {state?.lock.state !== "unlocked" && state && <p role="status">The shared vault is {state.lock.state}. Recover it through your account’s protected vault controls before importing.</p>}
    {!!state?.pendingImports.length && <div className="cw-canonical-vault__pending"><p>The previous import needs its outcome checked. It will not be resubmitted.</p>
      {state.pendingImports.map((item, index) => <div key={`${item.origin}:${index}`}><p><strong>{item.label}</strong> · {item.origin}</p>
        {item.state === "custody_requested" && <p className="cw-canonical-vault__footnote">{item.failure
          ? `Original request diagnostic: ${item.failure.code}${item.failure.status ? ` (HTTP ${item.failure.status})` : ""}. Its outcome remains unconfirmed.`
          : "The original response code was not recorded. An inventory check cannot recover it."}</p>}
      </div>)}
      <button aria-label="Check original import" type="button" disabled={disabled} onClick={() => { void run("reconcileImports", "Checking original import…"); }}>Check</button>
    </div>}
    {state?.pendingCookieImport && <div className="cw-canonical-vault__pending"><p>The original cookie import for {state.pendingCookieImport.origin} is {state.pendingCookieImport.state.replaceAll("_", " ")}. Its data will not be replayed.</p>
      <button aria-label="Check original cookie import" type="button" disabled={disabled} onClick={() => { void run("reconcileImports", "Checking original cookie import…"); }}>Check</button>
    </div>}
    {state && <div className="cw-canonical-vault__items">{state.items.length ? state.items.map(item => <div className="cw-canonical-vault__item" key={item.id}>
      <div><strong>{item.label}</strong><small>{item.accountLabel || item.websiteOrigin}</small><small>{item.websiteOrigin} · {item.storage === "hosted" ? "Shared vault" : item.storage === "device" ? "Device reference" : "Protected provider"} · {item.state}</small></div>
      <button type="button" disabled={disabled} aria-label={`Remove ${item.label} from shared vault`} onClick={() => { void run("removeItem", "Removing vault item…", { itemId: item.id, expectedRevision: item.revision }); }}><CursorIcon name="trash" size={16} /></button>
    </div>) : <p>No shared vault items were returned for this account.</p>}</div>}
    {state?.notices.map((notice, index) => <p className="cw-canonical-vault__notice" role="status" key={index}>{notice}</p>)}
    {pending && <p role="status">{pending}</p>}
    {error && <p className="cw-canonical-vault__error" role="alert">{error}</p>}
    {!bridge && <p role="status">Shared vault controls are unavailable in this desktop session.</p>}
    <p className="cw-canonical-vault__footnote">Passwords stay out of chat. Importing does not grant unattended access; website use keeps its account, origin and approval checks.</p>
  </section>;
}
export function CanonicalVaultPanel({ accountGeneration, ...props }: CanonicalVaultPanelProps) {
  return <VaultContent key={`${accountGeneration}:${props.agentId}`} {...props} />;
}
