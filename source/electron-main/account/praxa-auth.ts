import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { AutomationLeaseTimeoutError, withAutomationFileLock } from "../../shared/node/automation-process-lease.js";
import type { AuthServicePort } from "./cursor-auth-wiring.js";
import type { CursorSecretStore, SandAuthStatus } from "./cursor-auth.js";
import type { PraxaPresenceChallenge, PraxaPresenceFactor, PraxaTotpEnrollment, PraxaTotpEnrollmentDisplay } from "../../shared/praxa-presence.js";

export interface PraxaAuthConfig {
  readonly supabaseUrl: string;
  readonly publishableKey: string;
  readonly apiOrigin?: string;
  readonly provider: "google" | "apple";
}

function secureOrigin(value: string, label: string): string {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")
    || (url.protocol !== "https:" && !(loopback && url.protocol === "http:"))) {
    throw new Error(`${label} must be an HTTPS origin (HTTP is allowed for loopback).`);
  }
  return url.origin;
}

function jwtPayload(value: string): Record<string, unknown> | undefined {
  try { return JSON.parse(Buffer.from(value.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>; }
  catch { return undefined; }
}

export function readPraxaAuthConfig(env: NodeJS.ProcessEnv = process.env): PraxaAuthConfig {
  const supabaseUrl = env.EXPO_PUBLIC_SUPABASE_URL?.trim() || env.SUPABASE_URL?.trim();
  const publishableKey = env.EXPO_PUBLIC_SUPABASE_KEY?.trim() || env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!supabaseUrl || !publishableKey) throw new Error("Praxa sign-in requires EXPO_PUBLIC_SUPABASE_URL and a Supabase public key.");
  if (publishableKey.startsWith("sb_secret_") || jwtPayload(publishableKey)?.role === "service_role") {
    throw new Error("Praxa desktop sign-in requires a public Supabase key, never a service-role key.");
  }
  const provider = env.PRAXA_AUTH_PROVIDER?.trim() || "google";
  if (provider !== "google" && provider !== "apple") throw new Error("PRAXA_AUTH_PROVIDER must be google or apple.");
  const apiOrigin = env.PRAXA_API_ORIGIN?.trim();
  return {
    supabaseUrl: secureOrigin(supabaseUrl, "Supabase URL"), publishableKey, provider,
    ...(apiOrigin ? { apiOrigin: secureOrigin(apiOrigin, "Praxa API URL") } : {}),
  };
}

export function praxaSessionSecretKey(supabaseUrl: string): string {
  return `praxa-supabase-session-${createHash("sha256").update(supabaseUrl).digest("hex").slice(0, 24)}`;
}

export interface PraxaAuthLoopback {
  readonly redirectUrl: string;
  readonly code: Promise<string>;
  close(): void;
}
export interface PraxaAuthLoopbackOptions { readonly signal: AbortSignal; readonly timeoutMs: number }

/** One unguessable callback path per attempt; the PKCE verifier stays in the main process. */
export async function startPraxaAuthLoopback(options: PraxaAuthLoopbackOptions): Promise<PraxaAuthLoopback> {
  options.signal.throwIfAborted();
  const callbackPath = `/auth/callback/${randomBytes(24).toString("hex")}`;
  let resolveCode!: (code: string) => void;
  let rejectCode!: (error: Error) => void;
  const code = new Promise<string>((resolve, reject) => { resolveCode = resolve; rejectCode = reject; });
  // A browser-open error can occur before the caller starts awaiting the code.
  void code.catch(() => {});
  let settled = false;
  let redirectUrl = "";
  // Browsers share loopback cookies across ports; other local apps can exceed
  // Node's default 16 KiB header limit before this callback is dispatched.
  const server = createServer({ maxHeaderSize: 64 * 1024 }, (request, response) => {
    let url: URL;
    try { url = new URL(request.url ?? "/", redirectUrl); }
    catch { response.writeHead(400); response.end(); return; }
    if (request.method !== "GET" || request.headers.host !== new URL(redirectUrl).host || url.pathname !== callbackPath || settled) {
      response.writeHead(404); response.end(); return;
    }
    const authCode = url.searchParams.get("code");
    const failed = url.searchParams.has("error") || !authCode || authCode.length > 8192;
    response.writeHead(failed ? 400 : 200, {
      "content-type": "text/plain; charset=utf-8", "cache-control": "no-store",
      "content-security-policy": "default-src 'none'", "referrer-policy": "no-referrer",
    });
    response.end(failed ? "Sign-in did not finish. Return to Praxa and try again." : "Return to Praxa to finish signing in.");
    settled = true;
    if (failed) rejectCode(new Error("Praxa sign-in was declined or the callback was invalid."));
    else resolveCode(authCode);
    cleanup();
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const abort = () => close();
  function cleanup(): void {
    if (timer != null) clearTimeout(timer);
    options.signal.removeEventListener("abort", abort);
    server.close();
  }
  function close(): void {
    if (!settled) { settled = true; rejectCode(new Error("Praxa sign-in was cancelled or timed out.")); }
    cleanup();
  }
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => { server.removeListener("error", reject); resolve(); });
  });
  const address = server.address();
  if (address == null || typeof address === "string") { close(); throw new Error("Could not open the Praxa sign-in callback."); }
  redirectUrl = `http://127.0.0.1:${address.port}${callbackPath}`;
  options.signal.addEventListener("abort", abort, { once: true });
  timer = setTimeout(close, options.timeoutMs);
  timer.unref();
  if (options.signal.aborted) close();
  return { redirectUrl, code, close };
}

interface PraxaUser { readonly id: string; readonly email?: string; readonly user_metadata?: Record<string, unknown> }
interface StoredSession {
  readonly schemaVersion: 1;
  readonly origin: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: number;
  readonly user: PraxaUser;
}
export interface SandPraxaAuthServiceOptions {
  readonly openExternal: (url: string) => void | Promise<void>;
  readonly secrets: CursorSecretStore;
  readonly env?: NodeJS.ProcessEnv;
  readonly config?: PraxaAuthConfig;
  readonly fetch?: typeof fetch;
  readonly startLoopback?: (options: PraxaAuthLoopbackOptions) => Promise<PraxaAuthLoopback>;
  readonly now?: () => number;
  readonly loginTimeoutMs?: number;
  readonly requestTimeoutMs?: number;
  /** The profile's sand-secrets.json path; shared by its GUI and background worker. */
  readonly sessionLockPath?: string;
  /** How long a user-initiated sign-out waits for the shared session lock before reporting signed out anyway. */
  readonly clearLockTimeoutMs?: number;
  /** How long any session operation waits for the shared lock before proceeding without it (a sibling holds it
   * only for one short operation; a longer hold means that process is wedged and must not block the user). */
  readonly lockWaitTimeoutMs?: number;
}

class PraxaAuthHttpError extends Error {
  constructor(readonly status: number) { super(`Praxa authentication request failed (${status}).`); }
}
class SupersededAuthError extends Error { constructor() { super("Praxa authentication operation was superseded."); } }
const SIGNED_OUT: SandAuthStatus = { kind: "logged-out" };
/** Longer than one sibling operation (a 15s request plus disk work), shorter than a user gives up. */
const DEFAULT_LOCK_WAIT_MS = 20_000;
const MFA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOTP_NAME_PREFIX = "Praxa desktop authenticator ";
interface TotpEnrollmentJournal {
  readonly version: 1;
  readonly userId: string;
  readonly sessionId: string;
  readonly productId: string;
  readonly id: string;
  readonly factorId?: string;
  readonly friendlyName: string;
  readonly state: PraxaTotpEnrollment["state"];
  readonly expiresAt: number;
  readonly attempts: number;
}
interface AccountMfaFactor {
  readonly id: string;
  readonly type: string;
  readonly state: "verified" | "unverified";
  readonly friendlyName: string | null;
}

/** This capability stays native and is bound to one authenticated Supabase session. */
export interface PraxaMfaSession {
  readonly userId: string;
  assertCurrent(): Promise<void>;
  listVerifiedFactors(): Promise<readonly PraxaPresenceFactor[]>;
  challenge(factorId: string): Promise<PraxaPresenceChallenge>;
  verify(challengeId: string, code: string): Promise<void>;
  getTotpEnrollment(): Promise<PraxaTotpEnrollment | undefined>;
  enrollTotp(): Promise<{ readonly enrollment: PraxaTotpEnrollment; readonly display: PraxaTotpEnrollmentDisplay }>;
  verifyTotpEnrollment(enrollmentId: string, code: string): Promise<void>;
  cancelTotpEnrollment(enrollmentId: string): Promise<void>;
}

function mfaSessionId(accessToken: string): string {
  // Session identity is an equality fence, never evidence of AAL/AMR or presence.
  const id = jwtPayload(accessToken)?.session_id;
  if (typeof id !== "string" || !MFA_ID.test(id)) throw new Error("Sign in again before verifying this account.");
  return id;
}

function verifiedFactors(raw: unknown, expectedUserId: string): readonly PraxaPresenceFactor[] {
  if (userFromPayload(raw).id !== expectedUserId) throw new Error("The account verification changed. Start again.");
  const factors = Reflect.get(raw as object, "factors");
  if (factors == null) return [];
  if (!Array.isArray(factors) || factors.length > 100) throw new Error("Account verification methods could not be read.");
  const seen = new Set<string>();
  return factors.flatMap((factor: unknown) => {
    if (!factor || typeof factor !== "object") return [];
    const id = Reflect.get(factor, "id"), type = Reflect.get(factor, "factor_type");
    if (Reflect.get(factor, "status") !== "verified" || (type !== "totp" && type !== "phone")
      || typeof id !== "string" || !MFA_ID.test(id) || seen.has(id)) return [];
    seen.add(id);
    const name = Reflect.get(factor, "friendly_name");
    return [{ id, type, friendlyName: typeof name === "string" ? name.startsWith(TOTP_NAME_PREFIX)
      ? "Praxa desktop authenticator" : name.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 160) : null }];
  });
}

function accountFactors(raw: unknown, expectedUserId: string): readonly AccountMfaFactor[] {
  if (userFromPayload(raw).id !== expectedUserId) throw new Error("The signed-in account changed. Start account verification again.");
  const factors = Reflect.get(raw as object, "factors");
  if (factors == null) return [];
  if (!Array.isArray(factors) || factors.length > 100) throw new Error("Account verification methods could not be read.");
  return factors.flatMap((factor: unknown) => {
    if (!factor || typeof factor !== "object") return [];
    const id = Reflect.get(factor, "id"), type = Reflect.get(factor, "factor_type"), state = Reflect.get(factor, "status");
    if (typeof id !== "string" || !MFA_ID.test(id) || typeof type !== "string" || (state !== "verified" && state !== "unverified")) return [];
    const name = Reflect.get(factor, "friendly_name");
    return [{ id, type, state, friendlyName: typeof name === "string" ? name : null }];
  });
}

function totpDisplay(raw: unknown, expectedName: string): { readonly factorId: string; readonly secret: string; readonly uri: string } {
  if (!raw || typeof raw !== "object") throw new Error("Authenticator setup returned an invalid response. Check the original setup before trying again.");
  const id = Reflect.get(raw, "id"), totp = Reflect.get(raw, "totp");
  if (typeof id !== "string" || !MFA_ID.test(id) || Reflect.get(raw, "type") !== "totp"
    || Reflect.get(raw, "friendly_name") !== expectedName || !totp || typeof totp !== "object") {
    throw new Error("Authenticator setup returned an invalid response. Check the original setup before trying again.");
  }
  const secret = Reflect.get(totp, "secret"), uri = Reflect.get(totp, "uri");
  if (typeof secret !== "string" || !/^[A-Z2-7]{16,128}$/.test(secret) || typeof uri !== "string" || uri.length > 4096) {
    throw new Error("Authenticator setup returned unreadable account data. Check the original setup.");
  }
  let parsed: URL;
  try { parsed = new URL(uri); } catch { throw new Error("Authenticator setup returned unreadable account data. Check the original setup."); }
  if (parsed.protocol !== "otpauth:" || parsed.hostname !== "totp" || parsed.username || parsed.password || parsed.port || parsed.hash
    || parsed.searchParams.getAll("secret").length !== 1 || parsed.searchParams.get("secret") !== secret
    || (parsed.searchParams.get("algorithm") ?? "SHA1") !== "SHA1" || (parsed.searchParams.get("digits") ?? "6") !== "6"
    || (parsed.searchParams.get("period") ?? "30") !== "30" || parsed.searchParams.get("issuer") !== "Praxa"
    || [...parsed.searchParams.keys()].some(key => !["secret", "issuer", "algorithm", "digits", "period"].includes(key))
    || [...new Set(parsed.searchParams.keys())].some(key => parsed.searchParams.getAll(key).length !== 1)) {
    throw new Error("Authenticator setup returned an unsupported account format. Check the original setup.");
  }
  return { factorId: id, secret, uri };
}

function userFromPayload(raw: unknown): PraxaUser {
  if (raw == null || typeof raw !== "object" || typeof (raw as PraxaUser).id !== "string" || !(raw as PraxaUser).id) {
    throw new Error("Praxa authentication did not return a valid user.");
  }
  const user = raw as PraxaUser;
  return { id: user.id, ...(typeof user.email === "string" ? { email: user.email } : {}),
    ...(user.user_metadata && typeof user.user_metadata === "object" ? { user_metadata: user.user_metadata } : {}) };
}

export class SandPraxaAuthService implements AuthServicePort {
  readonly identityProvider = "supabase" as const;
  readonly config: PraxaAuthConfig;
  private readonly secretKey: string;
  private readonly listeners = new Set<(status: SandAuthStatus) => void>();
  private epoch = 0;
  private lifetime = new AbortController();
  private loginPending = false;
  private session: StoredSession | null | undefined;
  private storedRaw: string | null | undefined;
  private revokedStoredRaw: string | null | undefined;
  private disposed = false;
  private validatedAccessToken: string | undefined;
  private loggedOutStatus: SandAuthStatus = SIGNED_OUT;
  private mutationTail: Promise<unknown> = Promise.resolve();
  private sessionOperationTail: Promise<unknown> = Promise.resolve();
  private sessionCheck: { epoch: number; promise: Promise<StoredSession | null> } | undefined;

  constructor(private readonly options: SandPraxaAuthServiceOptions) {
    // Normalize and apply the same key restrictions to explicit configuration too.
    const configured = options.config;
    this.config = configured == null ? readPraxaAuthConfig(options.env) : readPraxaAuthConfig({
      EXPO_PUBLIC_SUPABASE_URL: configured.supabaseUrl, EXPO_PUBLIC_SUPABASE_KEY: configured.publishableKey,
      PRAXA_AUTH_PROVIDER: configured.provider, ...(configured.apiOrigin == null ? {} : { PRAXA_API_ORIGIN: configured.apiOrigin }),
    });
    this.secretKey = praxaSessionSecretKey(this.config.supabaseUrl);
  }

  subscribe(listener: (status: SandAuthStatus) => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  dispose(): void {
    this.advance();
    this.disposed = true;
    this.loginPending = false;
    this.session = null;
    this.validatedAccessToken = undefined;
    this.listeners.clear();
  }
  private emit(status: SandAuthStatus): SandAuthStatus { for (const listener of this.listeners) listener(status); return status; }
  private now(): number { return (this.options.now ?? Date.now)(); }
  private assertCurrent(epoch: number): void { if (this.disposed || epoch !== this.epoch) throw new SupersededAuthError(); }
  private advance(): number { this.lifetime.abort(); this.lifetime = new AbortController(); this.sessionCheck = undefined; return ++this.epoch; }
  private mutate<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutationTail.then(operation);
    this.mutationTail = result.catch(() => {});
    return result;
  }
  private async withSessionLock<T>(epoch: number, operation: () => Promise<T>, abortSignal?: AbortSignal): Promise<T> {
    this.assertCurrent(epoch);
    const signal = abortSignal ? AbortSignal.any([this.lifetime.signal, abortSignal]) : this.lifetime.signal;
    const guarded = async (): Promise<T> => { this.assertCurrent(epoch); signal.throwIfAborted(); return operation(); };
    const result = this.sessionOperationTail.then(() => this.options.sessionLockPath == null ? guarded() : withAutomationFileLock(
      `${this.options.sessionLockPath}.${this.secretKey}.auth-session`, guarded,
      { signal, timeoutMs: this.options.lockWaitTimeoutMs ?? DEFAULT_LOCK_WAIT_MS },
    ).catch(error => {
      // A legitimate sibling holds the lease for one short operation. A hold that outlives the wait means that
      // process is wedged (seen with the background-automations runtime); the user's own operation proceeds,
      // still serialized within this process, rather than waiting forever behind it.
      if (error instanceof AutomationLeaseTimeoutError && !signal.aborted) return guarded();
      throw error;
    }));
    this.sessionOperationTail = result.catch(() => {});
    return result;
  }
  private status(session: StoredSession): SandAuthStatus {
    const metadata = session.user.user_metadata ?? {};
    const displayName = metadata.full_name ?? metadata.name;
    const picture = metadata.avatar_url ?? metadata.picture;
    return { kind: "logged-in", authId: session.user.id, expiresAt: session.expiresAt,
      ...(session.user.email == null ? {} : { email: session.user.email }),
      ...(typeof displayName === "string" ? { displayName } : {}),
      ...(typeof picture === "string" ? { profilePictureUrl: picture } : {}) };
  }
  private async request(path: string, init: RequestInit, signal = this.lifetime.signal): Promise<unknown> {
    const response = await (this.options.fetch ?? fetch)(`${this.config.supabaseUrl}/auth/v1/${path}`, {
      ...init, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(this.options.requestTimeoutMs ?? 15_000)]),
      headers: { apikey: this.config.publishableKey, "content-type": "application/json", ...init.headers },
    });
    if (!response.ok) throw new PraxaAuthHttpError(response.status);
    if (response.status === 204) return undefined;
    return response.json();
  }
  private async validateUser(accessToken: string, epoch: number): Promise<PraxaUser> {
    const user = userFromPayload(await this.request("user", { headers: { Authorization: `Bearer ${accessToken}` } }));
    this.assertCurrent(epoch);
    return user;
  }
  private async readStored(epoch: number): Promise<StoredSession | null> {
    return this.mutate(async () => {
      this.assertCurrent(epoch);
      const raw = await this.options.secrets.readSecret(this.secretKey);
      this.assertCurrent(epoch);
      this.storedRaw = raw ?? null;
      if (!raw || raw === this.revokedStoredRaw) {
        this.validatedAccessToken = undefined;
        return this.session = null;
      }
      this.revokedStoredRaw = undefined;
      try {
        const stored = JSON.parse(raw) as StoredSession;
        if (stored.schemaVersion !== 1 || stored.origin !== this.config.supabaseUrl || typeof stored.accessToken !== "string"
          || !stored.accessToken || typeof stored.refreshToken !== "string" || !stored.refreshToken || !Number.isFinite(stored.expiresAt)) throw new Error("Invalid saved session.");
        userFromPayload(stored.user);
        if (this.session?.accessToken !== stored.accessToken) this.validatedAccessToken = undefined;
        return this.session = stored;
      } catch {
        this.session = null;
        this.validatedAccessToken = undefined;
        if (await this.options.secrets.readSecret(this.secretKey) === raw) await this.options.secrets.deleteSecret(this.secretKey);
        this.storedRaw = null;
        return null;
      }
    });
  }
  private async persist(session: StoredSession, epoch: number, expectedRaw: string | null, assertOwner?: () => void): Promise<void> {
    await this.mutate(async () => {
      this.assertCurrent(epoch);
      assertOwner?.();
      if ((await this.options.secrets.readSecret(this.secretKey) ?? null) !== expectedRaw) throw new SupersededAuthError();
      this.assertCurrent(epoch);
      assertOwner?.();
      if (!this.options.secrets.isEncryptedStorageAvailable()) throw new Error("Secure credential storage is unavailable. Try signing in again when the system keychain is available.");
      const raw = JSON.stringify(session);
      await this.options.secrets.writeSecret(this.secretKey, raw);
      try { this.assertCurrent(epoch); assertOwner?.(); }
      catch (error) {
        if (await this.options.secrets.readSecret(this.secretKey) === raw) await this.options.secrets.deleteSecret(this.secretKey);
        throw error;
      }
      this.session = session;
      this.storedRaw = raw;
      this.validatedAccessToken = session.accessToken;
    });
  }
  private async acceptTokens(raw: unknown, epoch: number, expectedRaw: string | null, expectedUserId?: string,
    mfaOwner?: { readonly sessionId: string; readonly assertCurrent: () => void }): Promise<StoredSession> {
    this.assertCurrent(epoch);
    mfaOwner?.assertCurrent();
    const body = raw as Record<string, unknown> | null;
    if (body == null || typeof body.access_token !== "string" || !body.access_token || typeof body.refresh_token !== "string" || !body.refresh_token) {
      throw new Error("Praxa authentication returned incomplete credentials.");
    }
    const expiresAt = typeof body.expires_at === "number" ? body.expires_at * 1000
      : typeof body.expires_in === "number" ? this.now() + body.expires_in * 1000 : Number.NaN;
    if (!Number.isFinite(expiresAt) || expiresAt <= this.now()) throw new Error("Praxa authentication returned expired credentials.");
    if (mfaOwner && mfaSessionId(body.access_token) !== mfaOwner.sessionId) throw new Error("The verified session changed. Start again.");
    const user = await this.validateUser(body.access_token, epoch);
    mfaOwner?.assertCurrent();
    if (expectedUserId != null && user.id !== expectedUserId) throw new Error("Praxa refreshed session belongs to a different account.");
    const session: StoredSession = { schemaVersion: 1, origin: this.config.supabaseUrl, accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt, user };
    await this.persist(session, epoch, expectedRaw, mfaOwner?.assertCurrent);
    return session;
  }
  private ensureSession(): Promise<StoredSession | null> {
    const epoch = this.epoch;
    if (this.sessionCheck?.epoch === epoch) return this.sessionCheck.promise;
    const promise = this.checkSession(epoch);
    this.sessionCheck = { epoch, promise };
    void promise.finally(() => { if (this.sessionCheck?.promise === promise) this.sessionCheck = undefined; }).catch(() => {});
    return promise;
  }
  private async checkSession(epoch: number): Promise<StoredSession | null> {
    let checkedRaw: string | null | undefined;
    try {
      return await this.withSessionLock(epoch, async () => {
        const previous = this.session;
        const stored = await this.readStored(epoch);
        checkedRaw = this.storedRaw;
        this.assertCurrent(epoch);
        if (stored == null) {
          if (previous != null) this.emit(this.loggedOutStatus);
          return null;
        }
        if (stored.expiresAt <= this.now() + 60_000) {
          const raw = await this.request("token?grant_type=refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: stored.refreshToken }) });
          const updated = await this.acceptTokens(raw, epoch, checkedRaw ?? null, stored.user.id);
          this.emit(this.status(updated));
          return updated;
        }
        if (this.validatedAccessToken !== stored.accessToken) {
          const user = await this.validateUser(stored.accessToken, epoch);
          if (user.id !== stored.user.id) throw new Error("Saved Praxa session belongs to a different account.");
          this.session = { ...stored, user };
          this.validatedAccessToken = stored.accessToken;
        }
        if ((await this.options.secrets.readSecret(this.secretKey) ?? null) !== checkedRaw) throw new SupersededAuthError();
        this.assertCurrent(epoch);
        if (previous?.accessToken !== stored.accessToken) this.emit(this.status(this.session ?? stored));
        return this.session ?? null;
      });
    } catch (error) {
      if (epoch === this.epoch && checkedRaw != null && error instanceof PraxaAuthHttpError && [400, 401, 403].includes(error.status)) {
        await this.clearLocal("Praxa sign-in expired. Sign in again.", checkedRaw);
      }
      throw error;
    }
  }
  async getStatus(): Promise<SandAuthStatus> {
    if (this.loginPending) return { kind: "logging-in" };
    const epoch = this.epoch;
    try {
      const session = await this.ensureSession();
      this.assertCurrent(epoch);
      return session == null ? this.loggedOutStatus : this.status(session);
    }
    catch {
      if (epoch !== this.epoch) return this.loginPending ? { kind: "logging-in" } : this.loggedOutStatus;
      return { kind: "logged-out", errorMessage: "Praxa sign-in could not be verified. Try again." };
    }
  }
  async getValidAccessToken(options?: { readonly backendUrl?: string }): Promise<string> {
    // Legacy Cursor callers often omit backendUrl. Refuse them before touching a token.
    if (!options?.backendUrl) throw new Error("Praxa session access requires an explicit authorized backend origin.");
    const target = new URL(options.backendUrl);
    if (target.username || target.password || ![this.config.supabaseUrl, this.config.apiOrigin].includes(target.origin)) {
      throw new Error("Praxa credentials cannot be used with this backend.");
    }
    if (this.loginPending) throw new Error("Praxa sign-in is still in progress.");
    const epoch = this.epoch;
    const session = await this.ensureSession();
    this.assertCurrent(epoch);
    if (session == null) throw new Error("Sign in to Praxa to continue.");
    return session.accessToken;
  }
  async peekAccessToken(): Promise<string | null> { return null; }

  /** Factor verification uses the existing Supabase session owner, never a second token store. */
  async captureMfaSession(options: { readonly assertCurrent: () => void; readonly signal: AbortSignal; readonly productId: string }): Promise<PraxaMfaSession> {
    const epoch = this.epoch;
    const assertOwner = () => { this.assertCurrent(epoch); options.signal.throwIfAborted(); options.assertCurrent(); };
    assertOwner();
    if (this.loginPending) throw new Error("Finish signing in before verifying this account.");
    const captured = await this.ensureSession();
    assertOwner();
    if (!captured) throw new Error("Sign in to Praxa before verifying this account.");
    if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(options.productId)) throw new Error("Choose your current Praxa workspace before account verification.");
    const userId = captured.user.id, sessionId = mfaSessionId(captured.accessToken);
    const signal = AbortSignal.any([this.lifetime.signal, options.signal]);
    let pendingChallenge: PraxaPresenceChallenge | undefined;
    // This native journal contains intent identity only, never a seed, URI, code or token.
    const enrollmentKey = `${this.secretKey}-totp-${createHash("sha256").update(JSON.stringify([userId, options.productId])).digest("hex").slice(0, 24)}`;
    let enrollmentRaw: string | null = null;
    const readEnrollment = async (): Promise<TotpEnrollmentJournal | null> => this.mutate(async () => {
      assertOwner();
      const raw = await this.options.secrets.readSecret(enrollmentKey) ?? null;
      assertOwner(); enrollmentRaw = raw;
      if (raw == null) return null;
      let value: TotpEnrollmentJournal;
      try { if (raw.length > 8192) throw new Error(); value = JSON.parse(raw); }
      catch { throw new Error("The original authenticator setup could not be restored. Its request will not be repeated."); }
      if (!value || value.version !== 1 || value.userId !== userId || value.productId !== options.productId
        || !MFA_ID.test(value.id) || !MFA_ID.test(value.sessionId) || (value.factorId != null && !MFA_ID.test(value.factorId))
        || value.friendlyName !== `${TOTP_NAME_PREFIX}${value.id}` || !Number.isFinite(value.expiresAt) || value.expiresAt <= 0 || value.expiresAt > 8_640_000_000_000_000
        || !Number.isInteger(value.attempts) || value.attempts < 0 || value.attempts > 3
        || !["outcome_unknown", "awaiting_code", "verification_outcome_unknown", "cancel_outcome_unknown"].includes(value.state)
        || Object.keys(value).some(key => !["version", "userId", "sessionId", "productId", "id", "factorId", "friendlyName", "state", "expiresAt", "attempts"].includes(key))) {
        throw new Error("The original authenticator setup could not be restored. Its request will not be repeated.");
      }
      return value;
    });
    const writeEnrollment = async (value: TotpEnrollmentJournal | null): Promise<void> => this.mutate(async () => {
      assertOwner(); const expected = enrollmentRaw;
      if ((await this.options.secrets.readSecret(enrollmentKey) ?? null) !== expected) throw new SupersededAuthError();
      assertOwner();
      const raw = value == null ? null : JSON.stringify(value);
      if (raw != null) {
        if (!this.options.secrets.isEncryptedStorageAvailable()) throw new Error("Secure account storage is unavailable. Authenticator setup cannot be started.");
        await this.options.secrets.writeSecret(enrollmentKey, raw);
      } else await this.options.secrets.deleteSecret(enrollmentKey);
      try { assertOwner(); }
      catch (error) {
        if ((await this.options.secrets.readSecret(enrollmentKey) ?? null) === raw) {
          if (expected == null) await this.options.secrets.deleteSecret(enrollmentKey);
          else await this.options.secrets.writeSecret(enrollmentKey, expected);
        }
        throw error;
      }
      enrollmentRaw = raw;
    });
    const requireSession = async (): Promise<StoredSession> => {
      assertOwner();
      let current = await this.readStored(epoch);
      assertOwner();
      if (!current || current.user.id !== userId || mfaSessionId(current.accessToken) !== sessionId) {
        throw new Error("The signed-in session changed. Start account verification again.");
      }
      if (current.expiresAt <= this.now() + 60_000) {
        const raw = await this.request("token?grant_type=refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: current.refreshToken }) }, signal);
        assertOwner();
        current = await this.acceptTokens(raw, epoch, this.storedRaw ?? null, userId, { sessionId, assertCurrent: assertOwner });
        assertOwner();
        this.emit(this.status(current));
      } else if (this.validatedAccessToken !== current.accessToken) {
        const verified = await this.validateUser(current.accessToken, epoch);
        assertOwner();
        if (verified.id !== userId) throw new Error("The signed-in account changed. Start account verification again.");
        this.validatedAccessToken = current.accessToken;
      }
      const expectedRaw = this.storedRaw;
      if ((await this.options.secrets.readSecret(this.secretKey) ?? null) !== expectedRaw) throw new SupersededAuthError();
      assertOwner();
      return current;
    };
    const list = async (session: StoredSession) => {
      const raw = await this.request("user", { headers: { Authorization: `Bearer ${session.accessToken}` } }, signal);
      assertOwner();
      const factors = verifiedFactors(raw, userId);
      await requireSession(); assertOwner();
      return factors;
    };
    const readFactors = async (session: StoredSession): Promise<readonly AccountMfaFactor[]> => {
      const raw = await this.request("user", { headers: { Authorization: `Bearer ${session.accessToken}` } }, signal);
      assertOwner(); const factors = accountFactors(raw, userId);
      await requireSession(); assertOwner(); return factors;
    };
    const inspectEnrollment = async (session: StoredSession): Promise<{
      readonly journal: TotpEnrollmentJournal | null; readonly factor?: AccountMfaFactor; readonly metadata?: PraxaTotpEnrollment;
    }> => {
      let journal = await readEnrollment();
      if (!journal) return { journal };
      const factors = await readFactors(session);
      const matches = factors.filter(factor => factor.type === "totp" && factor.friendlyName === journal!.friendlyName
        && (journal!.factorId == null || factor.id === journal!.factorId));
      if (matches.length > 1) throw new Error("The original authenticator setup has conflicting results. Its request will not be repeated.");
      const factor = matches[0];
      if (factor?.state === "verified" && journal.state !== "cancel_outcome_unknown") {
        // Positive canonical factor evidence settles enrollment, never recent user presence.
        await writeEnrollment(null); return { journal: null };
      }
      if (factor && journal.state === "outcome_unknown") {
        journal = { ...journal, factorId: factor.id, state: "awaiting_code" };
        await writeEnrollment(journal);
      }
      return { journal, factor, metadata: { id: journal.id, ...(journal.factorId ? { factorId: journal.factorId } : {}),
        state: journal.state, expiresAt: new Date(journal.expiresAt).toISOString(),
        canVerify: Boolean(factor?.state === "unverified" && journal.state === "awaiting_code"
          && journal.sessionId === sessionId && journal.expiresAt > this.now() && journal.attempts < 3),
        canCancel: Boolean(factor?.state === "unverified" && journal.state === "awaiting_code") } };
    };
    return {
      userId,
      assertCurrent: () => this.withSessionLock(epoch, async () => { await requireSession(); assertOwner(); }, signal),
      listVerifiedFactors: () => this.withSessionLock(epoch, async () => list(await requireSession()), signal),
      getTotpEnrollment: () => this.withSessionLock(epoch, async () => {
        const inspected = await inspectEnrollment(await requireSession()); assertOwner(); return inspected.metadata;
      }, signal),
      enrollTotp: () => this.withSessionLock(epoch, async () => {
        assertOwner();
        const current = await requireSession();
        const existing = await inspectEnrollment(current);
        if (existing.journal) throw new Error("Check or discard the original authenticator setup before starting another.");
        const factors = await readFactors(current);
        if (factors.some(factor => factor.state === "verified")) throw new Error("Verify an existing account method before adding an authenticator.");
        if (factors.some(factor => factor.type === "totp" && factor.state === "unverified" && factor.friendlyName?.startsWith(TOTP_NAME_PREFIX))) {
          throw new Error("An unfinished desktop authenticator setup already exists. Its enrollment will not be repeated.");
        }
        const id = randomUUID();
        let journal: TotpEnrollmentJournal = { version: 1, userId, sessionId, productId: options.productId, id,
          friendlyName: `${TOTP_NAME_PREFIX}${id}`, state: "outcome_unknown", expiresAt: this.now() + 600_000, attempts: 0 };
        // Save the non-secret identity before the non-idempotent creation, including across restart.
        await writeEnrollment(journal); assertOwner();
        let raw: unknown;
        try {
          raw = await this.request("factors", { method: "POST", headers: { Authorization: `Bearer ${current.accessToken}` },
            body: JSON.stringify({ factor_type: "totp", friendly_name: journal.friendlyName, issuer: "Praxa" }) }, signal);
          assertOwner();
        } catch (error) {
          if (error instanceof PraxaAuthHttpError && error.status >= 400 && error.status < 500) await writeEnrollment(null);
          throw error;
        }
        const setup = totpDisplay(raw, journal.friendlyName);
        journal = { ...journal, factorId: setup.factorId, state: "awaiting_code" };
        await writeEnrollment(journal); await requireSession(); assertOwner();
        const expiresAt = new Date(journal.expiresAt).toISOString();
        return { enrollment: { id, factorId: setup.factorId, state: journal.state, expiresAt, canVerify: true, canCancel: true },
          display: { enrollmentId: id, secret: setup.secret, uri: setup.uri, expiresAt } };
      }, signal),
      verifyTotpEnrollment: (enrollmentId, code) => this.withSessionLock(epoch, async () => {
        assertOwner();
        const normalized = typeof code === "string" ? code.trim() : "";
        if (!/^\d{6}$/.test(normalized)) throw new Error("Enter the six-digit code from your new authenticator.");
        const current = await requireSession();
        const inspected = await inspectEnrollment(current);
        let journal = inspected.journal;
        if (!journal || journal.id !== enrollmentId || !MFA_ID.test(enrollmentId) || !inspected.metadata?.canVerify || !journal.factorId) {
          throw new Error("Check the original authenticator setup before verifying it. An uncertain request will not be repeated.");
        }
        // Each human submission creates a fresh challenge. An unknown challenge is never reused.
        journal = { ...journal, attempts: journal.attempts + 1 };
        await writeEnrollment(journal); assertOwner();
        const challengeRaw = await this.request(`factors/${encodeURIComponent(journal.factorId!)}/challenge`, {
          method: "POST", headers: { Authorization: `Bearer ${current.accessToken}` }, body: "{}",
        }, signal);
        assertOwner();
        const next = challengeRaw as Record<string, unknown> | null;
        if (!next || typeof next.id !== "string" || !MFA_ID.test(next.id) || next.type !== "totp"
          || typeof next.expires_at !== "number" || !Number.isFinite(next.expires_at)
          || next.expires_at * 1000 <= this.now() || next.expires_at * 1000 > this.now() + 600_000) {
          throw new Error("The authenticator verification challenge could not be started. Check setup before trying again.");
        }
        await requireSession(); assertOwner();
        const expectedRaw = this.storedRaw ?? null;
        journal = { ...journal, state: "verification_outcome_unknown" };
        await writeEnrollment(journal); assertOwner();
        if (next.expires_at * 1000 <= this.now()) throw new Error("The verification challenge expired. Check the original setup.");
        let raw: unknown;
        try {
          raw = await this.request(`factors/${encodeURIComponent(journal.factorId!)}/verify`, {
            method: "POST", headers: { Authorization: `Bearer ${current.accessToken}` },
            body: JSON.stringify({ challenge_id: next.id, code: normalized }),
          }, signal);
          assertOwner();
        } catch (error) {
          if (error instanceof PraxaAuthHttpError && error.status >= 400 && error.status < 500) {
            await writeEnrollment({ ...journal, state: "awaiting_code" });
          }
          throw error;
        }
        const verified = await this.acceptTokens(raw, epoch, expectedRaw, userId, { sessionId, assertCurrent: assertOwner });
        assertOwner();
        const observed = await readFactors(verified);
        if (!observed.some(factor => factor.id === journal!.factorId && factor.type === "totp" && factor.state === "verified" && factor.friendlyName === journal!.friendlyName)) {
          throw new Error("The original authenticator verification needs its outcome checked. It will not be repeated.");
        }
        await writeEnrollment(null); assertOwner(); this.emit(this.status(verified));
      }, signal),
      cancelTotpEnrollment: (enrollmentId) => this.withSessionLock(epoch, async () => {
        assertOwner();
        const current = await requireSession(), inspected = await inspectEnrollment(current);
        const journal = inspected.journal;
        if (!journal || journal.id !== enrollmentId || !MFA_ID.test(enrollmentId) || !inspected.metadata?.canCancel || !journal.factorId) {
          throw new Error("Only the exact unfinished authenticator setup can be discarded. Check its outcome first.");
        }
        // Review the exact unfinished factor before asking Supabase to discard it.
        await writeEnrollment({ ...journal, state: "cancel_outcome_unknown" }); assertOwner();
        const acknowledgement = await this.request(`factors/${encodeURIComponent(journal.factorId)}`, {
          method: "DELETE", headers: { Authorization: `Bearer ${current.accessToken}` },
        }, signal);
        assertOwner();
        if (acknowledgement != null && (typeof acknowledgement !== "object" || Reflect.get(acknowledgement, "id") !== journal.factorId)) {
          throw new Error("The original setup discard needs its outcome checked. It will not be repeated.");
        }
        await requireSession(); assertOwner();
        await writeEnrollment(null);
      }, signal),
      challenge: (factorId) => this.withSessionLock(epoch, async () => {
        assertOwner();
        if (typeof factorId !== "string" || !MFA_ID.test(factorId)) throw new Error("Choose an enrolled verification method.");
        const current = await requireSession(), factors = await list(current);
        assertOwner();
        const factor = factors.find(value => value.id === factorId);
        if (!factor) throw new Error("This verification method is unavailable. Choose another.");
        pendingChallenge = undefined;
        const raw = await this.request(`factors/${encodeURIComponent(factorId)}/challenge`, {
          method: "POST", headers: { Authorization: `Bearer ${current.accessToken}` },
          body: JSON.stringify(factor.type === "phone" ? { channel: "sms" } : {}),
        }, signal);
        assertOwner();
        const value = raw as Record<string, unknown> | null;
        if (!value || typeof value.id !== "string" || !MFA_ID.test(value.id) || value.type !== factor.type
          || typeof value.expires_at !== "number" || !Number.isFinite(value.expires_at)
          || value.expires_at * 1000 <= this.now() || value.expires_at * 1000 > this.now() + 600_000) {
          throw new Error("The verification challenge could not be started. Try again.");
        }
        await requireSession();
        assertOwner();
        pendingChallenge = { id: value.id, factorId, type: factor.type, expiresAt: new Date(value.expires_at * 1000).toISOString() };
        return { ...pendingChallenge };
      }, signal),
      verify: (challengeId, code) => this.withSessionLock(epoch, async () => {
        assertOwner();
        const challenge = pendingChallenge;
        if (!challenge || challenge.id !== challengeId || !MFA_ID.test(challengeId)
          || Date.parse(challenge.expiresAt) <= this.now()) throw new Error("This verification challenge expired. Start a new one.");
        const normalized = typeof code === "string" ? code.trim() : "";
        if (!/^\d{6}$/.test(normalized)) throw new Error("Enter the six-digit verification code.");
        const current = await requireSession(), expectedRaw = this.storedRaw ?? null;
        assertOwner();
        // A lost response may have consumed the challenge and rotated credentials. Never replay it.
        pendingChallenge = undefined;
        const raw = await this.request(`factors/${encodeURIComponent(challenge.factorId)}/verify`, {
          method: "POST", headers: { Authorization: `Bearer ${current.accessToken}` },
          body: JSON.stringify({ challenge_id: challenge.id, code: normalized }),
        }, signal);
        assertOwner();
        const verified = await this.acceptTokens(raw, epoch, expectedRaw, userId, { sessionId, assertCurrent: assertOwner });
        assertOwner();
        this.emit(this.status(verified));
      }, signal),
    };
  }

  async login(): Promise<SandAuthStatus> {
    const epoch = this.advance();
    this.loginPending = true;
    this.session = null;
    this.validatedAccessToken = undefined;
    this.emit({ kind: "logging-in" });
    let callback: PraxaAuthLoopback | undefined;
    try {
      await this.withSessionLock(epoch, () => this.mutate(async () => {
        this.assertCurrent(epoch);
        await this.options.secrets.deleteSecret(this.secretKey);
        this.storedRaw = null;
        this.revokedStoredRaw = undefined;
      }));
      this.assertCurrent(epoch);
      const verifier = randomBytes(32).toString("base64url");
      callback = await (this.options.startLoopback ?? startPraxaAuthLoopback)({ signal: this.lifetime.signal, timeoutMs: this.options.loginTimeoutMs ?? 180_000 });
      this.assertCurrent(epoch);
      const url = new URL(`${this.config.supabaseUrl}/auth/v1/authorize`);
      url.searchParams.set("provider", this.config.provider);
      url.searchParams.set("redirect_to", callback.redirectUrl);
      url.searchParams.set("code_challenge", createHash("sha256").update(verifier).digest("base64url"));
      url.searchParams.set("code_challenge_method", "s256");
      await this.options.openExternal(url.toString());
      const code = await callback.code;
      this.assertCurrent(epoch);
      const tokens = await this.request("token?grant_type=pkce", { method: "POST", body: JSON.stringify({ auth_code: code, code_verifier: verifier }) });
      const session = await this.withSessionLock(epoch, () => this.acceptTokens(tokens, epoch, null));
      this.assertCurrent(epoch);
      this.loginPending = false;
      return this.emit(this.status(session));
    } catch (error) {
      if (epoch !== this.epoch) return this.loginPending ? { kind: "logging-in" } : this.loggedOutStatus;
      this.loginPending = false;
      this.loggedOutStatus = { kind: "logged-out", errorMessage: "Praxa sign-in did not finish. Try again." };
      this.emit(this.loggedOutStatus);
      throw error;
    } finally { callback?.close(); }
  }
  private async clearLocal(message?: string, expectedRaw?: string): Promise<SandAuthStatus> {
    // Expiry failures may arrive after another process rotated or replaced the
    // session. Only explicit logout is allowed to clear whichever session is live.
    if (expectedRaw != null) {
      const epoch = this.epoch;
      return this.withSessionLock(epoch, async () => {
        if (await this.options.secrets.readSecret(this.secretKey) !== expectedRaw) throw new SupersededAuthError();
        this.assertCurrent(epoch);
        return this.clearLocalUnderLock(message);
      });
    }
    const epoch = this.advance();
    this.loginPending = false;
    this.session = null;
    this.validatedAccessToken = undefined;
    this.loggedOutStatus = message == null ? SIGNED_OUT : { kind: "logged-out", errorMessage: message };
    return this.withSessionLock(epoch, () => this.clearLocalUnderLock(message, epoch));
  }
  private async clearLocalUnderLock(message?: string, currentEpoch?: number): Promise<SandAuthStatus> {
    const epoch = currentEpoch ?? this.advance();
    this.loginPending = false;
    this.session = null;
    this.validatedAccessToken = undefined;
    this.loggedOutStatus = message == null ? SIGNED_OUT : { kind: "logged-out", errorMessage: message };
    try { await this.mutate(async () => {
      this.assertCurrent(epoch);
      this.revokedStoredRaw = await this.options.secrets.readSecret(this.secretKey) ?? null;
      this.assertCurrent(epoch);
      await this.options.secrets.deleteSecret(this.secretKey);
      this.storedRaw = null;
    }); }
    catch (error) {
      if (epoch !== this.epoch) throw error;
      this.loggedOutStatus = { kind: "logged-out", errorMessage: "The saved Praxa sign-in could not be removed. It may return after restart." };
      this.emit(this.loggedOutStatus);
      throw error;
    }
    this.assertCurrent(epoch);
    return this.emit(this.loggedOutStatus);
  }
  async cancelLogin(): Promise<SandAuthStatus> { return this.clearLocalForUser(); }
  async logout(): Promise<SandAuthStatus> {
    const departing = this.session;
    const status = await this.clearLocalForUser();
    if (departing) {
      // Local revocation is already complete; only revoke this session, not other devices.
      try { await this.request("logout?scope=local", { method: "POST", headers: { Authorization: `Bearer ${departing.accessToken}` } }); }
      catch { return { kind: "logged-out", errorMessage: status.kind === "logged-out" && status.errorMessage ? status.errorMessage : "Signed out on this computer. The remote session could not be revoked." }; }
    }
    return status;
  }
  /** A user-initiated sign-out always ends signed out on this computer: the in-memory session is dropped first,
   * the saved copy is removed when the shared lock allows it, and a failed or slow removal is reported
   * rather than keeping the user signed in. Account refusal keeps the strict throwing path. */
  private async clearLocalForUser(): Promise<SandAuthStatus> {
    const epoch = this.epoch + 1;
    const locked = this.clearLocal();
    let settled = false;
    locked.then(() => { settled = true; }, () => { settled = true; });
    const retained: SandAuthStatus = { kind: "logged-out", errorMessage: "Signed out on this computer. The saved Praxa sign-in could not be removed and may return after restart." };
    const timeoutMs = this.options.clearLockTimeoutMs ?? 10_000;
    const wait = new Promise<SandAuthStatus>(resolve => { const timer = setTimeout(() => resolve(retained), timeoutMs); timer.unref?.(); });
    try {
      const status = await Promise.race([locked, wait]);
      if (!settled && epoch === this.epoch) { locked.catch(() => {}); this.loggedOutStatus = retained; return this.emit(retained); }
      return status;
    } catch (error) {
      if (error instanceof SupersededAuthError || epoch !== this.epoch) throw error;
      this.loggedOutStatus = retained;
      return this.emit(retained);
    }
  }
  async revokeForAccountRefusal(): ReturnType<AuthServicePort["revokeForAccountRefusal"]> {
    try { return { kind: "completed", status: await this.clearLocal("This computer is linked to another account. Sign in with that account to continue.") }; }
    catch (error) { return { kind: "failed", status: this.loggedOutStatus, error }; }
  }
  async updateDisplayName(name: string): Promise<SandAuthStatus> {
    if (typeof name !== "string" || name.length > 200) throw new Error("Account name must be at most 200 characters.");
    const epoch = this.epoch;
    const session = await this.ensureSession();
    if (session == null) throw new Error("Sign in to Praxa to continue.");
    this.assertCurrent(epoch);
    const expectedRaw = this.storedRaw ?? null;
    const user = userFromPayload(await this.request("user", { method: "PUT", headers: { Authorization: `Bearer ${session.accessToken}` }, body: JSON.stringify({ data: { full_name: name } }) }));
    this.assertCurrent(epoch);
    if (user.id !== session.user.id) throw new Error("Praxa profile response belongs to a different account.");
    const updated = { ...session, user };
    await this.withSessionLock(epoch, () => this.persist(updated, epoch, expectedRaw));
    return this.emit(this.status(updated));
  }
}
