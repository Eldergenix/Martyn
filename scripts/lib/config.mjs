import path from "node:path";
import { fileURLToPath } from "node:url";

const thisDir = path.dirname(fileURLToPath(import.meta.url));

export const repoRoot = path.resolve(thisDir, "../..");
export const sourceAppDir = path.join(repoRoot, "src", "app");
export const appIconPng = path.join(sourceAppDir, "assets", "praxa-app-icon.png");
export const appIconIcns = path.join(sourceAppDir, "assets", "praxa-app-icon.icns");
export const appIconIco = path.join(sourceAppDir, "assets", "praxa-app-icon.ico");
export const cacheDir = path.join(repoRoot, ".cache");
export const cachedRuntimeApp = process.platform === "win32"
  ? path.join(cacheDir, "runtime", "win32-x64", "Grok Bot")
  : path.join(cacheDir, "runtime", "Grok Bot.app");
export const cachedDmg = path.join(cacheDir, "downloads", "Grok_Bot_0.18.0.dmg");
export const archivedDmg = path.join(repoRoot, "research-archives", "original", "0.18.0", "macos-arm64", "Grok_Bot_0.18.0.dmg");
export const cachedWindowsInstaller = path.join(cacheDir, "downloads", "Grok_Bot_0.18.0_Setup.exe");
export const archivedWindowsInstaller = path.join(repoRoot, "research-archives", "original", "0.18.0", "windows-x64", "Grok_Bot_0.18.0_Setup.exe");

export function assertSupportedRuntimePlatform(platform = process.platform, arch = process.arch) {
  if ((platform === "darwin" && arch === "arm64") || (platform === "win32" && arch === "x64")) return;
  throw new Error(`The retained native runtimes support macOS arm64 and Windows x64; received ${platform}-${arch}.`);
}

export function runtimeResourcesPath(appPath, platform = process.platform) {
  if (platform === "darwin") return path.join(appPath, "Contents", "Resources");
  if (platform === "win32") return path.join(appPath, "resources");
  throw new Error(`Unsupported desktop platform: ${platform}`);
}

export function runtimeExecutablePath(appPath, platform = process.platform) {
  if (platform === "darwin") return path.join(appPath, "Contents", "MacOS", "Grok Bot");
  if (platform === "win32") return path.join(appPath, "Grok Bot.exe");
  throw new Error(`Unsupported desktop platform: ${platform}`);
}
export const buildDir = path.join(repoRoot, ".build");
export const stagedAppDir = path.join(buildDir, "app");
export const builtAsar = path.join(buildDir, "app.asar");
export const builtAsarUnpacked = `${builtAsar}.unpacked`;
export const fidelityBuildDir = path.join(buildDir, "fidelity");
export const fidelityStagedAppDir = path.join(fidelityBuildDir, "app");
export const fidelityBuiltAsar = path.join(fidelityBuildDir, "app.asar");
export const fidelityBuiltAsarUnpacked = `${fidelityBuiltAsar}.unpacked`;
export const fidelityCandidateManifest = path.join(fidelityBuildDir, "release-candidate.json");
export const fidelityE2ECandidateManifest = path.join(fidelityBuildDir, "e2e-candidate.json");
export const fidelityReleaseEvidenceDir = path.join(fidelityBuildDir, "release-evidence");
export const reconstructedName = "Nullwright";
export const outputDir = path.join(repoRoot, "dist");
const configuredOutputName = (process.env.PRAXA_OUTPUT_APP_NAME ?? process.env.GROK_BOT_OUTPUT_APP_NAME)?.trim();
const outputName = configuredOutputName ? path.basename(configuredOutputName)
  : process.platform === "win32" ? reconstructedName : `${reconstructedName}.app`;
if (!outputName || outputName === "." || outputName === "..") {
  throw new Error("Desktop output must name an app inside dist; PRAXA_OUTPUT_APP_NAME cannot select dist or its parent.");
}
export const outputApp = path.join(
  outputDir,
  outputName
);
export const fidelityOutputApp = path.join(outputDir, "Grok Bot 0.18 Fidelity.app");
export const fidelityOutputAppForAsarHash = asarHash => {
  if (!/^[0-9a-f]{64}$/.test(asarHash)) throw new TypeError("A full lowercase ASAR SHA-256 is required");
  return path.join(outputDir, `Grok Bot 0.18 Fidelity-${asarHash.slice(0, 12)}.app`);
};
export const fidelityInstalledAppForAsarHash = asarHash => path.join("/Applications", path.basename(fidelityOutputAppForAsarHash(asarHash)));
export const recoveredFrontendDir = path.join(repoRoot, "recovered", "frontend");
export const recoveredRendererDir = path.join(recoveredFrontendDir, "app");
export const frontendDir = path.join(repoRoot, "frontend");
export const devOutputApp = path.join(outputDir, process.platform === "win32" ? `${reconstructedName} Dev` : `${reconstructedName} Dev.app`);
export const devProfileDir = path.join(cacheDir, "dev-profile");

export const upstreamVersion = "0.18.0";
export const reconstructedBundleId = "com.anysphere.sand.reconstructed";
export const fidelityBundleId = "com.anysphere.sand.reconstructed.fidelity";
export const fidelityName = "Grok Bot 0.18 Fidelity";
export const dmgUrl = "https://downloads.cursor.com/grokbot/stable/darwin-arm64/0.18.0/Grok_Bot_0.18.0.dmg";
export const dmgSha256 = "a253ccd8aab01e083f9812a0264354c5034d8ba7f0610bbb557e82ae77d203eb";
export const upstreamMacAsarSha256 = "6665408168466f9cacc6087e917890c17f59d2e2e9c2404a5c4a59ad79c1de58";
export const windowsInstallerUrl = "https://downloads.cursor.com/grokbot/stable/win32-x64/0.18.0/Grok_Bot_0.18.0_Setup.exe";
export const windowsInstallerSha256 = "464079a15ef5fa8b61ccea8fffcc78f63cfcf6df65fb0ad5e725d8b95f7e437e";
// Windows' ASAR identity is derived from the checksum-pinned installer at
// bootstrap. An installed-app override must supply its own explicit pin.
export const upstreamAsarSha256 = process.platform === "win32"
  ? process.env.GROK_BOT_WINDOWS_ASAR_SHA256?.trim() || null
  : upstreamMacAsarSha256;
