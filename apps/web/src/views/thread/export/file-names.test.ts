// cspell:ignore résumé
import { describe, expect, it } from "vitest";
import { filesWithPaths, maxNameLength, safeFileNames } from "./file-names.ts";

describe("safeFileNames", () => {
  it("keeps a name Windows can hold as it is", () => {
    expect(safeFileNames(["build.log", "résumé (final).txt", ".env"])).toEqual([
      "build.log",
      "résumé (final).txt",
      ".env",
    ]);
  });

  it("replaces the characters Windows refuses, control characters among them", () => {
    expect(safeFileNames(['a<b>c:d"e|f?g*h.txt', "tab\there.txt", "bell\u0007.txt"])).toEqual([
      "a_b_c_d_e_f_g_h.txt",
      "tab_here.txt",
      "bell_.txt",
    ]);
  });

  it("strips trailing dots and spaces", () => {
    expect(safeFileNames(["notes. . ", "report.txt..."])).toEqual(["notes", "report.txt"]);
  });

  it("prefixes the names Windows reserves for devices, with or without an extension", () => {
    expect(
      safeFileNames([
        "CON",
        "prn.txt",
        "Aux.tar.gz",
        "nul.",
        "COM1.log",
        "lpt9",
        "con .txt",
        "COM0",
        "lpt0.txt",
        "com¹",
        "LPT³.log",
      ]),
    ).toEqual([
      "_CON",
      "_prn.txt",
      "_Aux.tar.gz",
      "_nul",
      "_COM1.log",
      "_lpt9",
      "_con .txt",
      "_COM0",
      "_lpt0.txt",
      "_com¹",
      "_LPT³.log",
    ]);
  });

  it("leaves names that only begin like a device's", () => {
    expect(safeFileNames(["console.log", "COM10.txt", "nullable.ts", "LPT⁴"])).toEqual([
      "console.log",
      "COM10.txt",
      "nullable.ts",
      "LPT⁴",
    ]);
  });

  it("falls back to a placeholder for a name with nothing left", () => {
    const [name] = safeFileNames(["..."]);
    expect(name).not.toBe("");
    expect(safeFileNames(["..."])).toEqual(safeFileNames([" . "]));
  });

  it("numbers a name before its extension where it would meet an earlier one, regardless of case", () => {
    expect(
      safeFileNames(["Report.txt", "report.TXT", "report.txt", "a:b", "a?b", "README", "readme"]),
    ).toEqual([
      "Report.txt",
      "report (2).TXT",
      "report (3).txt",
      "a_b",
      "a_b (2)",
      "README",
      "readme (2)",
    ]);
  });

  it("never numbers a name onto one already taken", () => {
    expect(safeFileNames(["x (2).txt", "x.txt", "X.txt"])).toEqual([
      "x (2).txt",
      "x.txt",
      "X (3).txt",
    ]);
  });
});

describe("a name's length", () => {
  it("fits Windows' limit by shortening the stem, keeping the extension and a number", () => {
    const long = `${"a".repeat(300)}.txt`;
    const [first, second] = safeFileNames([long, long]);
    expect(first).toBe(`${"a".repeat(maxNameLength - 4)}.txt`);
    expect(second).toBe(`${"a".repeat(maxNameLength - 8)} (2).txt`);
  });

  it("never cuts a character in two", () => {
    const [name] = safeFileNames([`${"a".repeat(maxNameLength - 1)}😀😀`]);
    expect(name).toBe("a".repeat(maxNameLength - 1));
  });
});

describe("filesWithPaths", () => {
  it("puts a message's files in a folder of its number, at the archive's root", () => {
    const file = (name: string) => ({ name, file: "a".repeat(22), size: 1, type: "text/plain" });
    const files = [file("a.txt"), file("A.TXT"), file("aux")];
    expect(filesWithPaths({ seq: 7, attachments: files })).toEqual([
      { file: files[0], path: "7/a.txt" },
      { file: files[1], path: "7/A (2).TXT" },
      { file: files[2], path: "7/_aux" },
    ]);
    expect(filesWithPaths({ seq: 7 })).toEqual([]);
  });
});
