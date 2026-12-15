import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";
import { Window } from "happy-dom";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-message-markdown-"));
const outfile = path.join(directory, "markdown.mjs");
await build({
  stdin: { contents: `
export { messageMarkdownParts, messageMarkdownInline, messageMarkdownInlineText } from "./frontend/src/recovered/features/conversation/workspace/message-markdown-model.ts";
export { messageTableClipboardContent } from "./frontend/src/recovered/features/conversation/workspace/message-table-clipboard.ts";
export { segmentRevealText, reconcileRevealIdentity, createMessageRevealPlan, createRevealTimeline, bookRevealSegment, EMPTY_REVEAL_IDENTITY } from "./frontend/src/recovered/features/conversation/workspace/streaming-message-reveal-model.ts";
`, resolveDir: process.cwd(), loader: "ts" },
  outfile,
  bundle: true,
  format: "esm",
  platform: "node"
});
const {
  messageMarkdownParts, messageMarkdownInline, messageMarkdownInlineText, messageTableClipboardContent,
  segmentRevealText, reconcileRevealIdentity, createMessageRevealPlan, createRevealTimeline, bookRevealSegment,
  EMPTY_REVEAL_IDENTITY
} = await import(pathToFileURL(outfile).href);
after(() => rm(directory, { recursive: true, force: true }));

const plain = text => [{ kind: "text", text }];
const paragraph = (text, tight = false, inline = plain(text)) => ({ kind: "paragraph", text, inline, ...(tight ? { tight: true } : {}) });
const item = (text, extra = {}) => ({ text, blocks: [paragraph(text, true)], ...extra });

test("GFM table delimiters preserve escaped pipes in text and code and honor column alignment", () => {
  const markdown = [
    "| Left \\| label | Center | Right |",
    "| :--- | :---: | ---: |",
    "| \\|start | `a\\|b` | ``a`\\|b`` |",
    "| short | row |",
    "| extra | cells | stop | here |"
  ].join("\n");
  assert.deepEqual(messageMarkdownParts(markdown), [{
    kind: "table",
    block: {
      kind: "table",
      markdownSource: markdown,
      headers: ["Left | label", "Center", "Right"],
      alignments: ["left", "center", "right"],
      rows: [["|start", "`a|b`", "``a`|b``"], ["short", "row", ""], ["extra", "cells", "stop"]],
      headerInline: [plain("Left | label"), plain("Center"), plain("Right")],
      rowInline: [[plain("|start"), [{ kind: "code", text: "a|b" }], [{ kind: "code", text: "a`|b" }]],
        [plain("short"), plain("row"), []], [plain("extra"), plain("cells"), plain("stop")]]
    }
  }]);
  assert.deepEqual(messageMarkdownParts("| One |\n| --- |\n| value |"), [{
    kind: "table",
    block: { kind: "table", markdownSource: "| One |\n| --- |\n| value |", headers: ["One"], alignments: [null], rows: [["value"]], headerInline: [plain("One")], rowInline: [[plain("value")]] }
  }]);
  const literalPipes = "only \\| escaped and `inline|code`";
  assert.deepEqual(messageMarkdownParts(literalPipes), [{
    kind: "prose", blocks: [paragraph(literalPipes, false, [...plain("only | escaped and "), { kind: "code", text: "inline|code" }])]
  }]);
});

test("table source maps preserve CRLF, escaped cells and nested source boundaries for copy", () => {
  const token = "\uE000cw0:0\uE001";
  const source = `| Ref \\| name | Value |\r\n| :--- | ---: |\r\n| ${token} | 12 |\r\n`;
  const table = messageMarkdownParts(`Before\r\n\r\n${source}\r\nAfter`).find(part => part.kind === "table").block;
  assert.equal(table.markdownSource, source);
  assert.equal(table.rows[0][0], token);
  const quoteSource = source.split(/(?<=\r\n)/u).map(line => `> ${line}`).join("");
  const quote = messageMarkdownParts(`Before\r\n\r\n${quoteSource}>\r\nAfter`)[0].blocks.find(block => block.kind === "blockquote");
  assert.equal(quote.blocks.find(block => block.kind === "table").markdownSource, quoteSource);
  const listSource = source.split(/(?<=\r\n)/u).map(line => `  ${line}`).join("");
  const list = messageMarkdownParts(`- Table\r\n\r\n${listSource}\r\nAfter`)[0].blocks.find(block => block.kind === "list");
  assert.equal(list.items[0].blocks.find(block => block.kind === "table").markdownSource, listSource);
  const window = new Window({ settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true, disableIframePageLoading: true } });
  try {
    const rendered = window.document.createElement("table");
    rendered.innerHTML = '<tbody><tr><td><span data-type="workflow-reference" data-id="skill:%opaque" data-label="Drive">Drive</span></td><td>12</td></tr></tbody>';
    const content = messageTableClipboardContent(rendered, table.markdownSource.replace(token, "@Drive"));
    assert.equal(content.text, source.replace(token, "@Drive"));
    assert.doesNotMatch(content.text, /\uE000cw/);
    assert.match(content.html, /data-id="skill:%opaque"/);
    assert.match(content.html, /data-type="workflow-reference"/);
  } finally { window.happyDOM.abort(); }
});

test("imported table clipboard preserves cells and reference ownership without active content", () => {
  const window = new Window({ settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true, disableIframePageLoading: true } });
  try {
    const table = window.document.createElement("table");
    table.innerHTML = `<thead><tr><th scope="col">Reference</th><th>Details</th></tr></thead><tbody><tr><td colspan="2" onclick="bad()" style="text-align:center;background:red">
<span data-type="context-reference" data-kind="file" data-id="file:%opaque" data-label="Plan" data-sourceagentid="source-chat" data-entryid="entry-a" data-providerid="indexed-files"><span data-markdown-copy="exclude"><svg><text>icon</text></svg></span>Plan</span><strong> bold</strong></td><td><p>First</p><p>Second <a href="https://example.com/a_(b)">Web</a></p><a href="javascript:bad()">Unsafe</a><script>bad()</script><img><span data-markdown-copy="exclude">Action</span></td></tr></tbody>`;
    const content = messageTableClipboardContent(table);
    assert.equal(content.text, "Reference\tDetails\n\nPlan bold\tFirst\nSecond Web\nUnsafe");
    assert.match(content.html, /colspan="2"/);
    assert.match(content.html, /text-align: center/);
    assert.match(content.html, /data-id="file:%opaque"/);
    assert.match(content.html, /data-sourceagentid="source-chat"/);
    assert.match(content.html, /data-entryid="entry-a"/);
    assert.match(content.html, /data-providerid="indexed-files"/);
    assert.match(content.html, /href="https:\/\/example.com\/a_\(b\)"/);
    assert.doesNotMatch(content.html, /<script|<svg|<img|onclick=|javascript:|background|data-markdown-copy|Action|icon/);
  } finally { window.happyDOM.abort(); }
});

test("incremental fenced code stays code until the matching marker and length arrive", () => {
  const unfinished = "Before\r\n\r\n````ts\r\nconst value = `text`;\r\n```\r\n~~~\r\n";
  const prefix = [{ kind: "prose", blocks: [paragraph("Before")] }];
  const code = "const value = `text`;\r\n```\r\n~~~\r\n";
  assert.deepEqual(messageMarkdownParts(unfinished), [...prefix, { kind: "code", language: "ts", code, complete: false }]);
  assert.deepEqual(messageMarkdownParts(unfinished + "````\r\nAfter"), [
    ...prefix,
    { kind: "code", language: "ts", code: code.replace(/\r\n$/, ""), complete: true },
    { kind: "prose", blocks: [paragraph("After")] }
  ]);
  assert.deepEqual(messageMarkdownParts("```"), [{ kind: "code", language: "", code: "", complete: false }]);
  const suffix = "const value = 1;";
  for (const options of [{}, { isStreaming: true }]) {
    assert.deepEqual(messageMarkdownParts(`\`\`\`ts\r\n${suffix}`, options), [{ kind: "code", language: "ts", code: suffix, complete: false }]);
    assert.deepEqual(messageMarkdownParts(`\`\`\`ts\r\n${suffix}\r\n`, options), [{ kind: "code", language: "ts", code: `${suffix}\r\n`, complete: false }]);
    assert.deepEqual(messageMarkdownParts("```ts\n[Open](https://partial", options), [{ kind: "code", language: "ts", code: "[Open](https://partial", complete: false }]);
  }
});

test("streaming inline tails defer partial links while retaining tasks, atoms and exact table source", () => {
  const streaming = { isStreaming: true };
  const inline = (text, options) => messageMarkdownParts(text, options)[0].blocks[0].inline;
  for (const tail of ["[Open", "[Open]", "[Open](https://example.com/a_(b)", "[Open](<https://example.com/a_(b)> \"Plan", "[Open][partial", "[Open [nested] \\] label](https://partial"]) {
    assert.deepEqual(inline(`See ${tail}`, streaming), plain("See "));
  }
  const unfinished = "See [Open](https://example.com/a_(b)";
  assert.equal(messageMarkdownInlineText(inline(unfinished)), unfinished);
  const complete = "See [Open [nested] \\] label](<https://example.com/a_(b)> \"Plan\")";
  assert.deepEqual(inline(complete, streaming), inline(complete));
  assert.equal(inline(complete, streaming)[1].destination, "https://example.com/a_(b)");
  assert.equal(inline(complete, streaming)[1].title, "Plan");
  for (const literal of ["Escaped \\[literal", "Use `[literal](https://partial`", "Use `[literal](https://partial", "Use \\**literal", "2 * 3", ":codex-followup[unfinished"]) {
    assert.deepEqual(inline(literal, streaming), inline(literal));
  }
  assert.deepEqual(inline("Lead **Working", streaming), inline("Lead **Working**"));
  assert.deepEqual(inline("Lead ***Working", streaming), inline("Lead ***Working***"));
  assert.deepEqual(inline("Lead **Working `unfinished", streaming), inline("Lead **Working `unfinished"));
  const task = messageMarkdownParts("- [x] See [Open](https://partial", streaming)[0].blocks[0].items[0];
  assert.equal(task.checked, true);
  assert.deepEqual(task.blocks[0].inline, plain("See "));
  const taskEmphasis = messageMarkdownParts("- [ ] **Working", streaming)[0].blocks[0].items[0];
  const completedTaskEmphasis = messageMarkdownParts("- [ ] **Working**")[0].blocks[0].items[0];
  assert.equal(taskEmphasis.checked, false);
  assert.deepEqual(taskEmphasis.blocks[0].inline, completedTaskEmphasis.blocks[0].inline);
  const token = "\uE000cw3:5\uE001";
  assert.deepEqual(inline(`See ${token} [Open](https://partial`, streaming), plain(`See ${token} `));
  assert.deepEqual(messageMarkdownParts("![diagram](https://partial", streaming), []);
  const tableSource = `| Ref | Link |\r\n| --- | --- |\r\n| old | [Done](https://done.test/done) |\r\n| ${token} | [Open](https://partial`;
  const table = messageMarkdownParts(tableSource, streaming)[0].block;
  assert.equal(table.markdownSource, tableSource);
  assert.equal(table.rowInline[0][1][0].destination, "https://done.test/done");
  assert.deepEqual(table.rowInline[1][0], plain(token));
  assert.deepEqual(table.rowInline[1][1], []);
  const pendingLabel = messageMarkdownParts("| Ref | Link |\n| --- | --- |\n| [Stable] | [Pending]", streaming)[0].block;
  assert.deepEqual(pendingLabel.rowInline[0][0], plain("[Stable]"));
  assert.deepEqual(pendingLabel.rowInline[0][1], []);
  const settledTable = messageMarkdownParts(`${tableSource}) |`, streaming)[0].block;
  assert.deepEqual(settledTable.rowInline, messageMarkdownParts(`${tableSource}) |`)[0].block.rowInline);
  const unfinishedSeparator = "| Ref | Link |\n| --- |";
  assert.deepEqual(messageMarkdownParts(unfinishedSeparator, streaming), messageMarkdownParts(unfinishedSeparator));
  const readyHeader = messageMarkdownParts(`${unfinishedSeparator} --- |`, streaming)[0].block;
  assert.deepEqual(readyHeader.headers, ["Ref", "Link"]);
  assert.deepEqual(readyHeader.rows, []);
});

test("streamed reveal preserves identity and makes every burst readable on arrival", () => {
  const beginning = reconcileRevealIdentity(segmentRevealText("Hel"), EMPTY_REVEAL_IDENTITY);
  const appended = reconcileRevealIdentity(segmentRevealText("Hello world"), beginning);
  const grown = reconcileRevealIdentity(segmentRevealText("Hello world!"), appended);
  assert.equal(appended.segments[0].key, beginning.segments[0].key);
  assert.deepEqual(grown.segments.map(segment => segment.key), appended.segments.map(segment => segment.key));
  assert.equal(grown.nextId, appended.nextId);
  assert.equal(beginning.segments[0].content, "Hel");
  for (const text of [" Hello, world!\r\n", "Grüße 世界 👋\n"]) assert.equal(segmentRevealText(text).join(""), text);

  const duplicates = reconcileRevealIdentity(["echo", "echo", "tail"], EMPTY_REVEAL_IDENTITY);
  const moved = reconcileRevealIdentity(["tail", "echo", "echo", "new"], duplicates);
  assert.deepEqual(moved.segments.slice(0, 3).map(segment => segment.key), [duplicates.segments[2].key, duplicates.segments[1].key, duplicates.segments[0].key]);
  assert.equal(new Set(moved.segments.map(segment => segment.key)).size, moved.segments.length);
  assert.equal(moved.nextId, duplicates.nextId + 1);

  const committed = Object.freeze({
    nextId: appended.nextId,
    segments: Object.freeze(appended.segments.map(segment => Object.freeze({ ...segment })))
  });
  const committedSnapshot = structuredClone(committed);
  const abandoned = reconcileRevealIdentity(["Hello ", "world", "unused", "unused again"], committed);
  const accepted = reconcileRevealIdentity(["Hello ", "world", "real"], committed);
  assert.deepEqual(committed, committedSnapshot);
  assert.equal(accepted.nextId, committed.nextId + 1);
  assert.equal(accepted.segments[2].key, abandoned.segments[2].key);
  assert.equal(abandoned.segments[2].content, "unused");

  const atom = "\uE000cw3:5\uE001";
  const parts = messageMarkdownParts([
    "# Heading", "", `Lead ${atom} **bold** and *emphasis* and ~~strike~~ [HiddenLabel](https://example.test/path) \`InlineCode\` \\(x^2\\)`,
    "", "- [x] task", "", "> quoted", "", "| Header | Href |", "| --- | --- |",
    `| cell ${atom} after | [TableLink](https://table.test/path) |`, "", "```ts", "const secret = 1;", "```", "", "$$", "y^2", "$$"
  ].join("\n"));
  const plan = createMessageRevealPlan(parts, committed);
  assert.deepEqual(committed, committedSnapshot);
  const revealed = plan.identity.segments.map(segment => segment.content).join("");
  for (const text of ["Heading", "Lead", "bold", "emphasis", "strike", "HiddenLabel", "task", "quoted", "Header", "Href", "cell", "after", "TableLink"]) assert.ok(revealed.includes(text), text);
  for (const excluded of ["example.test", "InlineCode", "x^2", "table.test", "secret", "y^2", atom]) assert.ok(!revealed.includes(excluded), excluded);
  const prose = parts.find(part => part.kind === "prose").blocks.find(block => block.kind === "paragraph");
  const proseAtom = prose.inline.find(node => node.kind === "text" && node.text.includes(atom));
  assert.equal(plan.byNode.get(proseAtom).get(0).map(segment => segment.content).join(""), "Lead ");
  assert.equal(plan.byNode.get(proseAtom).get(1), undefined);
  assert.equal(plan.byNode.get(proseAtom).get(2).map(segment => segment.content).join(""), " ");
  assert.equal(proseAtom.text, `Lead ${atom} `);
  for (const node of prose.inline) {
    if (node.kind === "link") for (const label of node.children) assert.equal(plan.byNode.get(label).get(0).map(segment => segment.content).join(""), label.text);
    else if (node.kind === "code" || node.kind === "math") assert.equal(plan.byNode.get(node), undefined);
  }
  const table = parts.find(part => part.kind === "table").block;
  const tableAtom = table.rowInline[0][0][0];
  assert.equal(plan.byNode.get(tableAtom).get(0).map(segment => segment.content).join(""), "cell ");
  assert.equal(plan.byNode.get(tableAtom).get(1), undefined);
  assert.equal(plan.byNode.get(tableAtom).get(2).map(segment => segment.content).join(""), " after");
  for (const label of table.rowInline[0][1][0].children) assert.equal(plan.byNode.get(label).get(0).map(segment => segment.content).join(""), label.text);

  const nested = messageMarkdownParts("- Parent\n  - [x] Child\n- Sibling");
  const nestedPlan = createMessageRevealPlan(nested, EMPTY_REVEAL_IDENTITY);
  assert.deepEqual(nestedPlan.identity.segments.map(segment => segment.content), ["Parent", "Child", "Sibling"]);
  const parent = nested[0].blocks[0].items[0], child = parent.blocks[1].items[0], sibling = nested[0].blocks[0].items[1];
  for (const [index, listItem] of [parent, child, sibling].entries()) {
    assert.deepEqual(nestedPlan.byListItem.get(listItem), { startIndex: index, segmentKey: nestedPlan.identity.segments[index].key });
    assert.equal(nestedPlan.byNode.get(listItem.blocks[0].inline[0]).get(0)[0].key, nestedPlan.byListItem.get(listItem).segmentKey);
  }
  const linkBefore = createMessageRevealPlan(messageMarkdownParts("See [Linked words](https://example.test/old)"), EMPTY_REVEAL_IDENTITY);
  const linkAfter = createMessageRevealPlan(messageMarkdownParts("See [Linked words](https://example.test/new)"), linkBefore.identity);
  assert.deepEqual(linkAfter.identity.segments.map(segment => segment.key), linkBefore.identity.segments.map(segment => segment.key), "navigation changes do not replay the same label words");

  const timeline = createRevealTimeline(), now = 1_000;
  assert.equal(bookRevealSegment(timeline, "first", now), 0);
  assert.equal(bookRevealSegment(timeline, "second", now), 0);
  const delays = Array.from({ length: 2_000 }, (_value, index) => bookRevealSegment(timeline, `burst-${index}`, now));
  assert.ok(delays.every(delay => delay === 0), "a large received burst never queues words for a later frame");
  assert.equal(bookRevealSegment(timeline, "next-delta", now + 16), 0, "the next delta does not wait for the previous burst");
  const firstStart = timeline.starts.get("first"), starts = [...timeline.starts];
  timeline.settled.add("first");
  assert.equal(bookRevealSegment(timeline, "first", now + 300), firstStart - now - 300);
  assert.deepEqual([...timeline.starts], starts);
  assert.ok(timeline.settled.has("first"));
  assert.equal(bookRevealSegment(timeline, "after-idle", now + 5_000), 0);
  assert.equal(timeline.starts.get("after-idle"), now + 5_000);
});

test("shared prose retains tasks, quotes, math and literal inline content for safe rendering", () => {
  const literal = "Authored [link](https://example.com) and \uE000context-chip\uE001 <span>literal</span>";
  const literalInline = [...plain("Authored "), { kind: "link", destination: "https://example.com", children: plain("link"), raw: "[link](https://example.com)" },
    ...plain(" and \uE000context-chip\uE001 <span>literal</span>")];
  assert.deepEqual(messageMarkdownParts(`# Heading\n\n${literal}\n\n- [x] Done\n- [ ] Pending\n\n3. Third\n\n> First\n> Second\n\n$$\nx^2\n$$\n\n---`), [{
    kind: "prose",
    blocks: [
      { kind: "heading", level: 1, text: "Heading", inline: plain("Heading") },
      paragraph(literal, false, literalInline),
      { kind: "list", ordered: false, tight: true, items: [item("Done", { task: true, checked: true }), item("Pending", { task: true, checked: false })] },
      { kind: "list", ordered: true, start: 3, tight: true, items: [item("Third")] },
      { kind: "blockquote", text: "First\nSecond", blocks: [paragraph("First\nSecond", false, [...plain("First"), { kind: "break", hard: false }, ...plain("Second")])] },
      { kind: "math", expression: "x^2" },
      { kind: "horizontal-rule" }
    ]
  }]);
});

test("nested lists and quotes retain multi-block items and nested complete code", () => {
  const markdown = "- Parent\n\n  Second paragraph\n\n  - [x] Child\n    continuation\n\n    ```ts\n    const value = 1;\n    ```\n\n- Sibling\n\n> Outer\n>\n> > Inner";
  const blocks = messageMarkdownParts(markdown)[0].blocks;
  const list = blocks[0];
  assert.equal(list.kind, "list");
  assert.equal(list.tight, false);
  assert.equal(list.items.length, 2);
  assert.equal(list.items[0].blocks[0].text, "Parent");
  assert.equal(list.items[0].blocks[1].text, "Second paragraph");
  const child = list.items[0].blocks[2].items[0];
  assert.equal(child.checked, true);
  assert.equal(child.blocks[0].text, "Child\ncontinuation");
  assert.deepEqual(child.blocks[1], { kind: "code", language: "ts", code: "const value = 1;", complete: true });
  const quote = blocks[1];
  assert.equal(quote.kind, "blockquote");
  assert.equal(quote.blocks[0].text, "Outer");
  assert.equal(quote.blocks[1].kind, "blockquote");
  assert.equal(quote.blocks[1].blocks[0].text, "Inner");
});

test("document reference links resolve across blocks while incomplete references remain literal", () => {
  const markdown = "##### Fifth\n###### Sixth\n\n[Open][web] and ![diagram][image] and [skill][]\n\n[web]: https://example.com/a_(b) \"Plan\"\n[image]: https://example.com/chart.png\n[skill]: skill://private-workflow";
  const blocks = messageMarkdownParts(markdown)[0].blocks;
  assert.deepEqual(blocks.slice(0, 2).map(block => block.level), [5, 6]);
  const links = blocks[2].inline.filter(node => node.kind === "link");
  assert.deepEqual(links.map(node => node.destination), ["https://example.com/a_(b)", "https://example.com/chart.png", "skill://private-workflow"]);
  assert.equal(links[0].title, "Plan");
  assert.equal(links[0].raw, "[Open][web]");
  assert.equal(links[1].image, true);
  assert.equal(blocks.length, 3);
  assert.deepEqual(messageMarkdownInline("[Open][later]"), plain("[Open][later]"));
  assert.equal(messageMarkdownInlineText(messageMarkdownInline("**Strong *nested*** and `literal`")), "Strong nested and literal");
});
