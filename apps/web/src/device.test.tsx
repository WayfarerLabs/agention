import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { foldAllUnder, unfoldAllUnder, useFolds } from "./device.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

// refuseWrites has the browser refuse to keep anything, as a full or a
// disabled storage does.
const refuseWrites = () =>
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Storage is full.", "QuotaExceededError");
  });

const key = "agention.test.folds";

const kept = (): unknown => JSON.parse(window.localStorage.getItem(key) ?? "null");

// foldsOf shows the folds kept under the key.
const foldsOf = () => renderHook(() => useFolds(key)).result;

// foldedOf says which of names are folded.
const foldedOf = (folds: { folded: (name: string) => boolean }, names: string[]) =>
  names.filter((name) => folds.folded(name));

describe("useFolds", () => {
  it("keeps the names every part of a page folds under one key", () => {
    // Two parts of a page folding under one key, as two groups' agents do.
    const { result } = renderHook(() => [useFolds(key), useFolds(key)] as const);
    act(() => result.current[0].toggle("a"));
    act(() => result.current[1].toggle("b"));
    for (const folds of result.current) {
      expect(foldedOf(folds, ["a", "b", "c"])).toEqual(["a", "b"]);
    }
    expect(kept()).toEqual(["a", "b"]);
    // A page shown afresh reads them back.
    cleanup();
    expect(foldedOf(foldsOf().current, ["a", "b", "c"])).toEqual(["a", "b"]);
  });

  it("reads the names kept before Fold all as those folded", () => {
    // As every release before Fold all kept them.
    window.localStorage.setItem(key, '["a"]');
    const folds = foldsOf();
    expect(foldedOf(folds.current, ["a", "b"])).toEqual(["a"]);
    act(() => folds.current.toggle("b"));
    expect(kept()).toEqual(["a", "b"]);
  });

  it("folds every header with Fold all, those that arrive later too, keeping an object until Unfold all", () => {
    window.localStorage.setItem(key, '["a"]');
    const folds = foldsOf();
    act(() => foldAllUnder(key));
    expect(foldedOf(folds.current, ["a", "b", "later"])).toEqual(["a", "b", "later"]);
    expect(kept()).toEqual({ all: "folded", except: [] });
    // One unfolded on its own after differs from the rest.
    act(() => folds.current.toggle("b"));
    expect(foldedOf(folds.current, ["a", "b", "later"])).toEqual(["a", "later"]);
    expect(kept()).toEqual({ all: "folded", except: ["b"] });
    // A page shown afresh reads the object back.
    cleanup();
    const again = foldsOf();
    expect(foldedOf(again.current, ["a", "b", "later"])).toEqual(["a", "later"]);
    // Unfold all brings every header back unfolded, kept as a plain list,
    // which an older release reads as it always did.
    act(() => unfoldAllUnder(key));
    expect(foldedOf(again.current, ["a", "b", "later"])).toEqual([]);
    expect(kept()).toEqual([]);
  });

  it("keeps Fold all done while nothing on the page reads the key, for the next to read it", () => {
    window.localStorage.setItem(key, '["a"]');
    foldAllUnder(key, ["b"]);
    expect(kept()).toEqual({ all: "folded", except: ["b"] });
    expect(foldedOf(foldsOf().current, ["a", "b", "c"])).toEqual(["a", "c"]);
  });

  it("keeps the state of the names kept apart through Fold all and Unfold all", () => {
    // As the sessions' Waiting for approval, unfolded, then folded.
    const folds = foldsOf();
    act(() => foldAllUnder(key, ["waiting"]));
    expect(foldedOf(folds.current, ["a", "waiting"])).toEqual(["a"]);
    expect(kept()).toEqual({ all: "folded", except: ["waiting"] });
    act(() => folds.current.toggle("waiting"));
    act(() => unfoldAllUnder(key, ["waiting"]));
    expect(foldedOf(folds.current, ["a", "waiting"])).toEqual(["waiting"]);
    expect(kept()).toEqual(["waiting"]);
    act(() => foldAllUnder(key, ["waiting"]));
    expect(kept()).toEqual({ all: "folded", except: [] });
  });

  it("reads storage afresh for the next reader once the last lets go, while the browser keeps what changes", () => {
    const folds = foldsOf();
    act(() => folds.current.toggle("a"));
    cleanup();
    // Another tab changes what is kept meanwhile.
    window.localStorage.setItem(key, '["b"]');
    expect(foldedOf(foldsOf().current, ["a", "b"])).toEqual(["b"]);
  });

  it("holds what Fold all did while the page is open, though the browser refuses to keep it and nothing reads it yet", () => {
    refuseWrites();
    foldAllUnder(key);
    expect(window.localStorage.getItem(key)).toBeNull();
    expect(foldedOf(foldsOf().current, ["a", "b"])).toEqual(["a", "b"]);
  });

  it("holds a change the browser refuses to keep once its last reader lets go, while the page is open", () => {
    refuseWrites();
    const folds = foldsOf();
    act(() => foldAllUnder(key));
    act(() => folds.current.toggle("a"));
    cleanup();
    expect(foldedOf(foldsOf().current, ["a", "b"])).toEqual(["b"]);
  });

  it("reads what is neither shape as no names, every header unfolded", () => {
    for (const value of [
      "not json",
      "3",
      "null",
      '{"all":"sideways","except":[]}',
      '{"all":"folded"}',
    ]) {
      window.localStorage.setItem(key, value);
      expect(foldedOf(foldsOf().current, ["a"])).toEqual([]);
      cleanup();
    }
    // Names that are not strings are left out.
    window.localStorage.setItem(key, '{"all":"folded","except":["a",4]}');
    expect(foldedOf(foldsOf().current, ["a", "4"])).toEqual(["4"]);
  });
});
