import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { createHiggsfieldClient } from "@higgsfield/client/v2";
import { readHiggsfieldCredentials } from "../../source/shared/node/higgsfield-credentials.ts";

// Run with npm run higgsfield:example. The key is loaded at runtime, never logged.
// A subsequent run resumes the saved request; --new explicitly requests another
// billable generation after the previous request has reached a terminal state.
const root = fileURLToPath(new URL("../../", import.meta.url));
const directory = `${root}.cache/higgsfield-example`;
const receiptPath = `${directory}/request.json`;
const lockPath = `${directory}/running.lock`;
const model = "bytedance/seedance-2.5/text-to-video";
type Receipt = { idempotencyKey: string; requestId: string | null; status: string; videoUrl?: string };
type Result = { status?: unknown; request_id?: unknown; video?: { url?: unknown } };
const terminal = new Set(["completed", "failed", "canceled", "cancelled", "nsfw", "moderated"]);

class ExampleError extends Error {}

async function save(receipt: Receipt) {
  await writeFile(`${receiptPath}.tmp`, JSON.stringify(receipt, null, 2), { mode: 0o600 });
  await rename(`${receiptPath}.tmp`, receiptPath);
}

function requestId(value: unknown): string {
  if (typeof value !== "string" || !/^[\w-]{1,200}$/.test(value)) {
    throw new ExampleError("No usable request ID was returned. Check the Higgsfield dashboard before generating again.");
  }
  return value;
}

function completedVideo(result: Result): string {
  if (result.status !== "completed" || typeof result.video?.url !== "string") {
    throw new ExampleError("The request did not return a completed video. No success is claimed.");
  }
  let url: URL;
  try { url = new URL(result.video.url); } catch { throw new ExampleError("The completed result contains an invalid video URL."); }
  if (url.protocol !== "https:" || url.username || url.password) throw new ExampleError("The completed result contains an unsafe video URL.");
  return url.href;
}

async function run() {
  let credentials: string | null;
  try { credentials = readHiggsfieldCredentials(process.env, `${root}.env.local`); }
  catch { throw new ExampleError("Blocked: check the local .env.local file and set HF_CREDENTIALS in key-id:key-secret format. Do not paste the value into chat."); }
  if (!credentials) throw new ExampleError("Blocked: set HF_CREDENTIALS=key-id:key-secret in .env.local locally, then run this example again. Do not paste the key into chat.");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  let lock;
  try { lock = await open(lockPath, "wx", 0o600); }
  catch { throw new ExampleError("Another example run may be active. Inspect the saved request before removing its local running.lock file."); }
  try {
    let receipt: Receipt | null = null;
    try { receipt = JSON.parse(await readFile(receiptPath, "utf8")) as Receipt; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new ExampleError("The saved request could not be read. Check it before submitting another billable request."); }
    if (process.argv.includes("--new")) {
      if (receipt && !terminal.has(receipt.status)) throw new ExampleError("The previous request is unresolved. Resume it before starting a new generation.");
      receipt = null;
    }
    if (receipt?.status === "completed" && receipt.videoUrl) {
      console.log(completedVideo({ status: "completed", video: { url: receipt.videoUrl } }));
      return;
    }
    if (receipt && terminal.has(receipt.status)) throw new ExampleError(`The saved request ended as ${receipt.status}; no video was generated. A new billable request requires --new.`);
    if (receipt && !receipt.requestId) throw new ExampleError("A previous submission has an unknown outcome. Check the Higgsfield dashboard; this example will not submit it again automatically.");

    let result: Result;
    if (!receipt) {
      receipt = { idempotencyKey: randomUUID(), requestId: null, status: "submitting" };
      await save(receipt);
      const higgsfield = createHiggsfieldClient({
        credentials,
        maxRetries: 0,
        timeout: 60_000,
        headers: { "Idempotency-Key": receipt.idempotencyKey },
      });
      console.log("Submitting one billable Seedance 2.5 video request…");
      // SDK 0.2.6 automatic polling omits canceled from its terminal statuses.
      // subscribe submits through the official SDK; the explicit wait below
      // also stops on canceled/moderated and can resume without another POST.
      try {
        result = await higgsfield.subscribe(model, {
          input: { prompt: "A cinematic scene at sunset", duration: 5, resolution: "720p", aspect_ratio: "16:9" },
          withPolling: false,
        });
      } catch (error) {
        const status = error != null && typeof error === "object" && "statusCode" in error ? error.statusCode : null;
        const rejected = error instanceof Error && ["AuthenticationError", "NotEnoughCreditsError", "ValidationError", "BadInputError"].includes(error.name)
          || typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 409;
        receipt.status = rejected ? "failed" : "outcome_unknown";
        await save(receipt);
        throw error;
      }
      receipt.requestId = requestId(result.request_id);
      receipt.status = typeof result.status === "string" ? result.status : "queued";
      await save(receipt);
    } else {
      receipt.requestId = requestId(receipt.requestId);
      result = { status: "queued", request_id: receipt.requestId };
      console.log("Resuming the existing Higgsfield request; no new generation submitted.");
    }

    const deadline = Date.now() + 30 * 60_000;
    let announced = "";
    while (true) {
      const status = typeof result.status === "string" ? result.status : "unknown";
      receipt.status = status;
      if (status === "completed") {
        receipt.videoUrl = completedVideo(result);
        await save(receipt);
        console.log(receipt.videoUrl);
        return;
      }
      await save(receipt);
      if (terminal.has(status)) throw new ExampleError(`Higgsfield ended the request as ${status}. No completed video was returned.`);
      if (status !== "queued" && status !== "in_progress") throw new ExampleError("Higgsfield returned an unrecognized status. The saved request can be inspected without resubmitting.");
      if (Date.now() >= deadline) throw new ExampleError("The request is still pending after 30 minutes. Run the example again to resume polling the same request.");
      if (announced !== status) { console.log(`Request ${receipt.requestId}: ${status}`); announced = status; }
      await delay(3_000);
      let response: Response;
      try {
        response = await fetch(`https://api.higgsfield.ai/requests/${receipt.requestId}/status`, {
          headers: { Authorization: `Key ${credentials}` },
          signal: AbortSignal.timeout(30_000), redirect: "error",
        });
      } catch { throw new ExampleError("Status lookup was interrupted. Run the example again to resume the saved request; it will not submit another generation."); }
      if (!response.ok) throw new ExampleError(`Status lookup returned HTTP ${response.status}. The original request is saved and may still be running.`);
      result = await response.json() as Result;
      if (requestId(result.request_id) !== receipt.requestId) throw new ExampleError("The status response did not match the saved request.");
    }
  } finally {
    await lock.close();
    await rm(lockPath, { force: true });
  }
}

run().catch((error: unknown) => {
  // SDK/Axios errors can retain authorization headers or response payloads.
  // Never log the raw error, stack, config, headers, or provider error body.
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof ExampleError ? error.message
    : name === "AuthenticationError" ? "Higgsfield rejected the credentials. Update them locally; no successful generation is claimed."
      : name === "NotEnoughCreditsError" ? "Higgsfield rejected the request for balance or account access. No successful generation is claimed."
        : name === "ValidationError" || name === "BadInputError" ? "Higgsfield rejected the request inputs. No successful generation is claimed."
          : "The example could not confirm completion. Check the saved request and Higgsfield dashboard before another billable submission.";
  console.error(message);
  process.exitCode = 1;
});
