import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { getRawHeader } from "@electron/asar";
import { buildReconstructedAsar } from "./clean-build.mjs";
import {
  appIconIco,
  assertSupportedRuntimePlatform,
  outputApp,
  outputDir,
  reconstructedName,
  runtimeExecutablePath,
  runtimeResourcesPath,
} from "./lib/config.mjs";
import { updateWindowsExecutableResources } from "./lib/windows-package.mjs";

if (process.platform !== "win32") throw new Error("The reconstructed Windows application can only be packaged on Windows.");
assertSupportedRuntimePlatform();

// Build with the same reconstructed renderer, updater guard and ABI-matched
// native payload as the macOS package, using the selected Windows runtime.
const { builtAsar, builtAsarUnpacked, runtimeApp } = await buildReconstructedAsar();
const isWithin = (parent, child) => {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return !relative || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
};
if (path.resolve(outputApp) === path.resolve(outputDir) || isWithin(outputApp, runtimeApp) || isWithin(runtimeApp, outputApp)) {
  throw new Error("Windows output must be a distinct folder separate from the upstream runtime");
}
await mkdir(outputDir, { recursive: true });
await rm(outputApp, { recursive: true, force: true });
await cp(runtimeApp, outputApp, { recursive: true, dereference: false, preserveTimestamps: true });

const resources = runtimeResourcesPath(outputApp, "win32");
const packagedAsar = path.join(resources, "app.asar");
const packagedUnpacked = `${packagedAsar}.unpacked`;
await rm(packagedAsar, { force: true });
await rm(packagedUnpacked, { recursive: true, force: true });
await cp(builtAsar, packagedAsar);
await cp(builtAsarUnpacked, packagedUnpacked, { recursive: true, dereference: false, preserveTimestamps: true });
// The extracted origin identifies the upstream payload; it must not describe
// this changed application as an unchanged official runtime.
await rm(path.join(outputApp, "runtime-origin.json"), { force: true });
await rm(path.join(resources, "app-update.yml"), { force: true });

const executablePath = runtimeExecutablePath(outputApp, "win32");
const { headerString } = getRawHeader(packagedAsar);
const asarHeaderHash = createHash("sha256").update(headerString).digest("hex");
const updatedExecutable = updateWindowsExecutableResources(await readFile(executablePath), {
  asarHeaderHash,
  productName: reconstructedName,
  iconBytes: await readFile(appIconIco),
});
await writeFile(executablePath, updatedExecutable);
console.log(`Windows portable application ready: ${outputApp}`);
console.log(`Launch ${executablePath}. The reconstructed executable is unsigned.`);
