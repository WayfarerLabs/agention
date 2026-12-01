import { describe, expect, it } from "vitest";
import { answerTo, ask, message, operatorMessage } from "../../test-support.tsx";
import { liveAtPoint, threadAt } from "./thread-at.ts";

// An ask on message 1, answered by the operator on message 2, the answer then
// changed on message 4, which replaces 2.
const asked = message(1, { text: "Which?", asks: [ask({ open: false, answer: undefined })] });

describe("threadAt", () => {
  it("leaves out what came after the point", () => {
    const messages = [message(1), message(2), message(3)];
    expect(threadAt(messages, 2).map((each) => each.seq)).toEqual([1, 2]);
  });

  it("keeps a message live that a message after the point replaced, without naming it", () => {
    const messages = [
      message(1, { live: false, replaced_by: 3 }),
      message(2),
      message(3, { replaces: 1 }),
    ];
    const [first] = threadAt(messages, 2);
    expect(first?.live).toBe(true);
    expect(first).not.toHaveProperty("replaced_by");
  });

  it("keeps a message replaced at or before the point replaced", () => {
    const messages = [message(1, { live: false, replaced_by: 2 }), message(2, { replaces: 1 })];
    expect(threadAt(messages, 2)[0]).toMatchObject({ live: false, replaced_by: 2 });
  });

  it("leaves an ask open that a message after the point answered", () => {
    const answered = message(1, {
      asks: [ask({ open: false, answer: { seq: 2, declined: false, picks: [0] } })],
    });
    const messages = [answered, operatorMessage(2, { answers: [answerTo({ picks: [0] })] })];
    const [at] = threadAt(messages, 1);
    expect(at?.asks?.[0]?.open).toBe(true);
    expect(at?.asks?.[0]).not.toHaveProperty("answer");
  });

  it("gives an ask the answer live at the point, though a later change replaced it", () => {
    const messages = [
      { ...asked, asks: [ask({ open: false, answer: { seq: 4, declined: true } })] },
      operatorMessage(2, {
        live: false,
        replaced_by: 4,
        answers: [answerTo({ picks: [1], labels: ["Postgres"], text: "notes" })],
      }),
      message(3),
      operatorMessage(4, { replaces: 2, answers: [answerTo({ declined: true })] }),
    ];
    const [at, answer] = threadAt(messages, 3);
    expect(at?.asks?.[0]).toMatchObject({
      open: false,
      answer: { seq: 2, declined: false, picks: [1], labels: ["Postgres"], text: "notes" },
    });
    expect(answer?.live).toBe(true);
  });

  it("leaves an ask open that a message after the point withdrew, and keeps one withdrawn before", () => {
    const withdrawn = message(1, {
      asks: [ask({ open: false, withdrawal: { seq: 2, reason: "Done elsewhere." } })],
    });
    const messages = [
      withdrawn,
      message(2, { withdrawals: [{ ask: 1, reason: "Done elsewhere." }] }),
    ];
    expect(threadAt(messages, 1)[0]?.asks?.[0]?.open).toBe(true);
    expect(threadAt(messages, 2)[0]?.asks?.[0]).toMatchObject({
      open: false,
      withdrawal: { seq: 2, reason: "Done elsewhere." },
    });
  });

  it("closes no ask on a message not live at the point", () => {
    const messages = [
      message(1, { live: false, replaced_by: 2, asks: [ask()] }),
      message(2, { replaces: 1 }),
    ];
    expect(threadAt(messages, 2)[0]?.asks?.[0]?.open).toBe(false);
  });

  it("says an answer's ask was live at the point when its message was replaced after it", () => {
    const messages = [
      message(1, { live: false, replaced_by: 3, asks: [ask({ open: false })] }),
      operatorMessage(2, { answers: [answerTo({ ask_live: false })] }),
      message(3, { replaces: 1 }),
    ];
    expect(threadAt(messages, 2)[1]?.answers?.[0]?.ask_live).toBe(true);
    expect(threadAt(messages, 3)[1]?.answers?.[0]?.ask_live).toBe(false);
  });

  it("works out an answer's ask before the messages given by the replacements it is given", () => {
    // The ask on message 1 is not given; message 5 replaced it after the point.
    const messages = [
      operatorMessage(2, { answers: [answerTo({ ask_live: false })] }),
      message(3),
      message(5, { replaces: 1 }),
    ];
    expect(threadAt(messages, 3)[0]?.answers?.[0]?.ask_live).toBe(true);
    // Replaced before the messages given, it was not live at the point.
    expect(threadAt(messages.slice(0, 2), 3)[0]?.answers?.[0]?.ask_live).toBe(false);
  });
});

describe("liveAtPoint", () => {
  it("takes a message replaced after the point as live, and one replaced at or before it as it is", () => {
    const replaced = message(1, { live: false, replaced_by: 5 });
    expect(liveAtPoint(replaced, 4)).toEqual(message(1));
    expect(liveAtPoint(replaced, 5)).toBe(replaced);
  });
});
