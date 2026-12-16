import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["frontend/src/bounty/chat/literatureReview.ts"],
  platform: "node", bundle: true, write: false, format: "esm",
});
const {reviewPapers, citationCheck, sourceKey} = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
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
