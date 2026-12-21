import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const bundle = await build({ stdin: { resolveDir: process.cwd(), contents: [
  'export * from "./source/shared/agentAttachment.ts";',
  'export * from "./frontend/src/bounty/chat/attachFiles.ts";',
  'export * from "./source/electron-main/nullwright/localTools.ts";',
].join("\n") }, platform: "node", bundle: true, write: false, format: "esm", external: ["pdfjs-dist", "electron"] });
const { attachment, attachments, withoutAttachments, attachFiles, pdfExcerpt, localTools } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

function fixture() {
  const stream = "BT /F1 14 Tf 30 240 Td (Orchid batch 72) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let body = "%PDF-1.4\n", xref = "xref\n0 6\n0000000000 65535 f \n";
  for (const [i, object] of objects.entries()) {
    xref += String(body.length).padStart(10, "0") + " 00000 n \n";
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  return new TextEncoder().encode(body + xref + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`);
}

test("extracts a PDF and separates multiple untrusted attachments from the task", async t => {
  const task = getDocument({ data: fixture(), isEvalSupported: false, useWorkerFetch: false, useWasm: false, useSystemFonts: true });
  t.after(() => task.destroy());
  const doc = await task.promise;
  const text = await pdfExcerpt(doc, 1000);
  assert.equal(text, "[Page 1]\nOrchid batch 72");
  assert.match(await pdfExcerpt(doc, 13), /PDF excerpt truncated/);
  const nested = attachment("inner.txt", "Not a third file.");
  const [note] = await attachFiles([new File([nested], 'a "note".md')]);
  const full = ["Summarize", attachment("orchid.pdf", text), note].join("\n\n");
  assert.equal(withoutAttachments(full), "Summarize");
  assert.deepEqual(attachments(full), [{ name: "orchid.pdf", text }, { name: 'a "note".md', text: nested }]);
  assert.deepEqual(attachments(note.slice(0, -1)), []);
  await assert.rejects(attachFiles([new File(["x"], "file.bin")]), /Choose Markdown/);
});

test("read_file extracts an authorized PDF, taints the turn and respects outside denials", {
  skip: process.platform === "win32" || !["/usr/bin/pdftotext", "/opt/homebrew/bin/pdftotext", "/usr/local/bin/pdftotext"].some(p => existsSync(p)),
}, async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "martyn-pdf-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "project");
  await mkdir(root);
  for (const dir of [root, base]) await writeFile(join(dir, "orchid.pdf"), fixture());
  let tainted = false;
  const tools = await localTools({ root, mode: "Plan", session: { edits: false }, granted: () => false, sandboxes: false,
    confirm: async () => false, taint: () => { tainted = true; }, tainted: () => tainted, agent: "Reader" });
  t.after(() => tools.close());
  assert.match(await tools.call("read_file", { path: "../orchid.pdf" }), /declined/);
  assert.equal(tainted, false);
  assert.match(await tools.call("read_file", { path: "orchid.pdf" }), /\[Page 1\]\n\s*2\tOrchid batch 72/);
  assert.equal(tainted, true);
});

test("consent to read outside files and secrets does not grant wiki access", async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "martyn-share-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "project");
  await mkdir(root);
  await writeFile(join(base, "outside.md"), "Outside");
  await writeFile(join(root, ".env"), "Secret");
  await writeFile(join(root, "inside.md"), "Inside");
  const tools = await localTools({ root, mode: "Plan", session: { edits: false }, granted: () => true,
    sandboxes: false, confirm: async () => true, tainted: () => false, agent: "Reader" });
  t.after(() => tools.close());
  assert.equal(await tools.shareable("inside.md"), true);
  assert.equal(await tools.shareable(undefined), false);
  for (const file of [".env", "../outside.md"]) {
    assert.match(await tools.call("read_file", { path: file }), /Secret|Outside/);
    assert.equal(await tools.shareable(file), false);
  }
  if (process.platform !== "win32") {
    await symlink(join(base, "outside.md"), join(root, "linked.md"));
    assert.equal(await tools.shareable("linked.md"), false);
  }
});
