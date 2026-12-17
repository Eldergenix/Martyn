import { buildDictation } from "./build-nullwright-dictation.mjs";
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { build as buildRenderer } from "vite";
import { copyAgentDesktop } from "./copy-agent-desktop.mjs";

// The local report workspace needs no Praxa services, installer archive or shared account.
const root = fileURLToPath(new URL("../", import.meta.url));
const research = process.argv.includes("--research");
const define = { "process.env.MARTYN_RESEARCH": String(research) };
// Some optional modules initialize tool definitions at import time. Exclude
// their side effects and reject any live reference left in the public bundle.
const optional = /[\\/](artex[^/\\]*|notholy|obliteratus|desktopControl|controlOverlay|sandboxes[\\/]index)\.[jt]s$/i;
const researchBoundary = {
  name: "martyn-research",
  setup(builder) {
    builder.onResolve({ filter: optional }, async args => {
      if (args.pluginData?.checked) return;
      const resolved = await builder.resolve(args.path, {
        kind: args.kind, resolveDir: args.resolveDir, pluginData: { checked: true },
      });
      return { ...resolved, sideEffects: false };
    });
  },
};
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
await buildDictation(dist, research ? process.env.MARTYN_MAC_ARCH : undefined);
if (!research) await copyAgentDesktop(dist);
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
  ["electron-preload/preload", 'import { exposeNullwright } from "./source/electron-preload/nullwright.ts"; exposeNullwright();'],
]) {
  const result = await build({
    stdin: { contents, resolveDir: root, loader: "ts" }, bundle: true, platform: "node", format: "cjs",
    plugins: research ? [researchBoundary] : [],
    define, minifySyntax: research, metafile: research,
    // Resolve React's server runtime for the local chart components only in main.
    ...(entry.startsWith("electron-main/") && {
      conditions: ["react-server"], define: { ...define, "process.env.NODE_ENV": '"production"' },
    }),
    external: ["electron"], outfile: join(dist, entry + ".cjs"),
  });
  if (research) {
    for (const output of Object.values(result.metafile.outputs)) {
      for (const [file, info] of Object.entries(output.inputs)) {
        if (info.bytesInOutput && optional.test(file))
          throw new Error("Unexpected integration in the Martyn bundle: " + file);
      }
    }
  }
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
  spawn(electron, [app], { stdio: "inherit" }).once("exit", code => { process.exitCode = code ?? 1; });
}
