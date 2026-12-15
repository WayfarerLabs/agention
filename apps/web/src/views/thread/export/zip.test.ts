// cspell:ignore résumé
import { crc32 as nodeCrc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { checkZip, crc32, maxZipEntries, zip, type ZipEntry, zipSize } from "./zip.ts";
import { bytesOf, unzip } from "./zip-test-support.ts";

// The archive is read back as an extractor reads it (zip-test-support.ts),
// and each file is checked against Node's own CRC-32.

const encode = (text: string) => new TextEncoder().encode(text);

// entry is a file of the archive, its bytes arriving in chunks, as a file's
// read gives them, with the size and CRC-32 they add up to.
function entry(name: string, chunks: Uint8Array[], modified: Date): ZipEntry<Uint8Array> {
  const data = bytesOf(chunks);
  return { name, modified, size: data.length, crc: crc32(chunks), data };
}

describe("a stored ZIP archive", () => {
  const modified = new Date(2026, 11, 14, 9, 30, 46);
  const entries = [
    entry("3/build.log", [encode("step 1\n"), encode("step 2\n")], modified),
    entry("3/résumé (final).txt", [encode("ça va ✓")], modified),
    entry("7/empty", [], modified),
  ];

  it("lists every file, in order, by its UTF-8 name, stored with its bytes and CRC-32", () => {
    const listed = unzip(bytesOf(zip(entries)));
    expect(listed.map((entry) => entry.name)).toEqual(entries.map((entry) => entry.name));
    listed.forEach((entry, index) => {
      const data = entries[index]?.data ?? new Uint8Array();
      expect(entry.flags & 0x0800).toBe(0x0800);
      // Made on Unix, so Info-ZIP's unzip reads the names as UTF-8.
      expect(entry.madeBy >> 8).toBe(3);
      expect(entry.method).toBe(0);
      expect(entry.size).toBe(data.length);
      expect(entry.compressed).toBe(data.length);
      expect(Array.from(entry.data)).toEqual(Array.from(data));
      expect(entry.crc).toBe(nodeCrc32(data));
    });
  });

  it("dates each file in MS-DOS form, to two seconds", () => {
    const [entry] = unzip(bytesOf(zip(entries)));
    expect(entry?.date).toBe(((2026 - 1980) << 9) | (12 << 5) | 14);
    expect(entry?.time).toBe((9 << 11) | (30 << 5) | 23);
  });

  it("takes as many bytes as zipSize says, from names and sizes alone", () => {
    const sizes = entries.map(({ name, size }) => ({ name, size }));
    expect(bytesOf(zip(entries)).length).toBe(zipSize(sizes));
  });

  it("is an empty archive's end record alone with no files", () => {
    expect(unzip(bytesOf(zip([])))).toEqual([]);
  });

  it("keeps the files' own data rather than copying it", () => {
    const kept = entry("a", [encode("kept as it is")], modified);
    expect(zip([kept])).toContain(kept.data);
  });

  it("refuses more files than it can list", () => {
    const many = Array.from({ length: maxZipEntries + 1 }, (_, index) =>
      entry(String(index), [], modified),
    );
    expect(() => zip(many)).toThrow(RangeError);
    // 65,535 marks a ZIP64 archive, so one holds one fewer.
    expect(maxZipEntries).toBe(0xffff - 1);
    expect(() => zip(many.slice(1))).not.toThrow();
  });

  it("says, from names and sizes alone, when an archive would reach 4 GiB", () => {
    const gib = 1024 ** 3;
    expect(() => checkZip([{ name: "1/a", size: 2 * gib }])).not.toThrow();
    expect(() =>
      checkZip([
        { name: "1/a", size: 2 * gib },
        { name: "1/b", size: 2 * gib },
      ]),
    ).toThrow(RangeError);
  });
});

describe("crc32", () => {
  it("agrees with Node's, across chunks", () => {
    const bytes = Uint8Array.from({ length: 4099 }, (_, index) => (index * 7919) % 256);
    expect(crc32([bytes.subarray(0, 1000), bytes.subarray(1000)])).toBe(nodeCrc32(bytes));
    expect(crc32([])).toBe(nodeCrc32(new Uint8Array()));
  });
});
