// Shared HTTP for sandbox adapters. Errors carry the provider's name and HTTP
// status only: never the key, the command or the response body.

export class SandboxHttpError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function sandboxFetch(provider: string, url: string, init: RequestInit & { timeoutMs?: number },
                                   signal: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(init.timeoutMs ?? 60000);
  let response: Response;
  try {
    response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.any([signal, timeout]) });
  } catch {
    signal.throwIfAborted();
    throw new Error(timeout.aborted ? provider + " did not answer in time." : "Could not reach " + provider + ".");
  }
  if (response.ok) return response;
  await response.body?.cancel();
  const status = response.status;
  if (status === 401 || status === 403) throw new SandboxHttpError(provider + " rejected the saved key.", status);
  if (status === 402) throw new SandboxHttpError(provider + " reports no credit or billing for sandboxes.", status);
  if (status === 404) throw new SandboxHttpError(provider + " could not find the sandbox.", status);
  if (status === 429) throw new SandboxHttpError(provider + " rate limit reached. Try later.", status);
  throw new SandboxHttpError(provider + " returned HTTP " + status + ".", status);
}

export async function sandboxJson(provider: string, url: string, init: RequestInit & { timeoutMs?: number },
                                  signal: AbortSignal): Promise<Record<string, unknown>> {
  const response = await sandboxFetch(provider, url, init, signal);
  const text = await response.text();
  if (text.length > 8 * 1024 * 1024) throw new Error(provider + " returned more than 8 MB.");
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : { value };
  } catch { throw new Error(provider + " returned unreadable data."); }
}
