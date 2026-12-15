import { Data, Format, NtExecutable, NtExecutableResource, Resource } from "resedit";
import { reconstructedName } from "./config.mjs";
import { windowsExecutableArchitecture } from "./windows-runtime.mjs";

const fuseSentinel = Buffer.from("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX");

function fuseWires(bytes) {
  const wires = [];
  for (let offset = bytes.indexOf(fuseSentinel); offset !== -1; offset = bytes.indexOf(fuseSentinel, offset + 1)) {
    const start = offset + fuseSentinel.length;
    if (start + 2 > bytes.length || start + 2 + bytes[start + 1] > bytes.length) {
      throw new Error("Truncated Electron fuse wire in Windows executable");
    }
    wires.push(bytes.subarray(start, start + 2 + bytes[start + 1]).toString("hex"));
  }
  return wires;
}

/** Update only package metadata and ASAR integrity; retain every Electron fuse. */
export function updateWindowsExecutableResources(exeBytes, {
  asarHeaderHash,
  productName = reconstructedName,
  iconBytes,
} = {}) {
  if (!/^[0-9a-f]{64}$/.test(asarHeaderHash)) throw new TypeError("A full lowercase ASAR header SHA-256 is required");
  if (typeof productName !== "string" || !productName.trim()) throw new TypeError("A Windows product name is required");
  const original = Buffer.from(exeBytes);
  if (windowsExecutableArchitecture(original) !== "x64") throw new Error("Windows packaging requires the pinned x64 executable");
  const originalFuses = fuseWires(original);
  if (originalFuses.length !== 1) throw new Error(`Expected one Electron fuse wire, found ${originalFuses.length}`);
  // The reconstruction changes signed resources, so the upstream signature no
  // longer applies. resedit removes its certificate table when generating the
  // new unsigned executable. This does not toggle Electron's security fuses.
  let executable = NtExecutable.from(original, { ignoreCert: true });
  const originalResourceSection = executable.getSectionByEntry(Format.ImageDirectoryEntry.Resource);
  const originalSections = executable.getAllSections().filter(section => section !== originalResourceSection).map(section => ({ ...section.info }));
  const resources = NtExecutableResource.from(executable);
  if (iconBytes != null) {
    const icons = Data.IconFile.from(iconBytes).icons.map((icon) => icon.data);
    if (icons.length === 0) throw new Error("Windows app icon must contain at least one image");
    const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
    if (groups.length === 0) throw new Error("Windows runtime is missing an application icon group");
    for (const group of groups) {
      Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, icons);
    }
  }
  const versionInfos = Resource.VersionInfo.fromEntries(resources.entries);
  if (versionInfos.length === 0) throw new Error("Windows runtime is missing executable version information");
  let integrityLanguage;
  for (const info of versionInfos) {
    const languages = info.getAllLanguagesForStringValues();
    if (languages.length === 0) languages.push({ lang: 1033, codepage: 1200 });
    integrityLanguage ??= languages[0];
    for (const language of languages) {
      info.setStringValues(language, { ProductName: productName, FileDescription: productName });
    }
    info.outputToResourceEntries(resources.entries);
  }
  // Windows resource identifiers are uppercase in Electron Packager. Replace
  // all old language variants so no stale upstream header hash can be selected.
  resources.entries = resources.entries.filter(entry => !(
    String(entry.type).toUpperCase() === "INTEGRITY" && String(entry.id).toUpperCase() === "ELECTRONASAR"
  ));
  resources.entries.push({
    type: "INTEGRITY",
    id: "ELECTRONASAR",
    lang: integrityLanguage.lang,
    codepage: integrityLanguage.codepage,
    bin: new TextEncoder().encode(JSON.stringify([
      { file: "resources\\app.asar", alg: "sha256", value: asarHeaderHash },
    ])).buffer,
  });
  resources.outputResource(executable);
  // Growing the icon/resource section can shift later sections in pe-library.
  // Their compiled pointers and debug offsets cannot be rewritten safely here.
  // When that happens, append the new resource section after the existing PE
  // sections instead, retaining all native code/data addresses and bytes.
  const resourceSection = executable.getSectionByEntry(Format.ImageDirectoryEntry.Resource);
  const rewrittenSections = executable.getAllSections().filter(section => section !== resourceSection);
  if (rewrittenSections.some((section, index) => section.info.virtualAddress !== originalSections[index].virtualAddress
    || section.info.pointerToRawData !== originalSections[index].pointerToRawData)) {
    executable = NtExecutable.from(original, { ignoreCert: true });
    executable.setSectionByEntry(Format.ImageDirectoryEntry.Resource, null);
    resources.outputResource(executable);
  }
  const updated = Buffer.from(executable.generate());
  const finalResourceSection = executable.getSectionByEntry(Format.ImageDirectoryEntry.Resource);
  const finalSections = executable.getAllSections().filter(section => section !== finalResourceSection);
  const nativeChanges = finalSections.flatMap((section, index) => {
    const before = originalSections[index];
    const after = section.info;
    if (!before) return [{ name: after.name, added: true }];
    const changedFields = Object.keys(before).filter(key => before[key] !== after[key]);
    const bytesChanged = !updated.subarray(after.pointerToRawData, after.pointerToRawData + after.sizeOfRawData)
      .equals(original.subarray(before.pointerToRawData, before.pointerToRawData + before.sizeOfRawData));
    return changedFields.length || bytesChanged ? [{ name: before.name, changedFields, bytesChanged, before, after }] : [];
  });
  if (finalSections.length !== originalSections.length || nativeChanges.length) {
    throw new Error(`Windows executable resource update changed a native code/data section: ${JSON.stringify(nativeChanges)}`);
  }
  if (JSON.stringify(fuseWires(updated)) !== JSON.stringify(originalFuses)) {
    throw new Error("Windows executable resource update changed Electron security fuses");
  }
  return updated;
}
