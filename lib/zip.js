// Read a ZIP's central directory (the table of contents at the end of the file) to list entries
// without extracting anything. Supports ZIP64. Optional: inflate individual small entries in
// memory with a hard output cap (used only for opt-in SVG checks).
import { inflateRawSync } from "node:zlib";

export const ZIP_LIMITS = { maxEntries: 20000, maxInflateBytes: 15 * 1024 * 1024 };
export class ZipError extends Error {}

const METHODS = { 0: "stored", 8: "deflate", 9: "deflate64", 12: "bzip2", 14: "lzma", 93: "zstd", 95: "xz", 98: "ppmd", 99: "aes-encrypted" };

function u64(buf, off) { const v = buf.readBigUInt64LE(off); if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new ZipError("ZIP field too large."); return Number(v); }

export function readZipDirectory(buf) {
  if (buf.length < 22) throw new ZipError("The file is too small to be a ZIP.");
  const sigOk = buf.readUInt32LE(0) === 0x04034b50 || buf.readUInt32LE(0) === 0x06054b50;
  let eocd = -1;
  for (let p = buf.length - 22; p >= Math.max(0, buf.length - 22 - 65535); p--) {
    if (buf.readUInt32LE(p) === 0x06054b50) { eocd = p; break; }
  }
  if (eocd < 0) throw new ZipError(sigOk ? "The ZIP's table of contents is missing (the file is truncated or damaged)." : "This is not a ZIP file (no ZIP signature found). Etsy accepts .zip; RAR and 7z archives are not supported.");
  let total = buf.readUInt16LE(eocd + 10);
  let cdSize = buf.readUInt32LE(eocd + 12);
  let cdOff = buf.readUInt32LE(eocd + 16);
  const commentLen = buf.readUInt16LE(eocd + 20);
  let zip64 = false;
  if (total === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
    const loc = eocd - 20;
    if (loc < 0 || buf.readUInt32LE(loc) !== 0x07064b50) throw new ZipError("ZIP64 locator missing; the file is damaged.");
    const rec = u64(buf, loc + 8);
    if (rec + 56 > buf.length || buf.readUInt32LE(rec) !== 0x06064b50) throw new ZipError("ZIP64 directory record missing; the file is damaged.");
    total = u64(buf, rec + 32); cdSize = u64(buf, rec + 40); cdOff = u64(buf, rec + 48); zip64 = true;
  }
  if (cdOff + cdSize > buf.length) throw new ZipError("The ZIP's table of contents points past the end of the file (truncated download or damaged file).");
  if (total > ZIP_LIMITS.maxEntries) throw new ZipError(`The ZIP lists ${total} entries; this checker reads up to ${ZIP_LIMITS.maxEntries}.`);
  const entries = [];
  let p = cdOff;
  for (let k = 0; k < total; k++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ZipError(`Entry ${k + 1} of ${total} in the table of contents is damaged.`);
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    let csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), cLen = buf.readUInt16LE(p + 32);
    let localOff = buf.readUInt32LE(p + 42);
    const nameBuf = buf.subarray(p + 46, p + 46 + nameLen);
    const name = flags & 0x800 ? nameBuf.toString("utf8") : nameBuf.toString("latin1");
    // ZIP64 extra field
    let e = p + 46 + nameLen; const eEnd = e + extraLen;
    while (e + 4 <= eEnd) {
      const id = buf.readUInt16LE(e), sz = buf.readUInt16LE(e + 2); let q = e + 4;
      if (id === 0x0001) {
        if (usize === 0xffffffff && q + 8 <= e + 4 + sz) { usize = u64(buf, q); q += 8; }
        if (csize === 0xffffffff && q + 8 <= e + 4 + sz) { csize = u64(buf, q); q += 8; }
        if (localOff === 0xffffffff && q + 8 <= e + 4 + sz) { localOff = u64(buf, q); q += 8; }
      }
      e += 4 + sz;
    }
    entries.push({ name, isDirectory: name.endsWith("/"), compressedBytes: csize, uncompressedBytes: usize, method: METHODS[method] || `method-${method}`, methodId: method, encrypted: Boolean(flags & 1) || method === 99, utf8Name: Boolean(flags & 0x800), localHeaderOffset: localOff });
    p += 46 + nameLen + extraLen + cLen;
  }
  return { entries, zip64, commentBytes: commentLen, archiveBytes: buf.length };
}

export function inflateEntry(buf, entry, maxBytes = ZIP_LIMITS.maxInflateBytes) {
  const o = entry.localHeaderOffset;
  if (o + 30 > buf.length || buf.readUInt32LE(o) !== 0x04034b50) throw new ZipError(`Local header for ${entry.name} is damaged.`);
  const start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
  const data = buf.subarray(start, start + entry.compressedBytes);
  if (entry.encrypted) throw new ZipError(`${entry.name} is encrypted.`);
  if (entry.uncompressedBytes > maxBytes) throw new ZipError(`${entry.name} is ${(entry.uncompressedBytes / 1048576).toFixed(1)} MB uncompressed; SVG checks read up to ${maxBytes / 1048576} MB.`);
  if (entry.methodId === 0) return Buffer.from(data);
  if (entry.methodId === 8) {
    try { return inflateRawSync(data, { maxOutputLength: maxBytes }); } catch (e) { throw new ZipError(`Could not decompress ${entry.name}: ${e.code === "ERR_BUFFER_TOO_LARGE" ? "it is larger than its header says" : "data is damaged"}.`); }
  }
  throw new ZipError(`${entry.name} uses ${entry.method} compression, which this checker does not decompress.`);
}
