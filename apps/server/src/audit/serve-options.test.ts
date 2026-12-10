import {
  auditGroupSetup,
  auditKeepDays,
  auditRetentionDays,
  auditSettingsInput,
  auditSinkKind,
  auditSinkSetup,
} from "@wayfarerlabs/agention-api";
import { describe, expect, it } from "vitest";
import { UsageError } from "../cli-flags.ts";
import { serveOptions } from "../cli.ts";
import { auditFlags, givenWindows } from "./serve-options.ts";

// agention serve's audit options as auditFlags reads them: the windows as
// given, within the same bounds Settings' save accepts, and the options each
// sink's setup in Settings names.

const flags = (given: Record<string, string> = {}) =>
  auditFlags({ "audit-stdout": false, ...given }, {});

describe("the windows' options", () => {
  it("are carried as given, and left undefined when not", () => {
    expect(givenWindows(flags())).toEqual({ retentionDays: undefined, keepDays: undefined });
    expect(
      givenWindows(
        flags({ "audit-retention-days": "0", "audit-dir": "/audit", "audit-keep-days": "0" }),
      ),
    ).toEqual({ retentionDays: 0, keepDays: 0 });
  });

  // accepted says whether agention serve accepts the option at value.
  const accepted = (option: string, value: number) => {
    try {
      flags({ "audit-dir": "/audit", [option]: String(value) });
      return true;
    } catch (error) {
      expect(error).toBeInstanceOf(UsageError);
      return false;
    }
  };
  const values = (max: number) => [0, 1, max, max + 1, -1];

  it("--audit-retention-days accepts exactly what Settings' save accepts", () => {
    for (const value of values(auditRetentionDays.max)) {
      expect([value, accepted("audit-retention-days", value)]).toEqual([
        value,
        auditSettingsInput.safeParse({ retention_days: value }).success,
      ]);
    }
  });

  it("--audit-keep-days accepts 0, keeping every file, to its bound", () => {
    for (const value of values(auditKeepDays.max)) {
      expect([value, accepted("audit-keep-days", value)]).toEqual([
        value,
        value >= 0 && value <= auditKeepDays.max,
      ]);
    }
  });
});

describe("each sink's setup", () => {
  // The options a setup's text gives, each with whether an argument follows
  // it; and auditGroupSetup's, which Settings offers beside the file sink's.
  const optionsIn = (text: string) =>
    text
      .split(" ")
      .map((word, index, words) => ({
        word,
        argument: !(words[index + 1] ?? "--").startsWith("--"),
      }))
      .filter(({ word }) => word.startsWith("--"));

  it.each([
    ...auditSinkKind.options.map((kind) => [kind, auditSinkSetup[kind]] as const),
    ["file's reading group", auditGroupSetup] as const,
  ])(
    "for %s names options agention serve declares, with an argument where each takes one",
    (_, text) => {
      const named = optionsIn(text);
      expect(named.length).toBeGreaterThan(0);
      for (const { word, argument } of named) {
        const name = word.slice(2);
        expect([word, Object.hasOwn(serveOptions, name)]).toEqual([word, true]);
        const declared = serveOptions[name as keyof typeof serveOptions];
        expect([word, declared.type]).toEqual([word, argument ? "string" : "boolean"]);
      }
    },
  );
});
