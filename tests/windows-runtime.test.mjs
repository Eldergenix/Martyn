import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { crc32 } from "node:zlib";
import { createPackage } from "@electron/asar";
import sevenZip from "7zip-bin";
import { Data, Format, NtExecutable, NtExecutableResource, Resource } from "resedit";
import { appIconIco, upstreamVersion } from "../scripts/lib/config.mjs";
import { capture } from "../scripts/lib/process.mjs";
import { validateRuntimeApp } from "../scripts/lib/runtime.mjs";
import { updateWindowsExecutableResources } from "../scripts/lib/windows-package.mjs";
import { extractEmbeddedWindowsRuntime, extractWindowsRuntimeInstaller, findEmbeddedSevenZipArchives, windowsExecutableArchitecture } from "../scripts/lib/windows-runtime.mjs";

function embeddedSevenZipFixture() {
  const nextHeader = Buffer.from([0x01, 0x00]);
  const header = Buffer.alloc(32);
  Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04]).copy(header);
  header.writeBigUInt64LE(BigInt(nextHeader.length), 20);
  header.writeUInt32LE(crc32(nextHeader), 28);
  header.writeUInt32LE(crc32(header.subarray(12)), 8);
  return Buffer.concat([header, nextHeader]);
}

test("Windows installer stream discovery requires both CRC headers and complete stream bounds", () => {
  const valid = embeddedSevenZipFixture();
  const prefix = Buffer.concat([Buffer.from("NSIS fixture:"), Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]), Buffer.alloc(40)]);
  const installer = Buffer.concat([prefix, valid, Buffer.from("certificate trailer")]);
  assert.deepEqual(findEmbeddedSevenZipArchives(installer), [{ offset: prefix.length, size: valid.length, end: prefix.length + valid.length }]);
  const badStartHeader = Buffer.from(valid);
  badStartHeader[12] ^= 1;
  assert.deepEqual(findEmbeddedSevenZipArchives(badStartHeader), []);
  const badNextHeader = Buffer.from(valid);
  badNextHeader[32] ^= 1;
  assert.deepEqual(findEmbeddedSevenZipArchives(badNextHeader), []);
  const truncated = valid.subarray(0, valid.length - 1);
  assert.deepEqual(findEmbeddedSevenZipArchives(truncated), []);
});

test("Windows extraction rejects an unpinned installer before changing the destination", async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), "grok-windows-pin-"));
  try {
    const installer = path.join(temporary, "Setup.exe");
    const destination = path.join(temporary, "retained-runtime");
    await writeFile(installer, "untrusted installer");
    await writeFile(destination, "existing runtime");
    await assert.rejects(extractWindowsRuntimeInstaller(installer, destination), /Windows installer checksum mismatch/);
    assert.equal(await readFile(destination, "utf8"), "existing runtime");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

function signedElectronFixture(icons) {
  const executable = NtExecutable.createEmpty(false, false);
  // Four section headers need more space than createEmpty's 512-byte default.
  executable.newHeader.optionalHeader.fileAlignment = 1024;
  executable.newHeader.optionalHeader.sizeOfHeaders = 1024;
  const resources = NtExecutableResource.from(executable);
  const info = Resource.VersionInfo.create({
    lang: 1033,
    fixedInfo: {},
    strings: [{ lang: 1033, codepage: 1200, values: { ProductName: "Official", FileDescription: "Official", CompanyName: "Fixture Company" } }],
  });
  info.outputToResourceEntries(resources.entries);
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, 1, 1033, icons.slice(0, 1));
  resources.entries.push({ type: "INTEGRITY", id: "ELECTRONASAR", lang: 1033, codepage: 1200, bin: new TextEncoder().encode("upstream hash").buffer });
  resources.entries.push({ type: "FIXTURE", id: "KEEP", lang: 1033, codepage: 1200, bin: new TextEncoder().encode("preserved resource").buffer });
  const fuseWire = Buffer.concat([Buffer.from("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX"), Buffer.from([1, 8]), Buffer.from("01101101")]);
  // Put native code and fuse-bearing data before resources, as Electron does.
  for (const [entry, name, data, characteristics] of [
    [Format.ImageDirectoryEntry.Export, ".text", Buffer.from("preserved compiled code"), 0x60000020],
    [Format.ImageDirectoryEntry.Import, ".rdata", fuseWire, 0x40000040],
  ]) executable.setSectionByEntry(entry, {
    info: { name, virtualSize: data.length, virtualAddress: 0, sizeOfRawData: data.length,
      pointerToRawData: 0, pointerToRelocations: 0, pointerToLineNumbers: 0,
      numberOfRelocations: 0, numberOfLineNumbers: 0, characteristics },
    data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  });
  resources.outputResource(executable);
  // A relocation section after .rsrc exercises pe-library's resource growth
  // path: the helper must preserve its address and bytes as well as the fuses.
  const relocations = new Uint32Array([0x1000, 12, 0]);
  executable.setSectionByEntry(Format.ImageDirectoryEntry.BaseRelocation, {
    info: { name: ".reloc", virtualSize: relocations.byteLength, virtualAddress: 0, sizeOfRawData: relocations.byteLength,
      pointerToRawData: 0, pointerToRelocations: 0, pointerToLineNumbers: 0,
      numberOfRelocations: 0, numberOfLineNumbers: 0, characteristics: 0x42000040 },
    data: relocations.buffer,
  });
  const unsigned = Buffer.from(executable.generate());
  // A synthetic certificate table is enough to exercise resedit's signed-PE
  // parsing branch. No test executable is launched or cryptographically signed.
  const certificateOffset = Math.ceil(unsigned.length / 8) * 8;
  const signed = Buffer.alloc(certificateOffset + 16);
  unsigned.copy(signed);
  signed.writeUInt32LE(16, certificateOffset);
  signed.writeUInt16LE(0x0200, certificateOffset + 4);
  signed.writeUInt16LE(0x0002, certificateOffset + 6);
  const optionalHeaderOffset = signed.readUInt32LE(0x3c) + 24;
  assert.equal(signed.readUInt16LE(optionalHeaderOffset), 0x20b);
  const certificateDirectory = optionalHeaderOffset + 112 + 4 * 8;
  signed.writeUInt32LE(certificateOffset, certificateDirectory);
  signed.writeUInt32LE(16, certificateDirectory + 4);
  return { signed, fuseWire };
}

test("Windows executable resources replace stale ASAR integrity, isolate the product name, and preserve security fuses", async () => {
  const iconBytes = await readFile(appIconIco);
  const icons = Data.IconFile.from(iconBytes).icons.map((icon) => icon.data);
  const { signed, fuseWire } = signedElectronFixture(icons);
  const original = Buffer.from(signed);
  assert.throws(() => NtExecutable.from(signed), /signed executable/);
  const headerHash = "a".repeat(64);
  const updated = updateWindowsExecutableResources(signed, { asarHeaderHash: headerHash, productName: "Praxa", iconBytes });
  assert.deepEqual(signed, original, "source executable remains unchanged");
  assert.equal(windowsExecutableArchitecture(updated), "x64");
  assert.ok(updated.includes(fuseWire), "all fuse states survive resource replacement");
  const executable = NtExecutable.from(updated);
  const beforeExecutable = NtExecutable.from(original, { ignoreCert: true });
  for (const name of [".text", ".rdata", ".reloc"]) {
    const before = beforeExecutable.getAllSections().find(section => section.info.name === name);
    const after = executable.getAllSections().find(section => section.info.name === name);
    assert.deepEqual(after.info, before.info, `${name} retains its compiled addresses and header`);
    assert.deepEqual(Buffer.from(after.data), Buffer.from(before.data), `${name} retains its compiled bytes`);
  }
  const resources = NtExecutableResource.from(executable);
  const integrity = resources.entries.filter(entry => entry.type === "INTEGRITY" && entry.id === "ELECTRONASAR");
  assert.equal(integrity.length, 1);
  assert.deepEqual(JSON.parse(Buffer.from(integrity[0].bin).toString("utf8")), [{ file: "resources\\app.asar", alg: "sha256", value: headerHash }]);
  const info = Resource.VersionInfo.fromEntries(resources.entries)[0];
  const strings = info.getStringValues({ lang: 1033, codepage: 1200 });
  assert.equal(strings.ProductName, "Praxa");
  assert.equal(strings.FileDescription, "Praxa");
  assert.equal(strings.CompanyName, "Fixture Company");
  const iconGroups = Resource.IconGroupEntry.fromEntries(resources.entries);
  assert.equal(iconGroups.length, 1);
  const embeddedIcons = iconGroups[0].getIconItemsFromEntries(resources.entries);
  assert.equal(embeddedIcons.length, icons.length);
  assert.deepEqual(embeddedIcons.map((icon) => Buffer.from(icon.bin)), icons.map((icon) => Buffer.from(icon.bin)));
  assert.equal(resources.getResourceEntriesAsString("FIXTURE", "KEEP")[0][1], "preserved resource");
  assert.throws(() => updateWindowsExecutableResources(signed, { asarHeaderHash: "invalid" }), /ASAR header SHA-256/);
});

test("real embedded 7z payload extraction selects x64, replaces the destination, and records only actual input provenance", async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), "grok-windows-extract-"));
  try {
    const iconBytes = await readFile(appIconIco);
    const icons = Data.IconFile.from(iconBytes).icons.map(icon => icon.data);
    const { signed } = signedElectronFixture(icons);
    const packageSource = path.join(temporary, "asar-source");
    await mkdir(packageSource);
    await writeFile(path.join(packageSource, "package.json"), `${JSON.stringify({ name: "fixture", version: upstreamVersion })}\n`);
    const archiveInput = path.join(temporary, "archive-input");
    const runtime = path.join(archiveInput, "runtime");
    const resources = path.join(runtime, "resources");
    await mkdir(path.join(resources, "app.asar.unpacked"), { recursive: true });
    await writeFile(path.join(resources, "app.asar.unpacked", "native-fixture.txt"), "unpacked fixture");
    await createPackage(packageSource, path.join(resources, "app.asar"));
    await writeFile(path.join(runtime, "Grok Bot.exe"), signed);
    const wrongRuntime = path.join(temporary, "arm64-runtime");
    await cp(runtime, wrongRuntime, { recursive: true });
    const arm64 = Buffer.from(signed);
    arm64.writeUInt16LE(0xaa64, arm64.readUInt32LE(0x3c) + 4);
    await writeFile(path.join(wrongRuntime, "Grok Bot.exe"), arm64);
    if (process.platform !== "win32" && path.isAbsolute(sevenZip.path7za)) await chmod(sevenZip.path7za, 0o755);
    const wrongArchive = path.join(temporary, "app-arm64.7z");
    const validArchive = path.join(temporary, "app-64.7z");
    await capture(sevenZip.path7za, ["a", "-t7z", "-mx=1", wrongArchive, "Grok Bot.exe", "resources"], { cwd: wrongRuntime });
    await capture(sevenZip.path7za, ["a", "-t7z", "-mx=1", validArchive, "runtime"], { cwd: archiveInput });
    const installerBytes = Buffer.concat([Buffer.from("NSIS fixture preamble"), await readFile(wrongArchive), Buffer.from("embedded package separator"), await readFile(validArchive), Buffer.from("certificate trailer")]);
    const streams = findEmbeddedSevenZipArchives(installerBytes);
    assert.equal(streams.length, 2);
    const destination = path.join(temporary, "selected-runtime");
    await mkdir(destination);
    await writeFile(path.join(destination, "previous-cache.txt"), "old cache");
    // Exercise executable-bit recovery independently of fixture creation.
    if (process.platform !== "win32" && path.isAbsolute(sevenZip.path7za)) await chmod(sevenZip.path7za, 0o644);
    assert.equal(await extractEmbeddedWindowsRuntime(installerBytes, destination), destination);
    assert.deepEqual(await readFile(path.join(destination, "Grok Bot.exe")), signed);
    assert.equal(await readFile(path.join(destination, "resources", "app.asar.unpacked", "native-fixture.txt"), "utf8"), "unpacked fixture");
    assert.equal((await readdir(destination)).includes("previous-cache.txt"), false);
    const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
    const origin = JSON.parse(await readFile(path.join(destination, "runtime-origin.json"), "utf8"));
    assert.equal(origin.installerSha256, sha256(installerBytes));
    assert.equal(origin.asarSha256, sha256(await readFile(path.join(resources, "app.asar"))));
    assert.equal(origin.executableSha256, sha256(signed));
    assert.equal(origin.platform, "win32");
    assert.equal(origin.arch, "x64");
    await assert.rejects(validateRuntimeApp(destination, { platform: "win32" }), /Unrecognized Windows runtime origin/);
    assert.equal((await readdir(temporary)).some(name => name.startsWith(".grok-bot-windows-extract-")), false);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
