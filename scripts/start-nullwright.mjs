import { buildDictation } from "./build-nullwright-dictation.mjs";
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { build as buildRenderer } from "vite";
import { copyAgentDesktop } from "./copy-agent-desktop.mjs";

// The local report workspace needs no Praxa services, installer archive or shared account.
const root = fileURLToPath(new URL("../", import.meta.url));
const research = process.argv.includes("--research");
// Release builds (--research) include every integration. They only skip .env.local
// developer keys, start from an empty folder and can target the other Mac architecture.
const define = {};
// A machine-specific install can explicitly bind an approved local runtime.
// Standard builds never search outside this checkout for executable helpers.
const localBuild = process.env.MARTYN_LOCAL_BUILD;
if (localBuild) {
  if (!isAbsolute(localBuild) || basename(localBuild) !== ".build") throw new Error("Expected an absolute local .build path.");
  define.__MARTYN_LOCAL_BUILD__ = JSON.stringify(localBuild);
}
const app = join(root, research ? ".build/martyn" : ".build/nullwright");
if (research) {
  // Never reuse files from the development tree, including local helpers and credentials.
  await rm(app, { recursive: true, force: true });
} else {
  try { process.loadEnvFile(join(root, ".env.local")); }
  catch (error) { if (error?.code !== "ENOENT") throw error; }
}
const dist = join(app, "dist");
await mkdir(dist, { recursive: true });
await cp(join(root, "src/app/assets/nullwright"), join(dist, "icons"), { recursive: true });
await mkdir(join(dist, "training"), { recursive: true });
for (const worker of ["glimmer.py", "speed.py", "worker.py", "gguf_worker.py", "gguf_llama.py", "glimmer_layers.py", "glimmer_pte.py", "glimmer_chat.py"])
  await cp(join(root, "training", worker), join(dist, "training", worker));
// The standalone benchmark and desktop use identical prompts, sandbox checks
// and generation settings. The shipped copy has no runtime compiler dependency.
const benchmark = join(dist, "training", "benchmark");
await mkdir(join(benchmark, "dataset"), { recursive: true });
for (const file of ["run.mjs", "sandbox.mjs", "cases.json", "dataset/heldout.json", "dataset/development.json"])
  await cp(join(root, "training", "benchmark", file), join(benchmark, file));
await build({
  stdin: { contents: 'export { runVMHook, vmStatus } from "./source/electron-main/nullwright/agentVM.ts"; export { Agent } from "undici";', resolveDir: root },
  bundle: true, platform: "node", format: "cjs", outfile: join(benchmark, "runtime.cjs"),
});
await buildDictation(dist, research ? process.env.MARTYN_MAC_ARCH : undefined);
await copyAgentDesktop(dist, research ? process.env.MARTYN_MAC_ARCH : undefined);
await writeFile(join(app, "package.json"), JSON.stringify({
  ...(research ? {
    name: "martyn",
    version: JSON.parse(await readFile(join(root, "package.json"), "utf8")).version.split("-")[0],
    description: "Local research, chat and reports",
    author: "Eldergenix", homepage: "https://martyn-ai.com/",
  } : { name: "nullwright" }), productName: "Martyn", main: "dist/electron-main/main.cjs",
}));
for (const [entry, contents] of [
  ["electron-main/main", 'import { startNullwright } from "./source/electron-main/nullwright/desktop.ts"; startNullwright(require("node:path").resolve(__dirname, ".."));'],
  ["electron-main/night", 'import { serveNight } from "./source/electron-main/nullwright/agentDaemon.ts"; serveNight(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });'],
  ["electron-preload/preload", 'import { exposeNullwright } from "./source/electron-preload/nullwright.ts"; exposeNullwright();'],
]) {
  await build({
    stdin: { contents, resolveDir: root, loader: "ts" }, bundle: true, platform: "node", format: "cjs",
    define, minifySyntax: research,
    // Resolve React's server runtime for the local chart components only in main.
    ...(entry.startsWith("electron-main/") && {
      conditions: ["react-server"], define: { ...define, "process.env.NODE_ENV": '"production"' },
    }),
    external: ["electron"], outfile: join(dist, entry + ".cjs"),
  });
}
await buildRenderer({
  configFile: join(root, "frontend/vite.config.ts"), mode: "nullwright", publicDir: false, define,
  ...(research && { envDir: false }),
  build: { outDir: join(dist, "renderer"), sourcemap: false, emptyOutDir: true },
});
// CI builds the app the same way without launching it.
if (research || process.argv.includes("--build-only")) console.log("Built desktop in " + app);
else {
  // Loaded here so a build-only run does not need Electron's downloaded binary.
  const { default: electron } = await import("electron");
  spawn(electron, [app, ...(process.argv.includes("--isolated-profile") ? ["--isolated-profile"] : [])], { stdio: "inherit" }).once("exit", code => { process.exitCode = code ?? 1; });
}
