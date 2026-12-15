import { connect, type TLSSocket } from "node:tls";

const CIPHER = "PSK-AES128-GCM-SHA256";
const IDENTITY = "praxa-device-v1";
const MAX_REQUEST_BYTES = 65_536;
const MAX_REPLY_BYTES = 6_000_000;
const STATES = ["accepted", "running", "completed", "failed", "cancelled", "outcome_unknown"] as const;
export type IOSDeviceReplyState = typeof STATES[number];
export interface IOSDeviceRequest {
  readonly id: string;
  readonly action: string;
  readonly params: Readonly<Record<string, unknown>>;
}
export interface IOSDeviceReply {
  readonly version: 1;
  readonly id: string;
  readonly sessionId: string;
  readonly state: IOSDeviceReplyState;
  readonly result?: Record<string, unknown>;
  readonly error?: { code: string; message: string; state?: string };
  readonly event?: "screen.frame" | "screen.error";
}
export interface IOSDeviceConnection {
  readonly host: string;
  readonly port: number;
  readonly sessionId: string;
  /** 32 random bytes, as canonical standard base64, from the locally approved session. */
  readonly secretBase64: string;
}
export interface IOSDeviceClientOptions extends IOSDeviceConnection {
  readonly timeoutMs?: number;
  readonly onEvent?: (reply: IOSDeviceReply) => void;
}
export class IOSDeviceTransportError extends Error {
  constructor(readonly code: string, readonly outcomeUnknown = false) {
    super(outcomeUnknown ? "The iPhone operation may have taken effect. Reconcile before retrying." : "The paired iPhone connection is unavailable or the response is invalid.");
    this.name = "IOSDeviceTransportError";
  }
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function identity(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value);
}
export function parseIOSDeviceConnection(value: unknown): IOSDeviceConnection {
  if (!object(value) || Object.keys(value).some(key => !["host", "port", "sessionId", "secretBase64"].includes(key)) ||
      typeof value.host !== "string" || !value.host || value.host.length > 253 || /[\s\/@?#\x00-\x1f]/.test(value.host) ||
      !Number.isSafeInteger(value.port) || Number(value.port) < 1 || Number(value.port) > 65_535 || !identity(value.sessionId) ||
      typeof value.secretBase64 !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(value.secretBase64)) {
    throw new IOSDeviceTransportError("IOS_INVALID_PAIRING");
  }
  const secret = Buffer.from(value.secretBase64, "base64");
  try {
    if (secret.length !== 32 || secret.toString("base64") !== value.secretBase64) throw new IOSDeviceTransportError("IOS_INVALID_PAIRING");
  } finally { secret.fill(0); }
  return { host: value.host, port: Number(value.port), sessionId: value.sessionId, secretBase64: value.secretBase64 };
}
function parseReply(value: unknown, sessionId: string): IOSDeviceReply {
  if (!object(value) || value.version !== 1 || !identity(value.id) || value.sessionId !== sessionId ||
      !STATES.includes(value.state as IOSDeviceReplyState) || value.result !== undefined && !object(value.result) ||
      value.event !== undefined && value.event !== "screen.frame" && value.event !== "screen.error") {
    throw new IOSDeviceTransportError("IOS_INVALID_RESPONSE");
  }
  if (value.error !== undefined && (!object(value.error) || typeof value.error.code !== "string" ||
      !/^[A-Za-z0-9_.:-]{1,100}$/.test(value.error.code) || typeof value.error.message !== "string" || value.error.message.length > 4096 ||
      value.error.state !== undefined && typeof value.error.state !== "string")) throw new IOSDeviceTransportError("IOS_INVALID_RESPONSE");
  if (["failed", "cancelled", "outcome_unknown"].includes(String(value.state)) && value.error === undefined) {
    throw new IOSDeviceTransportError("IOS_INVALID_RESPONSE");
  }
  return value as unknown as IOSDeviceReply;
}
interface Pending {
  readonly mutation: boolean;
  sent: boolean;
  finish(error?: IOSDeviceTransportError, value?: IOSDeviceReply): void;
}

/** One paired controller connection. A dropped request is never retried by this client. */
export class IOSDeviceClient {
  readonly sessionId: string;
  private readonly host: string;
  private readonly port: number;
  private readonly secret: Buffer;
  private readonly timeoutMs: number;
  private readonly onEvent?: IOSDeviceClientOptions["onEvent"];
  private socket?: TLSSocket;
  private ready?: Promise<TLSSocket>;
  private incoming = Buffer.alloc(0);
  private closed = false;
  private readonly pending = new Map<string, Pending>();

  constructor(options: IOSDeviceClientOptions) {
    const connection = parseIOSDeviceConnection({ host: options.host, port: options.port, sessionId: options.sessionId, secretBase64: options.secretBase64 });
    this.host = connection.host; this.port = connection.port; this.sessionId = connection.sessionId;
    this.secret = Buffer.from(connection.secretBase64, "base64"); this.onEvent = options.onEvent;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 120_000) {
      this.secret.fill(0); throw new IOSDeviceTransportError("IOS_INVALID_TIMEOUT");
    }
  }

  request(request: IOSDeviceRequest, signal?: AbortSignal): Promise<IOSDeviceReply> {
    if (this.closed || signal?.aborted) return Promise.reject(new IOSDeviceTransportError("IOS_CANCELLED"));
    if (!identity(request.id) || !/^device\.[a-z_]+$/.test(request.action) || !object(request.params)) {
      return Promise.reject(new IOSDeviceTransportError("IOS_INVALID_REQUEST"));
    }
    if (this.pending.has(request.id)) return Promise.reject(new IOSDeviceTransportError("IOS_OPERATION_PENDING"));
    if (this.pending.size >= 16) return Promise.reject(new IOSDeviceTransportError("IOS_TOO_MANY_REQUESTS"));
    let payload: Buffer;
    try { payload = Buffer.from(JSON.stringify({ version: 1, id: request.id, sessionId: this.sessionId, action: request.action, params: request.params }), "utf8"); }
    catch { return Promise.reject(new IOSDeviceTransportError("IOS_INVALID_REQUEST")); }
    if (payload.length > MAX_REQUEST_BYTES) return Promise.reject(new IOSDeviceTransportError("IOS_REQUEST_TOO_LARGE"));
    const frame = Buffer.allocUnsafe(payload.length + 4); frame.writeUInt32BE(payload.length); payload.copy(frame, 4);
    return new Promise<IOSDeviceReply>((resolve, reject) => {
      const pending: Pending = { mutation: !["device.status", "device.screenshot", "device.start_stream", "device.stop_stream"].includes(request.action), sent: false,
        finish: (error, value) => {
          if (this.pending.get(request.id) !== pending) return;
          this.pending.delete(request.id); clearTimeout(timer); signal?.removeEventListener("abort", abort);
          if (error) reject(error); else resolve(value!);
        } };
      const abort = () => this.disconnect("IOS_CANCELLED");
      const timer = setTimeout(() => this.disconnect("IOS_TIMEOUT"), this.timeoutMs);
      this.pending.set(request.id, pending);
      signal?.addEventListener("abort", abort, { once: true });
      void this.connection().then(socket => {
        if (this.pending.get(request.id) !== pending) return;
        if (signal?.aborted) { abort(); return; }
        // Once handed to TLS, a network error cannot establish whether input ran.
        pending.sent = true; socket.write(frame);
      }).catch(() => { if (this.pending.get(request.id) === pending) this.disconnect("IOS_CONNECTION_FAILED"); });
      if (signal?.aborted) abort();
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true; this.disconnect("IOS_CLOSED"); this.secret.fill(0);
  }

  private connection(): Promise<TLSSocket> {
    if (this.ready) return this.ready;
    this.ready = new Promise<TLSSocket>((resolve, reject) => {
      // The only negotiable cipher authenticates both peers using the PSK.
      // PSK handshakes do not exchange certificates; no certificate cipher can fall back.
      const socket = connect({ host: this.host, port: this.port, minVersion: "TLSv1.2", maxVersion: "TLSv1.2",
        ciphers: CIPHER, rejectUnauthorized: false, pskCallback: () => ({ identity: IDENTITY, psk: this.secret }) });
      this.socket = socket; socket.setNoDelay(true);
      socket.once("secureConnect", () => {
        if (socket.getProtocol() !== "TLSv1.2" || socket.getCipher().name !== CIPHER) {
          reject(new IOSDeviceTransportError("IOS_TLS_AUTHENTICATION_FAILED")); this.disconnect("IOS_TLS_AUTHENTICATION_FAILED"); return;
        }
        resolve(socket);
      });
      socket.on("data", bytes => this.receive(bytes));
      socket.once("error", () => { reject(new IOSDeviceTransportError("IOS_CONNECTION_FAILED")); if (this.socket === socket) this.disconnect("IOS_CONNECTION_FAILED"); });
      socket.once("close", () => { reject(new IOSDeviceTransportError("IOS_CONNECTION_CLOSED")); if (this.socket === socket) this.disconnect("IOS_CONNECTION_CLOSED"); });
    });
    return this.ready;
  }

  private receive(bytes: Buffer): void {
    this.incoming = Buffer.concat([this.incoming, bytes]);
    try {
      while (this.incoming.length >= 4) {
        const size = this.incoming.readUInt32BE(0);
        if (size === 0 || size > MAX_REPLY_BYTES) throw new IOSDeviceTransportError("IOS_RESPONSE_TOO_LARGE");
        if (this.incoming.length < size + 4) return;
        const body = this.incoming.subarray(4, size + 4); this.incoming = this.incoming.subarray(size + 4);
        const reply = parseReply(JSON.parse(body.toString("utf8")), this.sessionId);
        if (reply.event) this.onEvent?.(reply);
        else this.pending.get(reply.id)?.finish(undefined, reply);
      }
    } catch { this.disconnect("IOS_INVALID_RESPONSE"); }
  }

  private disconnect(code: string): void {
    const socket = this.socket; this.socket = undefined; this.ready = undefined; this.incoming = Buffer.alloc(0);
    for (const pending of this.pending.values()) pending.finish(new IOSDeviceTransportError(code, pending.sent && pending.mutation));
    socket?.destroy();
  }
}
