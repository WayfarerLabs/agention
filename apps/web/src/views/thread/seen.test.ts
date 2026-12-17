import { describe, expect, it } from "vitest";
import { inputReach, SeenTracker, seenAfter } from "./seen.ts";

// tracking gives a tracker whose page has attention, with the messages given
// on the page.
function tracking(...seqs: number[]): SeenTracker {
  const tracker = new SeenTracker();
  for (const seq of seqs) {
    tracker.present(seq);
  }
  tracker.attention(true, 0);
  return tracker;
}

const seen = (tracker: SeenTracker, after = 0, listed = [1, 2, 3, 4]) =>
  tracker.seenThrough(after, listed);

describe("SeenTracker", () => {
  it("sees a message on screen for a second that the operator's input reached there", () => {
    const tracker = tracking(1);
    tracker.onScreen(1, true, 100);
    tracker.input(200);
    tracker.tick(100 + seenAfter - 1);
    expect(seen(tracker)).toBe(undefined);
    expect(tracker.due()).toBe(100 + seenAfter);
    tracker.tick(100 + seenAfter);
    expect(seen(tracker)).toBe(1);
  });

  it("sees at the input once the message has been on screen long enough", () => {
    const tracker = tracking(1);
    tracker.onScreen(1, true, 100);
    tracker.input(100 + seenAfter * 5);
    expect(seen(tracker)).toBe(1);
  });

  it("reaches through the run past the mark, or else to the furthest seen at or before it", () => {
    const tracker = tracking(1, 2, 3, 4);
    tracker.onScreen(2, true, 100);
    tracker.onScreen(3, true, 100);
    tracker.input(100 + seenAfter);
    expect(tracker.reach(1, [1, 2, 3, 4])).toBe(3);
    expect(tracker.reach(3, [1, 2, 3, 4])).toBe(3);
    expect(tracker.reach(4, [1, 2, 3, 4])).toBe(3);
    expect(tracker.reach(1, [1])).toBe(undefined);
  });

  it("steps over the operator's own messages in the run, which are never unread to them", () => {
    const tracker = tracking(1, 2, 3, 4);
    tracker.onScreen(1, true, 100);
    tracker.onScreen(3, true, 100);
    tracker.input(100 + seenAfter);
    expect(tracker.reach(0, [1, 2, 3, 4])).toBe(1);
    expect(tracker.reach(0, [1, 2, 3, 4], new Set([2]))).toBe(3);
    expect(tracker.reach(0, [1, 2, 3, 4], new Set([2, 4]))).toBe(4);
    // One not listed, as when folded away, still stops it.
    expect(tracker.reach(0, [1, 3, 4], new Set([2]))).toBe(1);
  });

  it("sees nothing merely sitting on screen", () => {
    const tracker = tracking(1);
    tracker.onScreen(1, true, 100);
    tracker.tick(100 + seenAfter * 60);
    expect(tracker.due()).toBe(undefined);
    expect(seen(tracker)).toBe(undefined);
  });

  it("sees nothing that left the screen before its second, though input reached it", () => {
    const tracker = tracking(1);
    tracker.onScreen(1, true, 100);
    tracker.input(150);
    tracker.onScreen(1, false, 600);
    tracker.tick(100 + seenAfter);
    expect(seen(tracker)).toBe(undefined);
    // Back on screen, its stretch starts afresh, without the input.
    tracker.onScreen(1, true, 5_000);
    tracker.tick(5_000 + seenAfter);
    expect(seen(tracker)).toBe(undefined);
  });

  it("counts input that brings a message already on the page on screen, within its reach", () => {
    const tracker = tracking(1, 2);
    tracker.input(1_000);
    tracker.onScreen(1, true, 1_000 + inputReach);
    tracker.onScreen(2, true, 1_000 + inputReach + 1);
    tracker.tick(1_000 + inputReach + 1 + seenAfter);
    expect(seen(tracker)).toBe(1);
  });

  it("counts no input from before a message joined the page", () => {
    const tracker = tracking();
    tracker.input(1_000);
    tracker.present(1);
    tracker.onScreen(1, true, 1_100);
    tracker.tick(1_100 + seenAfter);
    expect(seen(tracker)).toBe(undefined);
  });

  it("ends a stretch when the page loses visibility or focus", () => {
    const tracker = tracking(1);
    tracker.onScreen(1, true, 0);
    tracker.input(10);
    tracker.attention(false, 500);
    tracker.tick(seenAfter * 2);
    expect(seen(tracker)).toBe(undefined);
    tracker.attention(true, 3_000);
    tracker.tick(3_000 + seenAfter);
    expect(seen(tracker)).toBe(undefined);
    tracker.input(3_000 + seenAfter);
    expect(seen(tracker)).toBe(1);
  });

  it("starts no stretch while the page lacks attention, and counts input as attention returns", () => {
    const tracker = new SeenTracker();
    tracker.present(1);
    tracker.onScreen(1, true, 0);
    tracker.input(1_000);
    tracker.attention(true, 1_010);
    tracker.tick(1_010 + seenAfter);
    expect(seen(tracker)).toBe(1);
  });

  it("reads through the unbroken run of messages seen and listed after the mark", () => {
    const tracker = tracking(1, 2, 3, 4);
    for (const seq of [1, 2, 4]) {
      tracker.onScreen(seq, true, 0);
    }
    tracker.input(seenAfter);
    expect(seen(tracker)).toBe(2);
    expect(seen(tracker, 2)).toBe(undefined);
    // A message not listed, held or not loaded, stops the run too.
    expect(seen(tracker, 0, [1, 4])).toBe(1);
    tracker.onScreen(3, true, seenAfter);
    tracker.input(seenAfter * 2);
    expect(seen(tracker)).toBe(4);
  });

  it("keeps a message seen once it leaves the page", () => {
    const tracker = tracking(1);
    tracker.onScreen(1, true, 0);
    tracker.input(seenAfter);
    tracker.gone(1);
    tracker.present(1);
    expect(seen(tracker)).toBe(1);
  });

  it("forgets a message not yet seen once it leaves the page, so it starts again when it returns", () => {
    const tracker = tracking(1);
    tracker.onScreen(1, true, 0);
    tracker.input(10);
    tracker.gone(1);
    tracker.present(1);
    tracker.onScreen(1, true, seenAfter);
    tracker.tick(seenAfter * 2);
    expect(seen(tracker)).toBe(undefined);
    expect(tracker.due()).toBe(undefined);
  });
});
