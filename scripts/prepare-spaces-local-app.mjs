import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { cp, lstat, mkdir, readFile, readdir, readlink, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "acorn";
import { build, transform } from "esbuild";
import { reconstructedUpdaterGuard } from "./lib/build-asar.mjs";
import { electronMainNodeTarget, electronMainProductionBindingInventorySpecs, electronMainProductionEntrySource } from "./electron-main-production-activation.mjs";
import { readPreparedClient } from "./praxa-runtime-measurement/client-selection.mjs";

// Prepare the requested local Spaces update without changing the selected
// transport client, its profile, or its native dependencies. The old selection
// remains launchable. Activation is a separate, explicit launcher invocation.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const preparedRoot = path.join(root, ".cache/praxa-runtime-repair-20261010");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

function argument(name, fallback) {
  const at = process.argv.indexOf(name);
  if (at < 0) return fallback;
  const value = process.argv[at + 1];
  assert(value && !value.startsWith("--"), `Missing ${name} value`);
  return value;
}

function declaration(text, name, sourceType = "script") {
  const matches = parse(text, { ecmaVersion: "latest", sourceType }).body
    .map(node => node.type === "ExportNamedDeclaration" ? node.declaration : node)
    .filter(node => node?.type === "VariableDeclaration")
    .flatMap(node => node.declarations.map(item => ({ node, item })))
    .filter(({ item }) => item.id.type === "Identifier" && item.id.name === name);
  assert.equal(matches.length, 1, `Expected exactly one ${name} declaration`);
  assert.equal(matches[0].node.declarations.length, 1, `${name} shares its declaration`);
  return matches[0];
}

function literal(node) {
  if (node.type === "Literal") return node.value;
  if (node.type === "ArrayExpression") return node.elements.map(item => { assert(item); return literal(item); });
  if (node.type === "ObjectExpression") return Object.fromEntries(node.properties.map(property => {
    assert(property.type === "Property" && !property.computed && property.kind === "init" && !property.method);
    return [property.key.type === "Identifier" ? property.key.name : property.key.value, literal(property.value)];
  }));
  if (node.type === "NewExpression" && node.callee.type === "Identifier" && node.callee.name === "Set" && node.arguments.length === 1)
    return literal(node.arguments[0]);
  throw new Error(`Expected a literal method table, received ${node.type}`);
}

async function coordinatorWithSpacesMethods(original) {
  const edits = [], additions = {};
  for (const [sourcePath, name] of [
    ["source/shared/local-bridge-rpc.ts", "LOCAL_BRIDGE_METHODS"],
    ["source/shared/rpc/coordinator.ts", "COORDINATOR_METHOD_TABLE"],
  ]) {
    const source = await readFile(path.join(root, sourcePath), "utf8");
    const compiled = (await transform(source, { loader: "ts", format: "esm", target: electronMainNodeTarget, legalComments: "none" })).code;
    const previous = declaration(original, name), current = declaration(compiled, name, "module");
    const beforeValue = literal(previous.item.init), afterValue = literal(current.item.init);
    if (Array.isArray(beforeValue)) {
      assert(Array.isArray(afterValue) && afterValue.every(value => typeof value === "string"));
      assert.equal(new Set(afterValue).size, afterValue.length, "Duplicate local bridge method");
      assert(beforeValue.every(value => afterValue.includes(value)), "Existing local bridge methods cannot be removed");
      additions[name] = afterValue.filter(value => !beforeValue.includes(value));
    } else {
      for (const [key, value] of Object.entries(beforeValue)) assert.deepEqual(afterValue[key], value, `Existing coordinator method changed: ${key}`);
      additions[name] = Object.keys(afterValue).filter(key => !Object.hasOwn(beforeValue, key));
    }
    edits.push({ name, sourcePath, sourceSha256: digest(source), start: previous.item.init.start, end: previous.item.init.end,
      before: original.slice(previous.item.init.start, previous.item.init.end), after: compiled.slice(current.item.init.start, current.item.init.end) });
  }
  assert(additions.COORDINATOR_METHOD_TABLE.every(method => additions.LOCAL_BRIDGE_METHODS.includes(method)),
    "This local update only adds coordinator methods dispatched through the account-bound main bridge");
  assert(additions.LOCAL_BRIDGE_METHODS.every(method => additions.COORDINATOR_METHOD_TABLE.includes(method)),
    "Every new local bridge method must have an explicit coordinator contract");
  let patched = original;
  for (const edit of [...edits].sort((left, right) => right.start - left.start))
    patched = patched.slice(0, edit.start) + edit.after + patched.slice(edit.end);
  parse(patched, { ecmaVersion: "latest", sourceType: "script" });
  // Reversing the two initializer replacements must recover every prior byte.
  let inverse = patched;
  for (const edit of edits) {
    const updated = declaration(inverse, edit.name).item.init;
    inverse = inverse.slice(0, updated.start) + edit.before + inverse.slice(updated.end);
  }
  assert.equal(inverse, original, "Coordinator changes exceeded the method allowlists");
  return { patched, additions, edits };
}

async function inventory(directory) {
  const rows = [];
  let totalBytes = 0;
  async function visit(relative = "") {
    const absolute = path.join(directory, relative), info = await lstat(absolute);
    if (info.isDirectory()) {
      for (const entry of (await readdir(absolute)).sort()) await visit(path.join(relative, entry));
      return;
    }
    assert(rows.length < 30_000, "Local app snapshot has too many files");
    if (info.isSymbolicLink()) {
      const target = await readlink(absolute), resolved = await realpath(absolute);
      assert(resolved.startsWith(directory + path.sep), `External snapshot link: ${relative}`);
      rows.push({ path: relative, symlink: target });
      return;
    }
    assert(info.isFile(), `Unsupported snapshot artifact: ${relative}`);
    totalBytes += info.size;
    assert(totalBytes <= 3 * 1024 ** 3, "Local app snapshot exceeds bounded size");
    rows.push({ path: relative, bytes: info.size, mode: info.mode & 0o777, sha256: digest(await readFile(absolute)) });
  }
  await visit();
  return { rows, totalBytes, sha256: digest(JSON.stringify(rows)) };
}

async function prepare() {
  const parentPath = path.resolve(argument("--parent", path.join(preparedRoot, "client-recovered-transport/selection.json")));
  const name = argument("--name", `client-spaces-${new Date().toISOString().replaceAll(/[-:.]/g, "")}`);
  assert(/^[a-z][a-z0-9-]{1,100}$/i.test(name), "Use a short, plain --name for this new local app");
  const destination = path.join(preparedRoot, name), app = path.join(destination, "app"), frontend = path.join(destination, "frontend");
  const parent = await readPreparedClient(parentPath, root);
  const sourcePins = parent.selection.transportDiagnostic?.sourcePins;
  assert(sourcePins && typeof sourcePins === "object", "The parent must include its reviewed transport sources");
  const clientSourcePath = path.join(root, "source/shared/node/praxa-agent-client.ts");
  const transportSourceEntry = Object.entries(sourcePins).find(([filename]) => filename.endsWith("/packages/sdk/src/transport.ts"));
  assert(transportSourceEntry, "The parent does not identify its SDK transport source");
  const transportSourcePath = path.resolve(root, transportSourceEntry[0]);
  const transportSource = await readFile(transportSourcePath, "utf8");
  assert.equal(digest(transportSource), transportSourceEntry[1], "The selected SDK transport source changed");
  assert.equal(digest(await readFile(clientSourcePath)), sourcePins["source/shared/node/praxa-agent-client.ts"], "The selected account-bound client source changed");
  const sdkRoot = await realpath(path.join(root, "node_modules/@praxa/sdk"));
  assert.equal(path.join(sdkRoot, "src/transport.ts"), transportSourcePath, "The source SDK differs from the selected SDK package");
  const sdkTransport = path.join(sdkRoot, "dist/transport.js");
  const priorCoordinator = await readFile(path.join(parent.appDirectory, "dist/node-agent-coordinator/main.cjs"), "utf8");
  const coordinator = await coordinatorWithSpacesMethods(priorCoordinator);
  const rendererSource = path.join(root, ".build/frontend-shell");
  const frontendBefore = await inventory(rendererSource);
  assert(frontendBefore.rows.some(row => row.path === "index.html"), "Build the workspace renderer before preparing its local app");
  await mkdir(destination, { mode: 0o700 }); // Never replace an existing prepared app.
  const copyOptions = { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE };
  await cp(parent.appDirectory, app, copyOptions);
  await cp(rendererSource, frontend, copyOptions);
  const frontendInventory = await inventory(frontend);
  assert.deepEqual(frontendInventory.rows, frontendBefore.rows, "The renderer changed while its local app was being prepared");
  const bindings = electronMainProductionBindingInventorySpecs.map(binding => ({ ...binding, resolvedModule: path.resolve(root, binding.module) }));
  let selectedTransportLoads = 0;
  await build({
    absWorkingDir: root, bundle: true, format: "cjs", platform: "node", target: electronMainNodeTarget,
    legalComments: "none", logLevel: "silent", sourcemap: false,
    banner: { js: `${reconstructedUpdaterGuard}const __import_meta_url = require("node:url").pathToFileURL(__filename).href;` },
    define: { "import.meta.url": "__import_meta_url" }, external: ["electron", "undici", "ws"],
    outfile: path.join(app, "dist/electron-main/main.cjs"),
    stdin: { contents: electronMainProductionEntrySource(bindings), loader: "ts", resolveDir: root, sourcefile: "scripts/build-entry/praxa-spaces-local-main.ts" },
    plugins: [{ name: "preserve-selected-sdk-transport", setup(builder) {
      builder.onLoad({ filter: /[/\\]transport\.js$/ }, args => {
        if (args.path !== sdkTransport) return undefined;
        selectedTransportLoads += 1;
        // Keep the original package's dist dependency graph and let esbuild bind
        // symbols normally; only this reviewed transport module uses source.
        return { contents: transportSource, loader: "ts", resolveDir: path.dirname(sdkTransport) };
      });
    } }],
  });
  assert.equal(selectedTransportLoads, 1, "The new main did not include the selected SDK transport exactly once");
  assert.equal(digest(await readFile(clientSourcePath)), sourcePins["source/shared/node/praxa-agent-client.ts"], "Account-bound source changed during the build");
  assert.equal(digest(await readFile(transportSourcePath)), transportSourceEntry[1], "Transport source changed during the build");
  for (const edit of coordinator.edits)
    assert.equal(digest(await readFile(path.join(root, edit.sourcePath))), edit.sourceSha256, `${edit.sourcePath} changed during the build`);
  await writeFile(path.join(app, "dist/node-agent-coordinator/main.cjs"), coordinator.patched, { mode: 0o600 });
  const appInventory = await inventory(app);
  const previousRows = new Map(parent.selection.appInventory.rows.map(row => [row.path, row]));
  const changed = appInventory.rows.filter(row => JSON.stringify(row) !== JSON.stringify(previousRows.get(row.path))).map(row => row.path);
  assert.deepEqual(changed, ["dist/electron-main/main.cjs", "dist/node-agent-coordinator/main.cjs"], "Local app preparation changed unrelated native artifacts");
  assert.equal(appInventory.rows.length, previousRows.size, "Local app preparation removed native artifacts");
  const mainRow = appInventory.rows.find(row => row.path === "dist/electron-main/main.cjs");
  const selection = {
    schema: "praxa-recovered-client-v1", purpose: "local-spaces-update", preparedAt: new Date().toISOString(),
    status: "prepared_only", installed: false, selected: false, invoked: false, measured: false,
    sourceRoot: root, appDirectory: app, rendererUrl: pathToFileURL(path.join(frontend, "index.html")).href,
    parentSelection: { path: parent.selectionPath, sha256: parent.selectionSha256, appInventorySha256: parent.selection.appInventory.sha256 },
    electronMain: { build: "source", sha256: mainRow.sha256, bytes: mainRow.bytes, target: electronMainNodeTarget,
      preservedAccountSourceSha256: sourcePins["source/shared/node/praxa-agent-client.ts"], preservedTransportSource: transportSourceEntry[0], preservedTransportSourceSha256: transportSourceEntry[1] },
    coordinator: { parentSha256: digest(priorCoordinator), sha256: digest(coordinator.patched), bytes: Buffer.byteLength(coordinator.patched),
      inverseProof: true, additions: coordinator.additions,
      spans: coordinator.edits.map(({ name, sourcePath, sourceSha256, before, after }) => ({ name, sourcePath, sourceSha256, beforeSha256: digest(before), afterSha256: digest(after) })) },
    appInventory, frontendInventory,
    limits: ["Prepared local app only; activation is separate", "Host, preloads, dependencies, and prior coordinator behavior retained from the parent"],
  };
  const selectionPath = path.join(destination, "selection.json");
  await writeFile(selectionPath, JSON.stringify(selection, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  console.log(JSON.stringify({ status: selection.status, selectionPath, appDirectory: app, rendererUrl: selection.rendererUrl,
    coordinatorMethods: coordinator.additions.COORDINATOR_METHOD_TABLE, mainSha256: mainRow.sha256 }));
}

const supported = new Set(["--parent", "--name"]);
for (let index = 2; index < process.argv.length; index += 2)
  assert(supported.has(process.argv[index]) && process.argv[index + 1], "Usage: node scripts/prepare-spaces-local-app.mjs [--parent selection.json] [--name unique-client-name]");
await prepare();
