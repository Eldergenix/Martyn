import { buildDictation } from "./build-nullwright-dictation.mjs";
import { spawn } from "node:child_process";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { build as buildRenderer } from "vite";
import { copyAgentDesktop } from "./copy-agent-desktop.mjs";

// The local report workspace needs no Praxa services, installer archive or shared account.
const root = fileURLToPath(new URL("../", import.meta.url));
// Local test keys (for example HINOKI_API_KEY) live in the ignored .env.local.
try { process.loadEnvFile(join(root, ".env.local")); }
catch (error) { if (error?.code !== "ENOENT") throw error; }
const app = join(root, ".build/nullwright");
const dist = join(app, "dist");
await mkdir(dist, { recursive: true });
await cp(join(root, "src/app/assets/nullwright"), join(dist, "icons"), { recursive: true });
await buildDictation(dist);
await copyAgentDesktop(dist);
await writeFile(join(app, "package.json"), JSON.stringify({
  name: "nullwright", productName: "Nullwright", main: "dist/electron-main/main.cjs",
}));
for (const [entry, contents] of [
  ["electron-main/main", 'import { startNullwright } from "./source/electron-main/nullwright/desktop.ts"; startNullwright(require("node:path").resolve(__dirname, ".."));'],
  ["electron-preload/preload", 'import { exposeNullwright } from "./source/electron-preload/nullwright.ts"; exposeNullwright();'],
]) {
  await build({
    stdin: { contents, resolveDir: root, loader: "ts" }, bundle: true, platform: "node", format: "cjs",
    // Resolve React's server runtime for the local chart components only in main.
    ...(entry.startsWith("electron-main/") && {
      conditions: ["react-server"], define: { "process.env.NODE_ENV": '"production"' },
    }),
    external: ["electron"], outfile: join(dist, entry + ".cjs"),
  });
}
await buildRenderer({
  configFile: join(root, "frontend/vite.config.ts"), mode: "nullwright", publicDir: false,
  build: { outDir: join(dist, "renderer"), sourcemap: false, emptyOutDir: true },
});
// CI builds the app the same way without launching it.
if (process.argv.includes("--build-only")) console.log("Built Nullwright in " + app);
else {
  // Loaded here so a build-only run does not need Electron's downloaded binary.
  const { default: electron } = await import("electron");
  spawn(electron, [app], { stdio: "inherit" }).once("exit", code => { process.exitCode = code ?? 1; });
}
