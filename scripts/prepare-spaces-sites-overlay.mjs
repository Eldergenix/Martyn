import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Prepare only the Sites functions against the exact currently deployed Worker.
// This script neither uploads a Worker nor changes Cloudflare configuration.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const apiRoot = resolve(root, '../../development/praxa-ai-IOS/infra/agent-api');
const dir = join(root, '.cache/spaces-sites-20261011');
const baselinePath = join(dir, 'praxa-agent-api/src/app.js');
const require = createRequire(join(apiRoot, 'package.json'));
const esbuild = require('esbuild');
const ts = require('typescript');
assert.equal(esbuild.version, '0.28.1');
assert.equal(ts.version, '6.0.3');

const sha = value => createHash('sha256').update(value).digest('hex');
const expectedBaseline = 'be1f4a78cc7ca96afc5530b5d5a309beae3a849f90ec0720dc8c16d86a2136d2';
const baseline = await readFile(baselinePath, 'utf8');
assert.equal(sha(baseline), expectedBaseline, 'The downloaded Worker changed');
assert.equal(Buffer.byteLength(baseline), 3933688);

function parse(source) {
  const ast = ts.createSourceFile('module.js', source, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
  assert.equal(ast.parseDiagnostics.length, 0, 'The module must parse before transplanting functions');
  return ast;
}

function declaration(ast, name, variable = false) {
  const matches = ast.statements.filter(node => variable
    ? ts.isVariableStatement(node) && node.declarationList.declarations.some(item => item.name.text === name)
    : ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.equal(matches.length, 1, `Expected one top-level declaration for ${name}`);
  const node = matches[0];
  if (variable) assert.equal(node.declarationList.declarations.length, 1);
  return { start: node.getStart(ast), end: node.end, text: node.getText(ast) };
}

function bindIdentifier(source, from, to) {
  const ast = parse(source);
  const replacements = [];
  const visit = node => {
    if (ts.isIdentifier(node) && node.text === from) replacements.push({ start: node.getStart(ast), end: node.end });
    ts.forEachChild(node, visit);
  };
  visit(ast);
  assert(replacements.length > 0, `Missing external symbol ${from}`);
  let result = source;
  for (const { start, end } of replacements.reverse()) result = result.slice(0, start) + to + result.slice(end);
  return result;
}

const selected = {
  'config.ts': ['sitesConfiguration', 'siteAddress'],
  'document.ts': ['sanitize', 'siteDocument'],
  'public.ts': ['servePublicSite'],
  'effects.ts': ['confirmServing'],
  'records.ts': ['siteView'],
};
const sourcePins = {};
const compiled = {};
for (const file of Object.keys(selected)) {
  const path = `src/sites/${file}`;
  const source = await readFile(join(apiRoot, path), 'utf8');
  sourcePins[path] = sha(source);
  const result = esbuild.transformSync(source, {
    loader: 'ts', format: 'esm', target: 'es2022', legalComments: 'none',
  });
  assert.equal(result.warnings.length, 0);
  compiled[file] = parse(result.code);
}

const ast = parse(baseline);
const constants = ['INTERACTIVE_SITE_DOCUMENT_CSP', 'interactivePermissions'];
for (const name of constants) assert(!new RegExp(`\\b${name}\\b`).test(baseline), `Existing symbol ${name}`);
const additions = constants.map(name => declaration(compiled['document.ts'], name, true).text).join('\n');
assert.equal(declaration(ast, 'hostname5', true).text.includes('[a-z0-9]'), true);
declaration(ast, 'unavailable5', true);
const patches = [];
for (const [file, names] of Object.entries(selected)) {
  for (const name of names) {
    const before = declaration(ast, name);
    let after = declaration(compiled[file], name).text;
    if (name === 'sitesConfiguration') after = bindIdentifier(after, 'hostname', 'hostname5');
    if (name === 'servePublicSite') after = bindIdentifier(after, 'unavailable', 'unavailable5');
    if (name === 'sanitize') after = `${additions}\n${after}`;
    assert.notEqual(before.text, after, `No change in ${name}`);
    patches.push({ label: name, start: before.start, end: before.end, before: before.text, after });
  }
}
patches.sort((a, b) => a.start - b.start);
for (let i = 1; i < patches.length; i++) assert(patches[i - 1].end <= patches[i].start);
let output = baseline;
for (const patch of [...patches].reverse()) output = output.slice(0, patch.start) + patch.after + output.slice(patch.end);
let inverse = output;
for (const patch of [...patches].reverse()) {
  const index = inverse.indexOf(patch.after);
  assert(index >= 0 && inverse.indexOf(patch.after, index + patch.after.length) < 0, `Ambiguous inverse for ${patch.label}`);
  inverse = inverse.slice(0, index) + patch.before + inverse.slice(index + patch.after.length);
}
assert.equal(inverse, baseline, 'Every byte outside the seven Sites functions must be retained');

const plan = {
  worker: 'praxa-agent-api', module: 'app.js', accountId: '848632a06864cae80cc056de74d74be1',
  baselineVersionId: '5675c789-37b9-4078-8282-cd69401dffff',
  baselineSha256: expectedBaseline, outputSha256: sha(output),
  baselineBytes: Buffer.byteLength(baseline), outputBytes: Buffer.byteLength(output),
  sourcePins, exactInverse: true, addedConstants: constants,
  bindings: {
    SITES_PUBLIC_BASE_HOST: 'spaces.praxa.io', SITES_PUBLIC_URL_STYLE: 'path',
    SITES_DOCUMENT_MODE: 'interactive', SITES_CONFIGURATION_REVISION: '1',
  },
  activation: 'Re-fetch current module/settings/deployment/latest version. Require baseline hash and version equality. Apply exact patches; require output hash and inverse equality. Upload app.js with current settings, strict inherited existing bindings, and only the four named new plain-text bindings. Do not replay local wrangler configuration.',
  patches,
};
await writeFile(join(dir, 'app-spaces.mjs'), output, { flag: 'wx', mode: 0o600 });
await writeFile(join(dir, 'overlay.json'), JSON.stringify(plan, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
const activationTemplate = await readFile(join(root, 'scripts/spaces-sites-cloudflare-activation.js'), 'utf8');
assert.equal(activationTemplate.split('/* PLAN */null').length, 2);
await writeFile(join(dir, 'activate-cloudflare.js'),
  activationTemplate.replace('/* PLAN */null', JSON.stringify(plan)), { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({
  baselineSha256: expectedBaseline, outputSha256: plan.outputSha256,
  outputBytes: plan.outputBytes, exactInverse: true,
  functions: patches.map(patch => patch.label), addedConstants: constants,
  output: join(dir, 'app-spaces.mjs'), plan: join(dir, 'overlay.json'),
}));
