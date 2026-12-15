import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

/** The callback only wakes status polling. Praxa verifies the exact connected account. */
export async function startPraxaConnectorCallback(timeoutMs = 15 * 60_000) {
  const pathname = `/composio/callback/${randomBytes(24).toString("hex")}`;
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const completed = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  void completed.catch(() => {});
  let redirectUri = "";
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const server = createServer({ maxHeaderSize: 64 * 1024 }, (request, response) => {
    let url: URL;
    try { url = new URL(request.url ?? "/", redirectUri); }
    catch { response.writeHead(400).end(); return; }
    if (request.method !== "GET" || request.headers.host !== new URL(redirectUri).host || url.pathname !== pathname || settled) {
      response.writeHead(404).end(); return;
    }
    const failed = url.searchParams.has("error") || url.searchParams.get("status") === "failed";
    response.writeHead(failed ? 400 : 200, {
      "content-type": "text/plain; charset=utf-8", "cache-control": "no-store",
      "content-security-policy": "default-src 'none'", "referrer-policy": "no-referrer",
    });
    response.end(failed ? "Connection was not completed. Return to Praxa to try again." : "Return to Praxa. Your connection is being verified.");
    settled = true;
    if (failed) reject(new Error("Connector sign-in was declined."));
    else resolve();
    cleanup();
  });
  function cleanup() {
    if (timer != null) clearTimeout(timer);
    server.close();
    server.closeIdleConnections?.();
  }
  function close() {
    if (!settled) { settled = true; reject(new Error("Connector sign-in was cancelled or timed out.")); }
    cleanup();
  }
  await new Promise<void>((yes, no) => {
    server.once("error", no);
    server.listen(0, "127.0.0.1", () => { server.off("error", no); yes(); });
  });
  const address = server.address();
  if (address == null || typeof address === "string") { close(); throw new Error("Connector callback could not start."); }
  redirectUri = `http://127.0.0.1:${address.port}${pathname}`;
  timer = setTimeout(close, timeoutMs);
  timer.unref();
  server.unref();
  return { redirectUri, completed, close };
}

type Dialog = { showMessageBox(options: Record<string, unknown>): Promise<{ response: number }> };

/** Called only with a server-returned approval, never exposed as an agent tool. */
export async function confirmPraxaConnectorAction(action: Record<string, unknown>, dialog: Dialog): Promise<boolean> {
  if (typeof action.summary !== "string" || typeof action.toolName !== "string"
    || typeof action.executionEnvelope !== "string" || !action.executionEnvelope
    || action.args == null || typeof action.args !== "object" || Array.isArray(action.args)) return false;
  const details = JSON.stringify(action.args, (key, value) =>
    /(?:authorization|cookie|credential|pass(?:word|code)?|secret|session|token|api[_-]?key|private[_-]?key|refresh)/i.test(key) ? "[redacted]" : value, 2);
  // Never approve a partially displayed action.
  if (details.length > 48 * 1024 || action.summary.length > 400 || action.toolName.length > 160) return false;
  const result = await dialog.showMessageBox({
    type: "question", title: "Approve connector action", message: action.summary,
    detail: `${typeof action.scope === "string" ? `Account: ${action.scope}\n` : ""}Action: ${action.toolName}\n\n${details}`,
    buttons: ["Cancel", "Approve"], defaultId: 0, cancelId: 0, noLink: true,
  });
  return result.response === 1;
}
