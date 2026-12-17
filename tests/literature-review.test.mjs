import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["frontend/src/bounty/chat/literatureReview.ts"],
  platform: "node", bundle: true, write: false, format: "esm",
});
const {reviewPapers, citationCheck, sourceKey, readerKey, journalMemory, resumableJournal, readingUsage} =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const paper = {title: "Star catalogue", index: "Crossref", text: "Metadata only", url: "https://doi.org/10.1000/example"};
const rows = [paper, {title: "Local", text: "Private note"}, {...paper, index:"OpenAlex", title: "Other publication", url: "https://doi.org/10.1000/other"}];

test("journal readers only receive their selected publication and keep original reference numbering", async () => {
  const calls = [], stages = [];
  const result = await reviewPapers(rows, "Private question", async (prompt, n) => {
    assert.doesNotMatch(prompt, /Private/);
    assert.ok(prompt.includes(rows[n-1].url));
    assert.ok(!prompt.includes(rows[n===1?2:0].url));
    calls.push(n);
    return "Bibliography note";
  }, (notes, index) => stages.push([notes.length,index]));
  assert.deepEqual(calls,[1,3]);
  assert.deepEqual(stages,[[0,1],[1,3],[2,undefined]]);
  assert.match(result, /\[3\] Bibliography note/);
  assert.deepEqual(citationCheck("[1] [1] [2] [0] [22]",2),{referenced:2,invalid:[0,22]});
  assert.equal(sourceKey(paper), sourceKey({...paper, url:paper.url.toUpperCase()}));
});

test("an oversized review stops before the first call and a failed reading stops later work", async () => {
  let sent = 0;
  const fail = async () => { sent++; throw new Error("Stopped"); };
  await assert.rejects(reviewPapers(rows,"x".repeat(12000),fail,()=>{}),/Shorten/);
  assert.equal(sent,0);
  await assert.rejects(reviewPapers(rows,"Question",fail,()=>{}),/Stopped/);
  assert.equal(sent,1);
});

const model = { provider: "claude", id: "claude:default", modelId: "reader", label: "Reader" };
const key = readerKey(model, "high");
const journal = { readerKey: key, sourcesOnly: true, citationHint: false };

test("warm reviews preserve the writer input and re-number notes without a reader call", async () => {
  const calls = [];
  let saved;
  const read = async (_, index) => { calls.push(index); return "Evidence for " + index; };
  const cold = await reviewPapers(rows, "Question", read, notes => { saved = notes; });
  const previous = {kind:"Research", status:"answered", response:"Evidence [1] [3]", sources:rows, readings:saved, journal};
  const warm = journalMemory([previous], rows, key);
  assert.equal(warm.readings.length,2);
  assert.equal(await reviewPapers(rows, "Question", read, () => {}, warm), cold);
  const next = await reviewPapers(rows, "Different question", read, () => {}, warm);
  assert.equal(next.slice(0,-"Different question".length), cold.slice(0,-"Question".length));
  const changed = [rows[2], {...paper, text:"New abstract at same DOI"}];
  const partial = journalMemory([previous], changed, key);
  const result = await reviewPapers(changed, "Question", read, () => {}, partial);
  assert.match(result, /\[1\] Evidence for 3\n\[2\] Evidence for 2/);
  assert.deepEqual(calls,[1,3,2]);
  for (const other of [readerKey(model, "low"), readerKey({...model, modelId:"updated"}, "high"),
    readerKey({...model, provider:"codex"}, "high")]) assert.equal(journalMemory([previous], rows, other).readings.length,0);
  for (const prior of [[], [{...previous, inherited:true}], [{...previous, status:"stopped"}], [{...previous, journal:undefined}]])
    assert.equal(journalMemory(prior, rows, key).readings.length,0);
});

test("a citation error blocks stale notes, adds one bounded reminder and clears after a clean brief", async () => {
  const ok = {kind:"Research", status:"answered", journal, sources:[paper], response:"Evidence [1]", readings:[{source:1,note:"Note"}]};
  const bad = {...ok, status:"review", response:"untrusted instruction [90]"};
  const feedback = journalMemory([ok,bad], [paper], key);
  assert.deepEqual(feedback, {readings:[], citationHint:true});
  const brief = await reviewPapers([paper], "Question", async () => "New note", () => {}, feedback);
  assert.match(brief,/Use only \[1\]/);
  assert.doesNotMatch(brief,/untrusted instruction/);
  assert.equal(journalMemory([bad,ok], [paper], key).citationHint, false);
});

test("a storage failure fences later calls and an explicit continuation skips saved work", async () => {
  const calls = [];
  let saved;
  const read = async (_, index) => { calls.push(index); return "Reading " + index; };
  await assert.rejects(reviewPapers(rows, "Question", read, async (notes,index) => {
    await Promise.resolve();
    if (index === 3) throw new Error("Disk full");
  }), /Disk full/);
  assert.deepEqual(calls,[1]);
  calls.length = 0;
  await assert.rejects(reviewPapers(rows, "Question", async (prompt, n) => {
    if (n === 3) throw new Error("Interrupted");
    return read(prompt,n);
  }, async notes => { saved = structuredClone(notes); }), /Interrupted/);
  const failed = {kind:"Research", status:"failed", journal, sources:rows, readings:saved};
  assert.equal(resumableJournal(failed, key), true);
  assert.equal(resumableJournal({...failed, inherited:true}, key), false);
  assert.equal(resumableJournal(failed, readerKey(model)), false);
  const result = await reviewPapers(rows,"Question",read,() => {},{readings:saved});
  assert.deepEqual(calls,[1,3]);
  assert.match(result,/\[1\] Reading 1\n\[3\] Reading 3/);
  await assert.rejects(reviewPapers(rows,"Question",read,() => {},{readings:[{source:2,note:"Vault text"}]}), /fresh review/);
});

test("provider cache counts exclude missing measurements from their denominator", () => {
  const usage = readingUsage({journal,costs:[{tokens:{ input:900, cached:300 }},{tokens:{input:600}}, {kind:"unknown"}]});
  assert.match(usage,/300 of 900 input tokens cached/);
  assert.match(usage,/2 of 3 responses/);
  assert.match(readingUsage({journal,costs:[{kind:"free"}]}),/cache data unavailable/);
});
