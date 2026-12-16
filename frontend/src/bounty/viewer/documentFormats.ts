// The preview reads a single OOXML part. It never follows relationships, extracts
// files to disk, or evaluates document fields, macros or spreadsheet formulas.
const maxTextBytes = 8 * 1024 * 1024;

function decode(bytes: Uint8Array) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
    : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

async function wordXml(file: File) {
  if (file.size > 25 * 1024 * 1024) throw new Error("Choose a DOCX up to 25 MB.");
  const buffer = await file.arrayBuffer();
  const view = new DataView(buffer);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const invalid = new Error("Choose an unlocked DOCX with a readable document body.");
  // ZIP end record, followed by an optional comment of at most 65535 bytes.
  let end = buffer.byteLength - 22;
  const first = Math.max(0, end - 65535);
  while (end >= first && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== buffer.byteLength)) end--;
  if (end < first || u16(end + 4) || u16(end + 6)) throw invalid;

  let pos = u32(end + 16);
  const count = u16(end + 10);
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) throw invalid;
    const nameLength = u16(pos + 28);
    const next = pos + 46 + nameLength + u16(pos + 30) + u16(pos + 32);
    if (next > end) throw invalid;
    const name = new TextDecoder().decode(new Uint8Array(buffer, pos + 46, nameLength));
    if (name !== "word/document.xml") { pos = next; continue; }
    const method = u16(pos + 10), compressed = u32(pos + 20), size = u32(pos + 24), local = u32(pos + 42);
    if (size > maxTextBytes) throw new Error("The document body exceeds the 8 MB preview limit.");
    if ((u16(pos + 8) & 1) || local + 30 > pos || u32(local) !== 0x04034b50) throw invalid;
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (start + compressed > pos) throw invalid;
    if (method === 0 && compressed === size) return decode(new Uint8Array(buffer, start, size));
    if (method !== 8) throw invalid;

    const stream = file.slice(start, start + compressed).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    const reader = stream.getReader();
    const result = new Uint8Array(size);
    let used = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (used + value.length > size) { await reader.cancel(); throw invalid; }
      result.set(value, used);
      used += value.length;
    }
    if (used !== size) throw invalid;
    return decode(result);
  }
  throw invalid;
}

function rows(text: string, delimiter: string) {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "", quoted = false, cells = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === undefined) throw new Error("A quoted field is missing its closing quote.");
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !field) quoted = true;
    else if (c === delimiter || c === "\n" || c === "\r" || c === undefined) {
      if (c === undefined && !record.length && !field && (i === 0 || /[\r\n]/.test(text[i - 1]))) break;
      record.push(field);
      if (++cells > 250_000 || record.length > 256 || records.length >= 50_000)
        throw new Error("Preview supports up to 50,000 rows, 256 columns and 250,000 cells.");
      if (c !== delimiter) {
        records.push(record);
        record = [];
        if (c === "\r" && text[i + 1] === "\n") i++;
      }
      field = "";
    } else field += c;
  }
  if (!records.length) throw new Error("This table has no rows.");
  return records;
}

export type Preview = { kind: "table"; rows: string[][] } | { kind: "word"; body: Element };

export async function readDocument(file: File): Promise<Preview> {
  if (/\.(?:csv|tsv)$/i.test(file.name)) {
    if (file.size > maxTextBytes) throw new Error("Choose a table up to 8 MB.");
    const text = decode(new Uint8Array(await file.arrayBuffer()));
    return { kind: "table", rows: rows(text, /\.tsv$/i.test(file.name) ? "\t" : ",") };
  }
  if (!/\.docx$/i.test(file.name)) throw new Error("Choose a DOCX, CSV or TSV file.");
  const xml = await wordXml(file);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("This document uses unsupported XML declarations.");
  const document = new DOMParser().parseFromString(xml, "application/xml");
  const body = Array.from(document.documentElement.children).find(node => node.localName === "body");
  if (!body || document.documentElement.localName !== "document" || document.querySelector("parsererror"))
    throw new Error("Could not read the document body.");
  if (body.getElementsByTagName("*").length > 100_000) throw new Error("Too many elements to preview this document.");
  return { kind: "word", body };
}
