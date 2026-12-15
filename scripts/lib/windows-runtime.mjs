import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { crc32 } from "node:zlib";
import { extractFile } from "@electron/asar";
import sevenZip from "7zip-bin";
import {
  runtimeExecutablePath,
  runtimeResourcesPath,
  upstreamVersion,
  windowsInstallerSha256,
} from "./config.mjs";
import { capture } from "./process.mjs";

const sevenZipSignature = Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

/** Read the COFF machine without executing a downloaded binary. */
export function windowsExecutableArchitecture(bytes) {
  const data = Buffer.from(bytes);
  if (data.length < 0x40 || data.readUInt16LE(0) !== 0x5a4d) throw new Error("Invalid Windows executable: missing DOS header");
  const peOffset = data.readUInt32LE(0x3c);
  if (peOffset > data.length - 24 || data.readUInt32LE(peOffset) !== 0x00004550) {
    throw new Error("Invalid Windows executable: missing PE header");
  }
  const machine = data.readUInt16LE(peOffset + 4);
  if (machine === 0x8664) return "x64";
  if (machine === 0x014c) return "ia32";
  if (machine === 0xaa64) return "arm64";
  throw new Error(`Unsupported Windows executable machine: 0x${machine.toString(16)}`);
}

/**
 * electron-builder embeds app-64.7z in NSIS with SetCompress off. Find only
 * complete 7z streams whose start and next headers pass their CRC32 checks;
 * matching the signature alone also finds unrelated bytes inside the EXE.
 */
export function findEmbeddedSevenZipArchives(bytes) {
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const archives = [];
  for (let offset = data.indexOf(sevenZipSignature); offset !== -1; offset = data.indexOf(sevenZipSignature, offset + 1)) {
    if (offset > data.length - 32 || data[offset + 6] !== 0) continue;
    if (crc32(data.subarray(offset + 12, offset + 32)) !== data.readUInt32LE(offset + 8)) continue;
    const nextOffset = data.readBigUInt64LE(offset + 12);
    const nextSize = data.readBigUInt64LE(offset + 20);
    const end = BigInt(offset + 32) + nextOffset + nextSize;
    if (nextSize === 0n || end > BigInt(data.length)) continue;
    const nextStart = Number(BigInt(offset + 32) + nextOffset);
    const nextEnd = Number(end);
    if (crc32(data.subarray(nextStart, nextEnd)) !== data.readUInt32LE(offset + 28)) continue;
    archives.push({ offset, size: nextEnd - offset, end: nextEnd });
  }
  return archives;
}

async function findRuntimeRoot(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  if (entries.some(entry => entry.isFile() && entry.name === "Grok Bot.exe")) return directory;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = await findRuntimeRoot(path.join(directory, entry.name));
    if (found) return found;
  }
  return null;
}

async function assertSafeArchiveEntries(archivePath) {
  const listing = await capture(sevenZip.path7za, ["l", "-slt", "-ba", "-sccUTF-8", archivePath]);
  let count = 0;
  for (const record of listing.split(/\r?\n\r?\n/).filter(Boolean)) {
    const fields = new Map();
    for (const line of record.split(/\r?\n/).filter(Boolean)) {
      const separator = line.indexOf(" = ");
      if (separator < 1) throw new Error("Unrecognized 7z entry listing");
      const key = line.slice(0, separator);
      if (fields.has(key)) throw new Error(`Duplicate ${key} in 7z entry listing`);
      fields.set(key, line.slice(separator + 3));
    }
    const entryPath = fields.get("Path");
    if (entryPath == null) throw new Error("7z archive entry is missing its path");
    const components = entryPath.split(/[\\/]/);
    if (!entryPath || /[\x00-\x1f:]/.test(entryPath) || path.posix.isAbsolute(entryPath) || path.win32.isAbsolute(entryPath)
      || components.some(component => component === ".." || (component !== "." && /[. ]$/.test(component)))) {
      throw new Error(`Unsafe Windows runtime archive path: ${JSON.stringify(entryPath)}`);
    }
    if (fields.has("Symbolic Link") || fields.has("Hard Link") || /(?:^|\s)l[rwx-]{9}(?:\s|$)/.test(fields.get("Attributes") ?? "")) {
      throw new Error(`Windows runtime archive contains a link: ${JSON.stringify(entryPath)}`);
    }
    if (fields.get("Encrypted") === "+") throw new Error("Windows runtime archive is encrypted");
    count += 1;
  }
  if (count === 0) throw new Error("Windows runtime archive is empty");
}

async function assertExtractedTreeHasNoLinks(directory) {
  for (const entry of await readdir(directory)) {
    const target = path.join(directory, entry);
    const info = await lstat(target);
    if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) throw new Error(`Unsupported Windows runtime archive entry: ${target}`);
    if (info.isDirectory()) await assertExtractedTreeHasNoLinks(target);
  }
}

async function inspectExtractedRuntime(directory, installerSha256) {
  await assertExtractedTreeHasNoLinks(directory);
  const root = await findRuntimeRoot(directory);
  if (!root) throw new Error("No Grok Bot.exe in embedded archive");
  const executable = runtimeExecutablePath(root, "win32");
  const resources = runtimeResourcesPath(root, "win32");
  const archive = path.join(resources, "app.asar");
  const executableBytes = await readFile(executable);
  const arch = windowsExecutableArchitecture(executableBytes);
  if (arch !== "x64") throw new Error(`Expected Windows x64, got ${arch}`);
  if (!(await stat(`${archive}.unpacked`)).isDirectory()) throw new Error("Embedded runtime is missing app.asar.unpacked");
  const pkg = JSON.parse(extractFile(archive, "package.json").toString("utf8"));
  if (pkg.version !== upstreamVersion) throw new Error(`Expected Grok Bot ${upstreamVersion}, got ${pkg.version}`);
  return {
    root,
    origin: {
      schemaVersion: 1,
      platform: "win32",
      arch,
      version: pkg.version,
      installerSha256,
      asarSha256: sha256(await readFile(archive)),
      executableSha256: sha256(executableBytes),
    },
  };
}

/** Extract the pinned NSIS payload with 7za; never launch the installer. */
export async function extractWindowsRuntimeInstaller(installerPath, destination) {
  const installer = await readFile(installerPath);
  const actualHash = sha256(installer);
  if (actualHash !== windowsInstallerSha256) {
    throw new Error(`Windows installer checksum mismatch: expected ${windowsInstallerSha256}, got ${actualHash}`);
  }
  return extractEmbeddedWindowsRuntime(installer, destination);
}

/**
 * Low-level extraction records the input's actual digest. It never grants an
 * arbitrary payload the pinned installer's provenance; bootstrap uses only the
 * strict extractWindowsRuntimeInstaller entry point above.
 */
export async function extractEmbeddedWindowsRuntime(installerBytes, destination) {
  if (typeof destination !== "string" || !destination.trim()) throw new TypeError("A Windows runtime destination is required");
  const installer = Buffer.isBuffer(installerBytes) ? installerBytes : Buffer.from(installerBytes);
  const streams = findEmbeddedSevenZipArchives(installer);
  if (streams.length === 0) throw new Error("Windows installer contains no complete embedded 7z payload");
  if (process.platform !== "win32" && path.isAbsolute(sevenZip.path7za)) await chmod(sevenZip.path7za, 0o755);
  const resolvedDestination = path.resolve(destination);
  await mkdir(path.dirname(resolvedDestination), { recursive: true });
  const temporary = await mkdtemp(path.join(path.dirname(resolvedDestination), ".grok-bot-windows-extract-"));
  let preserveTemporary = false;
  try {
    let selected;
    const failures = [];
    for (const [index, stream] of streams.entries()) {
      const archivePath = path.join(temporary, `candidate-${index}.7z`);
      const extractionRoot = path.join(temporary, `candidate-${index}`);
      await writeFile(archivePath, installer.subarray(stream.offset, stream.end), { mode: 0o600 });
      await mkdir(extractionRoot);
      try {
        await assertSafeArchiveEntries(archivePath);
        await capture(sevenZip.path7za, ["x", "-y", "-bd", "-sccUTF-8", `-o${extractionRoot}`, archivePath]);
        selected = await inspectExtractedRuntime(extractionRoot, sha256(installer));
        break;
      } catch (error) {
        failures.push(`7z stream at ${stream.offset}: ${error.message}`);
        await rm(extractionRoot, { recursive: true, force: true });
      }
    }
    if (!selected) throw new Error(`No Grok Bot ${upstreamVersion} Windows x64 runtime could be extracted:\n${failures.join("\n")}`);
    await writeFile(path.join(selected.root, "runtime-origin.json"), `${JSON.stringify(selected.origin, null, 2)}\n`);

    const previous = path.join(temporary, "previous-runtime");
    let hadPrevious = false;
    try {
      await rename(resolvedDestination, previous);
      hadPrevious = true;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    try {
      await rename(selected.root, resolvedDestination);
    } catch (error) {
      if (hadPrevious) {
        try {
          await rename(previous, resolvedDestination);
        } catch (restoreError) {
          preserveTemporary = true;
          throw new Error(`Windows extraction failed and the previous runtime could not be restored. It is preserved at ${previous}: ${restoreError.message}`, { cause: error });
        }
      }
      throw error;
    }
    return resolvedDestination;
  } finally {
    if (!preserveTemporary) await rm(temporary, { recursive: true, force: true });
  }
}
