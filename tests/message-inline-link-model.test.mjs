import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-message-links-"));
const outfile = path.join(directory, "links.mjs");
await build({
  entryPoints: ["frontend/src/recovered/features/conversation/workspace/message-inline-link-model.ts"],
  outfile,
  bundle: true,
  format: "esm",
  platform: "node"
});
const { readMessageMarkdownLink, trimMessageAutolink } = await import(pathToFileURL(outfile).href);
after(() => rm(directory, { recursive: true, force: true }));

test("authored links retain nested labels, complete balanced destinations and explicit metadata", () => {
  const authored = String.raw`![shown [label] \] text](https://actual.example/a_(b(c))/literal\(value\) "escaped \"title\"")`;
  const text = `Before ${authored} after`;
  assert.deepEqual(readMessageMarkdownLink(text, 7), {
    label: String.raw`shown [label] \] text`,
    destination: "https://actual.example/a_(b(c))/literal(value)",
    image: true,
    end: 7 + authored.length
  });
  const angle = "[https://shown.example](<https://actual.example/path with spaces> 'Title')";
  assert.deepEqual(readMessageMarkdownLink(angle, 0), {
    label: "https://shown.example",
    destination: "https://actual.example/path with spaces",
    image: false,
    end: angle.length
  });
  const reference = "[Skill](skill://owner/review_(current))";
  assert.equal(readMessageMarkdownLink(reference, 0)?.destination, "skill://owner/review_(current)");
  assert.equal(readMessageMarkdownLink("[Empty]( 'Title')", 0)?.destination, "");
  assert.equal(readMessageMarkdownLink("[Empty]()", 0)?.destination, "");
});

test("incomplete or malformed links remain literal and excessive nesting is rejected", () => {
  for (const text of [
    "[Label](https://example.com/a_(b)",
    "[Label](<https://example.com)",
    "[Label](https://example.com extra)",
    '[Label](https://example.com "unfinished)',
    '[Label]( "unfinished)',
    '[Label](https://example.com "title" extra)',
    "[Label](https://example.com/<invalid>)",
    "[Label\nnext](https://example.com)",
    "\\[Label](https://example.com)"
  ]) {
    const start = text.startsWith("\\") ? 1 : 0;
    assert.equal(readMessageMarkdownLink(text, start), null, text);
  }
  const nested = "[Label](https://example.com/" + "(".repeat(32) + "value" + ")".repeat(32) + ")";
  assert.equal(readMessageMarkdownLink(nested, 0)?.end, nested.length);
  const excessive = "[Label](https://example.com/" + "(".repeat(33) + "value" + ")".repeat(33) + ")";
  assert.equal(readMessageMarkdownLink(excessive, 0), null);
});

test("bare URLs retain matched trailing brackets and trim only external punctuation", () => {
  for (const [input, expected] of [
    ["https://example.com/a_(b)", "https://example.com/a_(b)"],
    ["https://example.com/a_(b)).", "https://example.com/a_(b)"],
    ["https://example.com/a_[b]{c}!,", "https://example.com/a_[b]{c}"],
    ["https://example.com/a]}).", "https://example.com/a"],
    ["https://example.com/a)(b)", "https://example.com/a)(b)"],
    ["www.example.com/search?q=(value):;", "www.example.com/search?q=(value)"]
  ]) assert.equal(trimMessageAutolink(input), expected, input);
});
