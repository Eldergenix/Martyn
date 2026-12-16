import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  stdin: {
    contents: `export * from "./frontend/src/bounty/i18n/index.ts";
      export { catalogs } from "./frontend/src/bounty/i18n/catalogs.ts";
      export { en } from "./frontend/src/bounty/i18n/messages/en.ts";
      export { matchLocale, direction } from "./frontend/src/bounty/i18n/locales.ts";`,
    resolveDir: process.cwd(), loader: "ts",
  },
  platform: "node", bundle: true, write: false, format: "esm",
});
const i18n = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const { catalogs, en, locales, matchLocale, direction, translate, plural } = i18n;
const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join();

test("every supported language translates every key with the same placeholders", () => {
  const keys = Object.keys(en);
  assert.ok(locales.length >= 15, "ship the most widely spoken languages");
  for (const { code } of locales) {
    const catalog = catalogs[code];
    assert.ok(catalog, `catalog for ${code}`);
    assert.deepEqual(Object.keys(catalog).filter(k => !(k in en)), [], `${code} has no unknown keys`);
    for (const key of keys) {
      assert.equal(typeof catalog[key], "string", `${code} translates ${key}`);
      assert.ok(catalog[key].trim(), `${code} ${key} is not empty`);
      assert.equal(placeholders(catalog[key]), placeholders(en[key]), `${code} ${key} keeps its placeholders`);
    }
    if (code !== "en") {
      const same = keys.filter(key => catalog[key] === en[key]).length;
      assert.ok(same / keys.length < 0.2, `${code} is mostly translated (${same} strings match English)`);
    }
  }
});

test("system languages map to the closest supported locale", () => {
  assert.equal(matchLocale(["zh-HK"]), "zh-TW");
  assert.equal(matchLocale(["zh-Hant-TW"]), "zh-TW");
  assert.equal(matchLocale(["zh"]), "zh-CN");
  assert.equal(matchLocale(["zh-Hans-SG"]), "zh-CN");
  assert.equal(matchLocale(["pt-PT"]), "pt-BR");
  assert.equal(matchLocale(["es-MX"]), "es");
  assert.equal(matchLocale(["xx-YY", "ja-JP"]), "ja");
  assert.equal(matchLocale(["en-GB"]), "en");
  assert.equal(matchLocale([]), "en");
  assert.equal(direction("ar"), "rtl");
  assert.equal(direction("ur"), "rtl");
  assert.equal(direction("ja"), "ltr");
});

test("messages interpolate values and choose plural forms", () => {
  assert.equal(translate("en", "providers.refresh", { provider: "OpenRouter" }), "Refresh OpenRouter");
  assert.equal(plural("en", "history.messages", 1), "1 message");
  assert.equal(plural("en", "history.messages", 3), "3 messages");
  assert.match(translate("ja", "providers.refresh", { provider: "OpenRouter" }), /OpenRouter/);
  assert.doesNotMatch(translate("es", "chat.welcome"), /What can I help/);
});

test("every translated UI string refers to a key in the English catalog", async () => {
  const root = "frontend/src/bounty";
  const files = (await readdir(root, { recursive: true })).filter(f => /\.tsx?$/.test(f) && !f.startsWith("i18n"));
  const used = new Set();
  for (const file of files) {
    const source = await readFile(join(root, file), "utf8");
    for (const match of source.matchAll(/\bt\("([\w.]+)"/g)) used.add(match[1]);
  }
  assert.ok(used.size > 100, "the workspace uses the catalog");
  assert.deepEqual([...used].filter(key => !(key in en)), []);
});
