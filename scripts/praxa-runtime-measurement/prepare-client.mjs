import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, lstat, mkdir, readFile, readdir, readlink, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "acorn";
import { transform } from "esbuild";
import { readPreparedClient } from "./client-selection.mjs";

// Recover a stable, explicitly NEW client after the temporary measurement
// artifacts were lost. This never launches Electron, sends a turn, builds the
// product, copies credentials, or claims the lost D2 bytes were recovered.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const identityMode = process.argv[2] === "prepare-identity";
const transportMode = process.argv[2] === "prepare-transport";
const destination = path.join(root, ".cache/praxa-runtime-repair-20261010", transportMode
  ? "client-recovered-transport" : identityMode ? "client-recovered-identity" : "client-recovered");
const pins = {
  ".build/praxa-preview/dist/node-agent-coordinator/main.cjs": "7a947cbb83201e66fe79f01e8732ba396e73f92a1c6228069bd717d327a5445a",
  ".build/praxa-preview/dist/electron-main/main.cjs": "69218d2fe595b5a249dc24655c04273810212a041e1a7abf02ce639edf2a1e92",
  ".build/praxa-preview/dist/host/host-main.cjs": "bd7758fbd84a14e41ff9de6a2705bb131962d6d819dac13754a81e3b7b4fc841",
  ".build/praxa-preview/dist/electron-preload/preload.cjs": "0cd826a8dc21483cddb13a7f466ec14f99a530bf7af723d98f2a53cf0a678595",
  ".build/praxa-preview/dist/electron-preload/preload-webview.cjs": "d1e9262627b59ef66ac0945699a04e4acf02d96da2d7b2dfc3a174b391ffa536",
  ".build/praxa-preview/dist/electron-preload/preload-vnc.cjs": "d76b90893ecabffdbfe6427834987006ff31fcdfe00db3ee02e7b619394f9af0",
  ".build/praxa-preview/package.json": "6db831fffb8ed21eefbb3451a2a3689083f0ffb290af04a0bca887357f652855",
  ".build/frontend-shell/index.html": "30f0ea618fe900192324282d353e9bd1cf536abd13b042c627a13fd1bde2b758",
  ".build/frontend-shell/assets/index-C_sTaluv.js": "f24994defe9b4552a6a25a89eb7d9b48aca4aea3db3ac84786a4bc30ae7063f5",
  ".build/frontend-shell/assets/index-C_sTaluv.js.map": "4d8163343510880241a64cbf284c83f834a3206d668400ff6b35987a36bc7b35",
  "source/shared/observability/praxa-send-latency.ts": "bb8d9dfcd5fde5cb7589de1124c31fe1d2bcbbfee676f3a911b8c5a3c9217edf",
  "source/node-agent-coordinator/praxa-transcript-latency.ts": "5af9e391d15c5149c1b9ac75f4964f7d4a227443cf4a736380c82836481f6f65",
  "source/node-agent-coordinator/praxa-platform-transcript.ts": "2bd41277956ae7a59c0f583b24f74baf65d35620adf5b6c55b4821e1f2ffc2ac",
  ...(identityMode ? { "source/shared/node/praxa-agent-client.ts": "b083aa4be5945798c0825ae68e12edcd7fd710979c4593ddd4ede8263a7a923e" } : {}),
};
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const pinned = async name => {
  const bytes = await readFile(path.join(root, name));
  assert.equal(digest(bytes), pins[name], `Changed input: ${name}`);
  return bytes.toString("utf8");
};

function uniqueRange(text, start, end) {
  const begin = text.indexOf(start);
  assert(begin >= 0 && text.indexOf(start, begin + start.length) < 0, `Ambiguous start: ${start}`);
  const finish = text.indexOf(end, begin + start.length);
  assert(finish > begin, `Missing end: ${end}`);
  return { start: begin, end: finish };
}
function topFunction(text, name) {
  const matches = parse(text, { ecmaVersion: "latest", sourceType: "script" }).body
    .filter(node => node.type === "FunctionDeclaration" && node.id.name === name);
  assert.equal(matches.length, 1, `Expected exact function ${name}`);
  return matches[0];
}
function localFunction(text, parent, name) {
  const matches = parent.body.body.filter(node => node.type === "FunctionDeclaration" && node.id.name === name);
  assert.equal(matches.length, 1, `Expected exact nested function ${name}`);
  return matches[0];
}
async function moduleText(source, renames) {
  const emitted = (await transform(source, { loader: "ts", format: "esm", target: "node22", legalComments: "none" })).code;
  const ast = parse(emitted, { ecmaVersion: "latest", sourceType: "module" });
  const removals = ast.body.filter(node => node.type === "ImportDeclaration" || node.type === "ExportNamedDeclaration");
  assert(removals.every(node => node.type !== "ExportNamedDeclaration" || !node.declaration), "Unexpected inline export");
  let result = emitted;
  for (const node of removals.reverse()) result = result.slice(0, node.start) + result.slice(node.end);
  // These two private module-level identifiers have known bundle-assigned names.
  // No generated names or other module bodies are rebuilt.
  for (const [from, to] of Object.entries(renames)) result = result.replace(new RegExp(`\\b${from}\\b`, "g"), to);
  return result.trim() + "\n\n";
}

function applyEdits(original, edits, label) {
  edits.sort((left, right) => left.start - right.start);
  for (let i = 1; i < edits.length; i++) assert(edits[i - 1].end <= edits[i].start, `Overlapping ${label} changes`);
  let patched = "", cursor = 0;
  for (const edit of edits) {
    patched += original.slice(cursor, edit.start);
    edit.outputStart = patched.length;
    patched += edit.after;
    cursor = edit.end;
  }
  patched += original.slice(cursor);
  let inverse = patched;
  for (const edit of [...edits].reverse()) {
    assert.equal(inverse.slice(edit.outputStart, edit.outputStart + edit.after.length), edit.after);
    inverse = inverse.slice(0, edit.outputStart) + edit.before + inverse.slice(edit.outputStart + edit.after.length);
  }
  assert.equal(inverse, original, `${label} inverse proof failed`);
  parse(patched, { ecmaVersion: "latest", sourceType: "script" });
  return patched;
}

async function identityInsertion(source, original) {
  const compiled = await moduleText(source, {}), owner = topFunction(compiled, "createAccountBoundPraxaClient");
  const marker = owner.body.body[1], statement = marker?.consequent?.body?.[0];
  assert.equal(marker?.type, "IfStatement");
  assert.equal(compiled.slice(marker.test.start, marker.test.end), 'process.env.PRAXA_CLIENT_IDENTITY_TRACE === "1"');
  assert.equal(marker.consequent.body.length, 1);
  assert.equal(statement?.expression?.callee?.object?.name, "console");
  assert.equal(statement?.expression?.callee?.property?.name, "info");
  const template = statement.expression.arguments[0], serialized = template?.expressions?.[0];
  assert.equal(statement.expression.arguments.length, 1);
  assert.equal(template?.type, "TemplateLiteral");
  assert.deepEqual(template.quasis.map(part => part.value.cooked), ["PRAXA_CLIENT_IDENTITY ", ""]);
  assert.equal(serialized?.callee?.object?.name, "JSON");
  assert.equal(serialized?.callee?.property?.name, "stringify");
  assert.equal(serialized.arguments.length, 1);
  const properties = serialized.arguments[0]?.properties;
  assert.deepEqual(properties?.map(item => item.key.name), ["userId", "productId", "apiUrl", "epoch"]);
  for (const property of properties) {
    assert.equal(property.value?.object?.name, "captured");
    assert.equal(property.value?.property?.name, property.key.name);
  }
  const target = topFunction(original, "createAccountBoundPraxaClient"), captured = target.body.body[0];
  assert.equal(original.slice(captured.start, captured.end), "const captured = options.session;");
  assert(!original.slice(target.start, target.end).includes("PRAXA_CLIENT_IDENTITY"), "Identity marker is already present");
  return { name: "createAccountBoundPraxaClient: opt-in routing identity", start: captured.end, end: captured.end,
    before: "", after: "\n  " + compiled.slice(marker.start, marker.end).replaceAll("\n", "\n  ") };
}

async function inventory(directory) {
  const rows = [];
  let totalBytes = 0;
  async function visit(relative) {
    const absolute = path.join(directory, relative), info = await lstat(absolute);
    if (info.isDirectory()) {
      for (const entry of (await readdir(absolute)).sort()) await visit(path.join(relative, entry));
      return;
    }
    assert(rows.length < 30000, "Client snapshot has too many entries");
    if (info.isSymbolicLink()) {
      const target = await readlink(absolute), resolved = await realpath(absolute);
      assert(resolved === directory || resolved.startsWith(directory + path.sep), `External mutable link: ${relative}`);
      rows.push({ path: relative, symlink: target });
      return;
    }
    assert(info.isFile(), `Unsupported snapshot entry: ${relative}`);
    totalBytes += info.size;
    assert(totalBytes <= 3 * 1024 ** 3, "Client snapshot exceeds bounded size");
    rows.push({ path: relative, bytes: info.size, mode: info.mode & 0o777, sha256: digest(await readFile(absolute)) });
  }
  await visit("");
  return { rows, totalBytes, sha256: digest(JSON.stringify(rows)) };
}

function semanticNode(value) {
  if (Array.isArray(value)) return value.map(semanticNode);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !["start", "end", "raw"].includes(key))
    .map(([key, child]) => [key, semanticNode(child)]));
}

async function prepareTransport() {
  const parentPath = path.join(root, ".cache/praxa-runtime-repair-20261010/client-recovered-identity/selection.json");
  const parentBytes = await readFile(parentPath);
  assert.equal(digest(parentBytes), "c0192b8f0f225ad6f7cc2037efa46a9fcb611ec3fe37cb6c59f9d7dc06e88d06", "Unexpected transport parent");
  const parent = await readPreparedClient(parentPath, root);
  const sourcePins = {
    "source/shared/node/praxa-agent-client.ts": "1f5c2b02c49b6d1f056ef47124c3892fb16bce491094c507f7af9b052be63a10",
    "../../development/praxa-agent-platform/packages/sdk/src/transport.ts": "85284d41b61d61fbb3c5978571aa2443de3f9281a4fda2258d2012e5dadfefcb",
  };
  const sources = {};
  for (const [name, expected] of Object.entries(sourcePins)) {
    const bytes = await readFile(path.resolve(root, name));
    assert.equal(digest(bytes), expected, `Changed transport source: ${name}`);
    sources[name] = bytes.toString("utf8");
  }
  const compiledClient = await moduleText(sources["source/shared/node/praxa-agent-client.ts"], {
    createPlatformClient: "createPraxaClient2", createHash: "praxaTransportDiagnosticCrypto.createHash",
  });
  const factory = topFunction(compiledClient, "createAccountBoundPraxaClient");
  const clientAst = parse(compiledClient, { ecmaVersion: "latest", sourceType: "script" });
  const stageSets = clientAst.body.filter(node => node.type === "VariableDeclaration"
    && node.declarations.some(item => item.id.name === "ADMISSION_TIMING_STAGES"));
  assert.equal(stageSets.length, 1, "Expected one diagnostic stage allowlist");
  const factoryText = 'var praxaTransportDiagnosticCrypto = require("node:crypto");\n'
    + compiledClient.slice(stageSets[0].start, stageSets[0].end) + "\n" + compiledClient.slice(factory.start, factory.end);
  const compiledTransport = await moduleText(sources[Object.keys(sourcePins)[1]], { createTransport: "createTransport2" });
  const patches = [];
  for (const relative of ["dist/electron-main/main.cjs", "dist/node-agent-coordinator/main.cjs"]) {
    const original = await readFile(path.join(parent.appDirectory, relative), "utf8");
    assert(!original.includes("praxaTransportDiagnosticCrypto") && !original.includes("ADMISSION_TIMING_STAGES"), "Transport overlay already present");
    const existingFactory = topFunction(original, "createAccountBoundPraxaClient");
    const token = owner => owner.body.body.find(node => node.type === "VariableDeclaration"
      && node.declarations.some(item => item.id.name === "currentToken"));
    assert(token(existingFactory) && token(factory), "Account fence missing");
    assert.deepEqual(semanticNode(token(existingFactory)), semanticNode(token(factory)), "Account fence changed");
    const sdkRange = uniqueRange(original, "// ../../development/praxa-agent-platform/packages/sdk/dist/transport.js\n",
      "// ../../development/praxa-agent-platform/packages/sdk/dist/steering.js\n");
    const edits = [
      { name: "reviewed platform SDK transport source", ...sdkRange, before: original.slice(sdkRange.start, sdkRange.end),
        after: "// ../../development/praxa-agent-platform/packages/sdk/src/transport.ts (constrained source overlay)\n" + compiledTransport },
      { name: "reviewed account-bound queued POST timing", start: existingFactory.start, end: existingFactory.end,
        before: original.slice(existingFactory.start, existingFactory.end), after: factoryText },
    ];
    const patched = applyEdits(original, edits, relative);
    patches.push({ relative, original, patched, edits });
  }
  await mkdir(destination, { mode: 0o700 }); // Exclusive sibling: preserve every selected artifact and capture.
  const app = path.join(destination, "app"), frontend = path.join(destination, "frontend");
  await cp(parent.appDirectory, app, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
  await cp(path.dirname(parent.rendererHtml), frontend, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
  assert.deepEqual((await inventory(app)).rows, parent.selection.appInventory.rows, "Parent app changed while copying");
  const frontendInventory = await inventory(frontend);
  assert.deepEqual(frontendInventory.rows, parent.selection.frontendInventory.rows, "Parent renderer changed while copying");
  await readPreparedClient(parentPath, root);
  for (const [name, expected] of Object.entries(sourcePins))
    assert.equal(digest(await readFile(path.resolve(root, name))), expected, `Concurrent transport source change: ${name}`);
  for (const patch of patches) await writeFile(path.join(app, patch.relative), patch.patched, { mode: 0o600 });
  const appInventory = await inventory(app);
  const changed = appInventory.rows.filter(row => JSON.stringify(row) !== JSON.stringify(parent.selection.appInventory.rows.find(old => old.path === row.path)));
  assert.deepEqual(changed.map(row => row.path), patches.map(patch => patch.relative));
  const proof = patch => ({ parentSha256: digest(patch.original), sha256: digest(patch.patched), bytes: Buffer.byteLength(patch.patched),
    inverseProof: true, spans: patch.edits.map(({ name, start, end, before, after }) => ({ name, start, end,
      beforeSha256: digest(before), afterSha256: digest(after) })) });
  const record = { ...parent.selection, preparedAt: new Date().toISOString(), appDirectory: app,
    rendererUrl: pathToFileURL(path.join(frontend, "index.html")).href, appInventory, frontendInventory,
    parentSelection: { path: parentPath, sha256: digest(parentBytes), appInventorySha256: parent.selection.appInventory.sha256,
      frontendInventorySha256: parent.selection.frontendInventory.sha256 },
    coordinator: proof(patches[1]),
    transportDiagnostic: { marker: "[praxa-client-transport]", enabledBy: "PRAXA_CLIENT_TRANSPORT_TRACE=1", sourcePins,
      electronMain: proof(patches[0]), coordinator: proof(patches[1]), accountFenceUnchanged: true,
      fields: ["requestId", "conversationId", "nonceHash", "stage", "epochMs", "monotonicMs", "elapsedMs", "success"] },
    identityDiagnostic: { ...parent.selection.identityDiagnostic, sourceSha256: sourcePins["source/shared/node/praxa-agent-client.ts"],
      electronMain: proof(patches[0]) } };
  await writeFile(path.join(destination, "selection.json"), JSON.stringify(record, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  console.log(JSON.stringify({ status: record.status, destination, appDirectory: app, rendererUrl: record.rendererUrl,
    coordinatorSha256: record.coordinator.sha256, mainSha256: record.transportDiagnostic.electronMain.sha256,
    frontendInventorySha256: frontendInventory.sha256 }));
}

async function prepare() {
  const sourceInputs = {};
  for (const name of Object.keys(pins)) sourceInputs[name] = await pinned(name);
  const original = sourceInputs[".build/praxa-preview/dist/node-agent-coordinator/main.cjs"];
  const edits = [];
  const add = (name, start, end, replacement) => edits.push({ name, start, end, before: original.slice(start, end), after: replacement });
  for (const [name, next, renames] of [
    ["source/shared/observability/praxa-send-latency.ts", "source/node-agent-coordinator/praxa-transcript-latency.ts", { id: "id4" }],
    ["source/node-agent-coordinator/praxa-transcript-latency.ts", "source/node-agent-coordinator/praxa-genui-actions.ts", { key: "key2" }],
  ]) {
    const range = uniqueRange(original, `// ${name}\n`, `// ${next}\n`);
    add(name, range.start, range.end, `// ${name}\n${await moduleText(sourceInputs[name], renames)}`);
  }
  const parent = topFunction(original, "createPraxaPlatformTranscript");
  const apply = localFunction(original, parent, "apply"), stream = localFunction(original, parent, "stream2");
  const currentSource = sourceInputs["source/node-agent-coordinator/praxa-platform-transcript.ts"];
  const within = (node, name, before, after, witness) => {
    assert(currentSource.includes(witness), `Owning source lacks ${name}`);
    const body = original.slice(node.start, node.end), start = body.indexOf(before);
    assert(start >= 0 && body.indexOf(before, start + before.length) < 0, `Ambiguous insertion: ${name}`);
    add(name, node.start + start, node.start + start + before.length, after);
  };
  const seen = "    if (track.seen.has(event.id)) return;\n";
  within(apply, "apply: local receipt capture", seen,
    seen + "    const receivedAt = options.latency ? { epochMs: Date.now(), monotonicMs: performance.now() } : void 0;\n",
    "const receivedAt = options.latency ? { epochMs: Date.now(), monotonicMs: performance.now() } : undefined;");
  const filtered = "        view.messages = view.messages.filter((message) => message.id !== id5);\n";
  within(apply, "apply: first live parent text", filtered,
    filtered + '        if (track.text.trim()) options.latency?.observePlatformStage(view.address, track.submission.id, "coordinator-stream-first-text", receivedAt);\n',
    '"coordinator-stream-first-text", receivedAt);');
  const terminal = '      track.submission = { ...track.submission, status: event.type === "submission.completed"';
  within(apply, "apply: terminal event receipt", terminal,
    '      options.latency?.observePlatformStage(view.address, track.submission.id, "coordinator-terminal-event", receivedAt);\n' + terminal,
    '"coordinator-terminal-event", receivedAt);');
  const loop = "        for await (const event of options.client.submissions.observe(track.submission.id, {\n";
  within(stream, "stream: observation start", loop,
    '        options.latency?.observePlatformStage(view.address, track.submission.id, "coordinator-observe-start");\n' + loop,
    '"coordinator-observe-start");');
  assert.equal(edits.length, 6);
  const originalMain = sourceInputs[".build/praxa-preview/dist/electron-main/main.cjs"], mainEdits = [];
  if (identityMode) {
    const identitySource = sourceInputs["source/shared/node/praxa-agent-client.ts"];
    edits.push(await identityInsertion(identitySource, original));
    mainEdits.push(await identityInsertion(identitySource, originalMain));
  }
  const patched = applyEdits(original, edits, "Coordinator");
  const patchedMain = identityMode ? applyEdits(originalMain, mainEdits, "Electron main") : originalMain;
  for (const marker of ["coordinator-transcript-latency", "coordinator-stream-first-text", "coordinator-terminal-event", "transcript-lifecycle-v1"])
    assert(patched.includes(marker), `Missing selected coordinator marker: ${marker}`);

  await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
  await mkdir(destination, { mode: 0o700 }); // Existing output is never overwritten.
  const app = path.join(destination, "app"), frontend = path.join(destination, "frontend");
  const beforeApp = await inventory(path.join(root, ".build/praxa-preview"));
  const beforeFrontend = await inventory(path.join(root, ".build/frontend-shell"));
  await cp(path.join(root, ".build/praxa-preview"), app, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
  await cp(path.join(root, ".build/frontend-shell"), frontend, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
  const copiedApp = await inventory(app), copiedFrontend = await inventory(frontend);
  assert.deepEqual(copiedApp.rows, beforeApp.rows, "App changed while copying");
  assert.deepEqual(copiedFrontend.rows, beforeFrontend.rows, "Frontend changed while copying");
  for (const name of Object.keys(pins)) await pinned(name); // Detect concurrent changed inputs.
  await writeFile(path.join(app, "dist/node-agent-coordinator/main.cjs"), patched, { mode: 0o600 });
  if (identityMode) await writeFile(path.join(app, "dist/electron-main/main.cjs"), patchedMain, { mode: 0o600 });
  const afterApp = await inventory(app);
  const changed = afterApp.rows.filter(row => JSON.stringify(row) !== JSON.stringify(beforeApp.rows.find(old => old.path === row.path)));
  assert.deepEqual(changed.map(row => row.path), identityMode
    ? ["dist/electron-main/main.cjs", "dist/node-agent-coordinator/main.cjs"] : ["dist/node-agent-coordinator/main.cjs"]);
  const record = { schema: "praxa-recovered-client-v1", preparedAt: new Date().toISOString(),
    status: "prepared_only", installed: false, selected: false, invoked: false, measured: false,
    historicalPrivateArtifactsRecovered: false, sourceRoot: root, appDirectory: app,
    rendererUrl: pathToFileURL(path.join(frontend, "index.html")).href,
    pins, coordinator: { parentSha256: digest(original), sha256: digest(patched), bytes: Buffer.byteLength(patched), inverseProof: true,
      spans: edits.map(({ name, start, end, before, after }) => ({ name, start, end, beforeSha256: digest(before), afterSha256: digest(after) })) },
    ...(identityMode ? { identityDiagnostic: { marker: "PRAXA_CLIENT_IDENTITY", enabledBy: "PRAXA_CLIENT_IDENTITY_TRACE=1",
      fields: ["userId", "productId", "apiUrl", "epoch"], sourceSha256: pins["source/shared/node/praxa-agent-client.ts"],
      electronMain: { parentSha256: digest(originalMain), sha256: digest(patchedMain), inverseProof: true,
        spans: mainEdits.map(({ name, start, end, before, after }) => ({ name, start, end, beforeSha256: digest(before), afterSha256: digest(after) })) } } } : {}),
    appInventory: afterApp, frontendInventory: copiedFrontend,
    measurementLimits: ["New client identity; do not call this lost D2", "Selection and delivery markers must be observed in the actual process", "Receipt, React commit, capture pixels and display presentation are distinct"] };
  await writeFile(path.join(destination, "selection.json"), JSON.stringify(record, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ status: record.status, destination, appDirectory: app, rendererUrl: record.rendererUrl,
    coordinatorSha256: record.coordinator.sha256, frontendInventorySha256: copiedFrontend.sha256 }));
}

if (process.argv.length !== 3 || !["prepare", "prepare-identity", "prepare-transport"].includes(process.argv[2]))
  throw new Error("Usage: node scripts/praxa-runtime-measurement/prepare-client.mjs prepare|prepare-identity|prepare-transport");
if (transportMode) await prepareTransport(); else await prepare();
