// cspell:ignore PKWARE APPNOTE
// A ZIP archive of files stored as they are, uncompressed, which every
// extractor reads: each file's local header and its bytes, then the central
// directory listing them, then its end record (PKWARE's APPNOTE, sections
// 4.3 and 4.4). Names are UTF-8, as general purpose flag bit 11 says. The
// archive has no ZIP64 records, so it holds at most 65,534 files, since a
// count of 65,535 marks a ZIP64 archive, and its offsets, and so its whole
// size, stay under 4 GiB; checkZip says whether one fits from its files'
// names and sizes alone, before any file is read.

// One file of the archive: its path within it, when it was last changed, its
// size and CRC-32, and its bytes, as whatever a Blob takes as a part, such as
// a Blob, which the archive holds as it is.
export interface ZipEntry<Data> {
  name: string;
  modified: Date;
  size: number;
  crc: number;
  data: Data;
}

// The most files, and bytes in all, an archive without ZIP64 records holds.
export const maxZipEntries = 0xfffe;
export const maxZipBytes = 0xffffffff;

const localHeaderSize = 30;
const centralHeaderSize = 46;
const endRecordSize = 22;

// Stored, with no compression, and UTF-8 names.
const stored = 0;
const utf8Names = 1 << 11;
// The version that can extract a stored file, 1.0, and that wrote it: 2.0,
// on Unix, with each file's mode a plain file's, readable by all and written
// by its owner. Made on MS-DOS, Info-ZIP's unzip would read the names as
// MS-DOS's code page, UTF-8 flag or not.
const versionNeeded = 10;
const versionMadeBy = (3 << 8) | 20;
const fileMode = 0o100644 << 16;

const signatures = {
  local: 0x04034b50,
  central: 0x02014b50,
  end: 0x06054b50,
};

const crcTable = new Int32Array(256);
for (let index = 0; index < 256; index++) {
  let value = index;
  for (let bit = 0; bit < 8; bit++) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  crcTable[index] = value;
}

// A CRC-32, as ZIP checks a file by, is taken a run of bytes at a time: from
// crcStart, through updateCrc32 for each run in order, to finishCrc32.
export const crcStart = -1;

export function updateCrc32(crc: number, bytes: Uint8Array): number {
  let value = crc;
  for (let index = 0; index < bytes.length; index++) {
    value = (crcTable[(value ^ (bytes[index] as number)) & 0xff] as number) ^ (value >>> 8);
  }
  return value;
}

export const finishCrc32 = (crc: number): number => (crc ^ -1) >>> 0;

// crc32 is the CRC-32 of bytes in chunks.
export const crc32 = (chunks: readonly Uint8Array[]): number =>
  finishCrc32(chunks.reduce(updateCrc32, crcStart));

// dosTime packs a local time as MS-DOS does, to two seconds, from 1980 on.
function dosTime(date: Date): { time: number; date: number } {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

const encoder = new TextEncoder();

// zipSize says how many bytes an archive of files by these names and sizes
// takes.
export function zipSize(files: readonly { name: string; size: number }[]): number {
  return files.reduce(
    (total, file) =>
      total +
      localHeaderSize +
      centralHeaderSize +
      2 * encoder.encode(file.name).length +
      file.size,
    endRecordSize,
  );
}

// checkZip throws a RangeError when an archive of files by these names and
// sizes would hold more files, or more bytes, than one without ZIP64 can.
export function checkZip(files: readonly { name: string; size: number }[]): void {
  if (files.length > maxZipEntries) {
    throw new RangeError(`a ZIP archive holds at most ${maxZipEntries} files`);
  }
  if (zipSize(files) > maxZipBytes) {
    throw new RangeError("a ZIP archive holds less than 4 GiB");
  }
}

// zip lays out an archive of entries, in order, as the parts of a Blob: its
// headers, and the entries' own data as they are, never copied. It throws a
// RangeError where checkZip does.
export function zip<Data>(entries: readonly ZipEntry<Data>[]): (Uint8Array<ArrayBuffer> | Data)[] {
  checkZip(entries);
  const parts: (Uint8Array<ArrayBuffer> | Data)[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const { size, crc } = entry;
    const when = dosTime(entry.modified);
    const local = new Uint8Array(localHeaderSize + name.length);
    const head = new DataView(local.buffer);
    head.setUint32(0, signatures.local, true);
    head.setUint16(4, versionNeeded, true);
    head.setUint16(6, utf8Names, true);
    head.setUint16(8, stored, true);
    head.setUint16(10, when.time, true);
    head.setUint16(12, when.date, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, size, true);
    head.setUint32(22, size, true);
    head.setUint16(26, name.length, true);
    head.setUint16(28, 0, true);
    local.set(name, localHeaderSize);

    const listed = new Uint8Array(centralHeaderSize + name.length);
    const line = new DataView(listed.buffer);
    line.setUint32(0, signatures.central, true);
    line.setUint16(4, versionMadeBy, true);
    line.setUint16(6, versionNeeded, true);
    line.setUint16(8, utf8Names, true);
    line.setUint16(10, stored, true);
    line.setUint16(12, when.time, true);
    line.setUint16(14, when.date, true);
    line.setUint32(16, crc, true);
    line.setUint32(20, size, true);
    line.setUint32(24, size, true);
    line.setUint16(28, name.length, true);
    // The extra field's, the comment's and the disk's numbers, and the
    // internal attributes, stay 0.
    line.setUint32(38, fileMode >>> 0, true);
    line.setUint32(42, offset, true);
    listed.set(name, centralHeaderSize);

    parts.push(local, entry.data);
    central.push(listed);
    offset += local.length + size;
  }
  const directorySize = central.reduce((total, each) => total + each.length, 0);
  const end = new Uint8Array(endRecordSize);
  const record = new DataView(end.buffer);
  record.setUint32(0, signatures.end, true);
  record.setUint16(8, entries.length, true);
  record.setUint16(10, entries.length, true);
  record.setUint32(12, directorySize, true);
  record.setUint32(16, offset, true);
  return [...parts, ...central, end];
}
