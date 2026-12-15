import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const source = path.join(root, ".cache/praxa-local.log");
const output = path.join(root, ".cache/praxa-runtime-repair-20261010/retained-coordinator-327.json");
const turns = [
  { name: "greeting", submissionId: "ef9b4cc9-58d4-4825-85aa-47b4062730f7", nonceHash: "3b984940b7ca7efcd44c3f498fc39ba2c05efbba4051d0613330dfc934f7766f" },
  { name: "followup", submissionId: "1f91b061-ac6a-4b47-a133-73d1af206592", nonceHash: "7e8f3268804ca6ec068efce0a92415dd2fcfc137a5079c3b387002e6cd24389d" },
  { name: "single-tool", submissionId: "e5237d17-c7d6-4ac1-b1f8-c4c36fddaaff", nonceHash: "9d10f4d23b8951e615133b1e5dfae5202037658d191b7ba4dc76bab02553efef" },
  { name: "browser-failed", submissionId: "d308d51c-0788-48c5-b9c2-2502da086989", nonceHash: "f507f402336f39a3eae5551f097a732fe042818a2f59bdec36837c68442d42a9" },
];
const fields = ["surface", "stage", "epochMs", "elapsedMs", "elapsedClock", "processElapsedMs", "nonceHash", "desktopId", "conversationId", "nativeSubmissionId", "nativeAgentId", "entryId", "viewportId", "probeVersion", "observerPhase", "outcome"];
const info = await stat(source), bytes = await readFile(source), rows = [], rejected = [];
let offset = 0, lineNumber = 0;
for (const lineBytes of bytes.toString("utf8").split("\n")) {
  lineNumber++;
  const length = Buffer.byteLength(lineBytes), marker = lineBytes.indexOf("[praxa-send-latency] ");
  if (marker >= 0) {
    let record;
    try { record = JSON.parse(lineBytes.slice(marker + "[praxa-send-latency] ".length)); }
    catch { if (turns.some(turn => lineBytes.includes(turn.submissionId) || lineBytes.includes(turn.nonceHash))) rejected.push({ lineNumber, byteStart: offset, reason: "invalid_json" }); }
    if (record && turns.some(turn => record.nativeSubmissionId === turn.submissionId || record.nonceHash === turn.nonceHash)) {
      assert(turns.some(turn => record.nonceHash === turn.nonceHash && (!record.nativeSubmissionId || record.nativeSubmissionId === turn.submissionId)), "Retained turn identity mismatch");
      rows.push({ lineNumber, byteStart: offset, byteEnd: offset + length,
        originalLineSha256: createHash("sha256").update(lineBytes).digest("hex"),
        record: Object.fromEntries(fields.filter(field => Object.hasOwn(record, field)).map(field => [field, record[field]])) });
    }
  }
  offset += length + 1;
}
const record = { schema: "praxa-retained-coordinator-extraction-v1", extractedAt: new Date().toISOString(),
  source, sourceInode: info.ino, sourceDevice: info.dev, bytesRead: bytes.length,
  sourcePrefixSha256: createHash("sha256").update(bytes).digest("hex"),
  turns: turns.map(turn => ({ ...turn, recordCount: rows.filter(row => row.record.nonceHash === turn.nonceHash).length })), rows, rejected,
  limits: ["Only original persisted log records are extracted; no timing is recreated", "Coordinator SDK receipt boundaries are not renderer commit, visible pixels, provider timings or durable checkpoints", "Private renderer-console and pixel captures were lost during host restart", "Browser task failure remains a failure even when a terminal completed record is present"] };
await mkdir(path.dirname(output), { recursive: true, mode: 0o700 });
await writeFile(output, JSON.stringify(record, null, 2) + "\n", { flag: "wx", mode: 0o600 });
console.log(JSON.stringify({ output, rowCount: rows.length, rejected: rejected.length, turns: record.turns }));
