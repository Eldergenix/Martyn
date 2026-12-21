// Fails when a built Martyn app is missing an integration that every build must ship.
// Earlier releases stripped these behind a build flag; see AGENTS.md before changing this list.
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Each feature lists strings that only its code produces, per bundle. */
export const releaseFeatures = [
  { name: "NotHoly provider and research tools", main: ['"notholy"', "recon_ports", "skill_run"], renderer: ["notholy"] },
  { name: "Hinoki provider", main: ['"hinoki"'], renderer: ["hinoki"] },
  { name: "Lysios provider", main: ['"lysios"'], renderer: ["lysios"] },
  { name: "Abliteration provider", main: ['"abliteration"'], renderer: ["abliteration"] },
  { name: "OBLITERATUS model modification", main: ["obliteratus"], renderer: ["Run OBLITERATUS on "] },
  { name: "ARTEX pentests", main: ["artex_start_test", "artex_retest"], renderer: ["nav.artex"] },
  { name: "Agent sandboxes", main: ["sandbox_create", "sandbox_exec"], renderer: ["settings.sandboxes"] },
  { name: "Saved permissions", main: [], renderer: ["settings.permissions", "permissions.title"] },
  { name: "Desktop control", main: ["desktop_click", "desktop:control"], renderer: [], binary: "agent-desktop" },
  { name: "Agent activity bar", main: [], renderer: ["agentActivityRow"] },
];

async function rendererCode(dist) {
  const assets = join(dist, "renderer", "assets");
  const files = (await readdir(assets)).filter(name => name.endsWith(".js"));
  if (!files.length) throw new Error("No renderer scripts in " + assets);
  return (await Promise.all(files.map(name => readFile(join(assets, name), "utf8")))).join("\n");
}

/** Returns one message per missing piece; an empty list means every feature shipped. */
export async function missingReleaseFeatures(appDir) {
  const dist = join(appDir, "dist");
  const main = await readFile(join(dist, "electron-main", "main.cjs"), "utf8");
  const renderer = await rendererCode(dist);
  const binaries = await readdir(join(dist, "electron-main", "agent-desktop")).catch(() => []);
  const missing = [];
  for (const feature of releaseFeatures) {
    for (const marker of feature.main) if (!main.includes(marker)) missing.push(`${feature.name}: main process lacks ${marker}`);
    for (const marker of feature.renderer) if (!renderer.includes(marker)) missing.push(`${feature.name}: renderer lacks ${marker}`);
    if (feature.binary && !binaries.some(name => name.startsWith(feature.binary)))
      missing.push(`${feature.name}: no ${feature.binary} binary in dist/electron-main/agent-desktop`);
  }
  return missing;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const appDir = resolve(process.argv[2] ?? ".build/martyn");
  const missing = await missingReleaseFeatures(appDir);
  if (missing.length) {
    console.error("The Martyn build in " + appDir + " is missing required features:\n- " + missing.join("\n- "));
    process.exitCode = 1;
  } else console.log("All " + releaseFeatures.length + " required features are in " + appDir + ".");
}
