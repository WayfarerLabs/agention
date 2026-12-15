// cspell:ignore PKWARE APPNOTE
// Test support for the attachments' archive: reading a ZIP archive back as
// an extractor reads it, by the format's own layout (PKWARE's APPNOTE, 4.3
// and 4.4), from its end record through its central directory to each file's
// local header and bytes, checking that each says the same, so nothing of the
// writer's checks itself.
import { expect } from "vitest";

// bytesOf joins parts into one run of bytes.
export const bytesOf = (parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
};

export interface Listed {
  name: string;
  madeBy: number;
  flags: number;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  time: number;
  date: number;
  data: Uint8Array;
}

// unzip reads an archive's entries through its central directory, checking
// each local header agrees with it.
export function unzip(bytes: Uint8Array): Listed[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  expect(view.getUint16(end + 8, true)).toBe(count);
  const directorySize = view.getUint32(end + 12, true);
  const directory = view.getUint32(end + 16, true);
  expect(directory + directorySize).toBe(end);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const listed: Listed[] = [];
  let at = directory;
  for (let index = 0; index < count; index++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const offset = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const compressed = view.getUint32(at + 20, true);
    const entry = {
      name,
      madeBy: view.getUint16(at + 4, true),
      flags: view.getUint16(at + 8, true),
      method: view.getUint16(at + 10, true),
      time: view.getUint16(at + 12, true),
      date: view.getUint16(at + 14, true),
      crc: view.getUint32(at + 16, true),
      compressed,
      size: view.getUint32(at + 24, true),
    };
    // The local header repeats what the directory says.
    expect(view.getUint32(offset, true)).toBe(0x04034b50);
    expect(view.getUint16(offset + 6, true)).toBe(entry.flags);
    expect(view.getUint16(offset + 8, true)).toBe(entry.method);
    expect(view.getUint32(offset + 14, true)).toBe(entry.crc);
    expect(view.getUint32(offset + 18, true)).toBe(compressed);
    expect(view.getUint32(offset + 22, true)).toBe(entry.size);
    const localName = view.getUint16(offset + 26, true);
    const localExtra = view.getUint16(offset + 28, true);
    expect(decoder.decode(bytes.subarray(offset + 30, offset + 30 + localName))).toBe(name);
    const start = offset + 30 + localName + localExtra;
    listed.push({ ...entry, data: bytes.subarray(start, start + compressed) });
    at += 46 + nameLength + extra + comment;
  }
  expect(at).toBe(end);
  return listed;
}
