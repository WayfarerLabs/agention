import type { ThreadDraft } from "@wayfarerlabs/agention-api";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyNow, failure, keepAs, message, settle } from "../test-support.tsx";
import { textBox, ThreadPageTest, written } from "../views/thread/thread-test-support.tsx";
import { pageCopies, readCopy, threadKey } from "./device.ts";
import { retryCopies } from "./sync.ts";

// A thread's draft where answers cross: a page's send or discard answered
// after other pages, devices, or reads moved the draft on. Whatever the
// order, no words are lost: a page's late answer never replaces another
// page's copy, a copy is judged sent only by its own send, and what is
// written while a discard is on its way stays.

let page: ThreadPageTest;
const key = "t.41";
const slow = { timeout: 4000 };

beforeEach(() => {
  page = new ThreadPageTest();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  expect(page.api.unhandled).toEqual([]);
});

const reply = (fields: Partial<ThreadDraft> = {}): ThreadDraft => ({
  text: "",
  detail: "",
  details_open: false,
  settles: false,
  basis: 1,
  files: [],
  pull_requests: [],
  branches: [],
  waiting: [],
  ...fields,
});

const composer = () => screen.getByRole("region", { name: "Reply" });
const saved = () => page.api.drafts.get(key)?.draft;
const saves = () => page.api.callsTo("POST", "/t/41/draft");
const type = (text: string) => fireEvent.change(textBox(), { target: { value: text } });
const refresh = () => act(() => void window.dispatchEvent(new Event("focus")));
const discard = () => {
  fireEvent.click(within(composer()).getByRole("button", { name: "Discard draft" }));
  fireEvent.click(within(composer()).getByRole("button", { name: "Discard" }));
};
// An upload a draft holds, by its letter, and the request that removes it.
const upload = (letter: string) => ({
  kind: "uploaded" as const,
  upload: letter.repeat(22),
  name: `${letter}.png`,
  size: 3,
  type: "image/png",
  expires_at: "2999-01-01T00:00:00.000Z",
});
const removal = (letter: string) => `/s/builder/main/uploads/${letter.repeat(22)}/remove`;
// held gives a promise and the function that settles it.
const held = () => {
  let release: () => void = () => {};
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release: () => act(release) };
};

describe("a page gone whose send is answered late", () => {
  it("saves what it left at the revision the send left, leaving another page's copy as that page kept it", async () => {
    await page.openWith([message(1)]);
    const send = held();
    page.api.on("POST", "/t/41/messages", async () => {
      await send.promise;
      return written(2);
    });
    type("Sent");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    // The send lands, ending the draft at 1; its answer is late.
    page.api.keepDraft(key, undefined, page.bodies()[0]?.request_id as string);
    type("Sent, and more");
    cleanup();
    expect(copyNow(threadKey(41))?.draft.text).toBe("Sent, and more");
    // Another page, open at 0 as well, keeps its words in its own place.
    const other = keepAs(
      threadKey(41),
      { base: 0, draft: reply({ text: "The other page's" }), at: Date.now() + 1 },
      { open: true },
    );
    await send.release();
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]?.body).toMatchObject({ revision: 1, draft: { text: "Sent, and more" } });
    expect(readCopy(threadKey(41), other)?.draft.text).toBe("The other page's");
  });
});

// The request id of the page's first write.
const firstWrite = () => page.bodies()[0]?.request_id as string;
// unanswered fails a request as a lost answer does.
const unanswered = () => Promise.reject(new TypeError("Failed to fetch"));

describe("words a send took, which did not land as far as the page knew, saved as a draft", () => {
  it("are never sent as well, once the retry saves them while the send is on its way", async () => {
    await page.openWith([message(1)]);
    const send = held();
    page.api.on("POST", "/t/41/messages", async () => {
      await send.promise;
      return written(2);
    });
    type("Sent");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    cleanup();
    // The browser lets go of the page's lock.
    await settle();
    await retryCopies("csrf");
    expect(saved()?.text).toBe("Sent");
    await send.release();
    await settle();
    // The send, landing after the save that kept its words, is refused.
    expect(page.writes()[0]?.status).toBe(409);
    expect(saved()?.text).toBe("Sent");
  });

  it("are never sent as well by a late landing, and send once sent again", async () => {
    await page.openWith([message(1)]);
    let calls = 0;
    page.api.on("POST", "/t/41/messages", () => (++calls === 1 ? unanswered() : written(2)));
    type("Sent");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(saved()?.text).toBe("Sent"), slow);
    const late = await fetch("/api/web/t/41/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(page.bodies()[0]),
    });
    expect(late.status).toBe(409);
    expect(saved()?.text).toBe("Sent");
    // Sent again, the same write states the draft's revision now, and ends it.
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.api.standing(key).live).toBe(false));
    expect(page.bodies().at(-1)?.request_id).toBe(firstWrite());
  });

  it("meet a newer draft, and send as a new write, when a resend finds they were saved and changed since", async () => {
    await page.openWith([message(1)]);
    let calls = 0;
    page.api.on("POST", "/t/41/messages", () => (++calls === 1 ? unanswered() : written(2)));
    type("Sent");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(saved()?.text).toBe("Sent"), slow);
    page.api.keepDraft(key, reply({ text: "From the phone" }));
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(2));
    expect(page.writes()[1]?.status).toBe(409);
    await screen.findByRole("button", { name: "Keep mine" }, slow);
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(3));
    await waitFor(() => expect(page.writes()[2]?.status).toBe(200));
    expect(page.bodies()[2]?.request_id).not.toBe(firstWrite());
  });

  it("go from the copy once the write is found to have landed, its answer lost and its resend unanswered", async () => {
    await page.openWith([message(1)]);
    let calls = 0;
    page.api.on("POST", "/t/41/messages", async (call) => {
      calls += 1;
      if (calls === 1) {
        // The write lands, ending the draft, and its answer is lost.
        page.api.keepDraft(key, undefined, (call.body as { request_id: string }).request_id);
        return unanswered();
      }
      return new Promise<never>(() => {});
    });
    type("Sent");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    await settle();
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(2));
    cleanup();
    // The browser lets go of the page's lock.
    await settle();
    await retryCopies("csrf");
    expect(copyNow(threadKey(41))).toBeUndefined();
    expect(saves()).toEqual([]);
  });
});

describe("a copy kept as its send went, whose draft a discard ended instead", () => {
  // The server held words at 1; the page changed them, began a send that
  // never landed and went; another device discarded the words at 1.
  const sentNowhere = () => {
    page.api.keepDraft(key, reply({ text: "Before" }));
    page.api.keepDraft(key, undefined);
    keepAs(threadKey(41), {
      base: 1,
      draft: reply({ text: "Never sent" }),
      at: 1,
      sent: reply({ text: "Never sent" }),
      sends: ["send-a"],
    });
  };

  it("offers the choice as the page opens, keeping the words", async () => {
    sentNowhere();
    await page.openWith([message(1)]);
    await screen.findByRole("button", { name: "Keep mine" }, slow);
    expect(textBox().value).toBe("Never sent");
    expect(copyNow(threadKey(41))?.draft.text).toBe("Never sent");
  });

  it("stays on the device through the retry, for the page to offer", async () => {
    sentNowhere();
    await retryCopies("csrf");
    expect(copyNow(threadKey(41))?.draft.text).toBe("Never sent");
    expect(saves()).toEqual([]);
  });
});

describe("words written while a discard is on its way", () => {
  it("stay as a draft of their own once the discard lands, saved at the revision it left", async () => {
    page.api.keepDraft(key, reply({ text: "Not needed", files: [upload("A")] }));
    page.api.on("POST", removal("A"), { body: {} });
    await page.openWith([message(1)]);
    const answer = held();
    page.api.on("POST", "/t/41/draft/discard", async () => {
      await answer.promise;
      return { body: page.api.keepDraft(key, undefined) };
    });
    discard();
    await waitFor(() => expect(textBox().value).toBe(""));
    type("Written meanwhile");
    await answer.release();
    await waitFor(() => expect(saved()?.text).toBe("Written meanwhile"), slow);
    expect(saves().at(-1)?.body).toMatchObject({ revision: 2 });
    expect(textBox().value).toBe("Written meanwhile");
    // The upload the discarded draft held goes.
    await waitFor(() => expect(page.api.callsTo("POST", removal("A"))).toHaveLength(1));
  });

  it("stay, to save later, when the discard gets no answer", async () => {
    page.api.keepDraft(key, reply({ text: "Not needed" }));
    await page.openWith([message(1)]);
    const answer = held();
    page.api.on("POST", "/t/41/draft/discard", async () => {
      await answer.promise;
      return failure("internal", "internal error");
    });
    discard();
    await waitFor(() => expect(textBox().value).toBe(""));
    type("Written meanwhile");
    await answer.release();
    await settle();
    expect(textBox().value).toBe("Written meanwhile");
    expect(copyNow(threadKey(41))?.draft.text).toBe("Written meanwhile");
    expect(saves()).toEqual([]);
  });

  it("leave the page empty when a read asked before the discard landed answers meanwhile", async () => {
    page.api.keepDraft(key, reply({ text: "Not needed" }));
    await page.openWith([message(1)]);
    const read = held();
    page.api.on("GET", "/t/41/draft", async () => {
      const then = { revision: 1, live: true, draft: reply({ text: "Not needed" }) };
      await read.promise;
      return { body: then };
    });
    const answer = held();
    page.api.on("POST", "/t/41/draft/discard", async () => {
      const ended = page.api.keepDraft(key, undefined);
      await answer.promise;
      return { body: ended };
    });
    refresh();
    await waitFor(() => expect(page.api.callsTo("GET", "/t/41/draft").length).toBeGreaterThan(1));
    discard();
    await waitFor(() => expect(page.api.standing(key).revision).toBe(2));
    await read.release();
    await settle();
    await answer.release();
    await settle();
    expect(textBox().value).toBe("");
    expect(saves()).toEqual([]);
  });

  it("save nothing while the discard is on its way, as the page waits or goes", async () => {
    page.api.keepDraft(key, reply({ text: "Not needed" }));
    await page.openWith([message(1)]);
    const answer = held();
    page.api.on("POST", "/t/41/draft/discard", async () => {
      await answer.promise;
      return { body: page.api.keepDraft(key, undefined) };
    });
    discard();
    await waitFor(() => expect(textBox().value).toBe(""));
    type("Written meanwhile");
    // Past the save's delay, and as the page goes, nothing saves.
    await act(() => new Promise<void>((resolve) => window.setTimeout(resolve, 1_200)));
    act(() => void window.dispatchEvent(new Event("pagehide")));
    cleanup();
    await settle();
    expect(saves()).toEqual([]);
    await answer.release();
    await waitFor(() => expect(saved()?.text).toBe("Written meanwhile"), slow);
    expect(saves().map((call) => call.body)).toMatchObject([{ revision: 2 }]);
  });

  it("never discard a draft written elsewhere that a save's refusal found meanwhile", async () => {
    await page.openWith([message(1)]);
    const save = held();
    page.api.on("POST", "/t/41/draft", async (call) => {
      await save.promise;
      const { revision, draft } = call.body as { revision: number; draft: ThreadDraft };
      return revision === page.api.standing(key).revision
        ? { body: page.api.keepDraft(key, draft) }
        : failure("conflict", "the draft changed since this revision: read it again", {
            field: "revision",
          });
    });
    type("Mine");
    await waitFor(() => expect(saves()).toHaveLength(1), slow);
    page.api.keepDraft(key, reply({ text: "From the phone" }));
    discard();
    await save.release();
    await waitFor(() => expect(textBox().value).toBe("From the phone"), slow);
    await settle();
    expect(saved()?.text).toBe("From the phone");
  });

  it("meet a draft written elsewhere after the discard, read before its answer", async () => {
    page.api.keepDraft(key, reply({ text: "Not needed" }));
    await page.openWith([message(1)]);
    const answer = held();
    page.api.on("POST", "/t/41/draft/discard", async () => {
      // The discard lands at 2, and the phone saves at 3, before the answer.
      const ended = page.api.keepDraft(key, undefined);
      page.api.keepDraft(key, reply({ text: "From the phone" }));
      await answer.promise;
      return { body: ended };
    });
    discard();
    await waitFor(() => expect(page.api.standing(key).revision).toBe(3));
    refresh();
    await waitFor(() => expect(page.api.callsTo("GET", "/t/41/draft").length).toBeGreaterThan(1));
    await settle();
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
    await answer.release();
    await waitFor(() => expect(textBox().value).toBe("From the phone"), slow);
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
  });
});

describe("a page gone while its send waited for a save on its way", () => {
  it("keeps its words apart from the copy another page kept since, once the save answers", async () => {
    await page.openWith([message(1)]);
    const answer = held();
    page.api.on("POST", "/t/41/draft", async (call) => {
      // The save commits at once; its answer is late.
      const { draft } = call.body as { draft: ThreadDraft };
      const standing = page.api.keepDraft(key, draft);
      await answer.promise;
      return { body: standing };
    });
    type("Saved first");
    await waitFor(() => expect(saves()).toHaveLength(1), slow);
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    type("Written after");
    cleanup();
    expect(copyNow(threadKey(41))?.draft.text).toBe("Written after");
    // Another page, open at 0 as well, keeps its words in its own place.
    const other = keepAs(
      threadKey(41),
      { base: 0, draft: reply({ text: "The other page's" }), at: Date.now() + 1 },
      { open: true },
    );
    await answer.release();
    await settle();
    expect(readCopy(threadKey(41), other)?.draft.text).toBe("The other page's");
    // The page went before its send could go, so it sent nothing, and its
    // words, saved without it, are the draft.
    await waitFor(() => expect(page.api.drafts.get(key)?.draft?.text).toBe("Written after"));
    expect(page.writes()).toEqual([]);
    expect(pageCopies(threadKey(41)).map(({ copy }) => copy.draft.text)).toEqual([
      "The other page's",
    ]);
  });
});

describe("Send while a discard is on its way", () => {
  it("is held until the discard lands, then ends the draft the discard left", async () => {
    page.api.keepDraft(key, reply({ text: "Not needed" }));
    await page.openWith([message(1)]);
    const answer = held();
    page.api.on("POST", "/t/41/draft/discard", async () => {
      await answer.promise;
      return { body: page.api.keepDraft(key, undefined) };
    });
    const sending = held();
    page.api.on("POST", "/t/41/messages", async () => {
      await sending.promise;
      return written(2);
    });
    discard();
    await waitFor(() => expect(textBox().value).toBe(""));
    type("Written meanwhile");
    const send = within(composer()).getByRole<HTMLButtonElement>("button", { name: "Send" });
    expect(send.disabled).toBe(true);
    // Send says why it waits.
    const hint = send.getAttribute("aria-describedby");
    expect(hint === null ? null : document.getElementById(hint)).not.toBeNull();
    fireEvent.click(send);
    await settle();
    expect(page.writes()).toEqual([]);
    await answer.release();
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({ draft_revision: 2 });
    // The tab closes before the send's answer; the retry finds the send
    // ended the draft, and the words never come back as a draft.
    cleanup();
    await sending.release();
    await retryCopies("csrf");
    expect(copyNow(threadKey(41))).toBeUndefined();
    expect(page.api.standing(key)).toEqual({ revision: 3, live: false });
  });
});

describe("a base in doubt", () => {
  // A draft route answering as the server does, holding the first save's
  // commit until let go, and saying how each save was answered.
  const lateFirstSave = () => {
    let calls = 0;
    let go: () => void = () => {};
    const gate = new Promise<void>((resolve) => (go = resolve));
    page.api.on("POST", "/t/41/draft", async (call) => {
      calls += 1;
      if (calls === 1) {
        await gate;
      }
      const { revision, draft } = call.body as { revision: number; draft: ThreadDraft };
      return revision === page.api.standing(key).revision
        ? { body: page.api.keepDraft(key, draft.text === "" ? undefined : draft) }
        : failure("conflict", "the draft changed since this revision: read it again", {
            field: "revision",
          });
    });
    return go;
  };

  it("is fenced before a send states it, after a save whose answer was lost", async () => {
    await page.openWith([message(1)]);
    page.api.on("POST", "/t/41/messages", written(2));
    let calls = 0;
    page.api.on("POST", "/t/41/draft", (call) => {
      const { revision, draft } = call.body as { revision: number; draft: ThreadDraft };
      if (revision !== page.api.standing(key).revision) {
        return failure("conflict", "the draft changed since this revision: read it again", {
          field: "revision",
        });
      }
      const standing = page.api.keepDraft(key, draft);
      // The first save lands; its answer is lost.
      return ++calls === 1 ? unanswered() : { body: standing };
    });
    type("Words");
    await waitFor(() => expect(saved()?.text).toBe("Words"), slow);
    await settle();
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({ draft_revision: 1 });
    await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 2, live: false }));
    await settle();
    expect(textBox().value).toBe("");
  });

  it("counts a fence whose answer was lost as the page's own save, once a resend finds it", async () => {
    await page.openWith([message(1)]);
    page.api.on("POST", "/t/41/messages", written(2));
    let calls = 0;
    page.api.on("POST", "/t/41/draft", (call) => {
      calls += 1;
      // The first save never reaches the server.
      if (calls === 1) {
        return unanswered();
      }
      const { revision, draft } = call.body as { revision: number; draft: ThreadDraft };
      if (revision !== page.api.standing(key).revision) {
        return failure("conflict", "the draft changed since this revision: read it again", {
          field: "revision",
        });
      }
      const standing = page.api.keepDraft(key, draft);
      // The fence the first send makes lands; its answer is lost.
      return calls === 2 ? unanswered() : { body: standing };
    });
    type("Word");
    await waitFor(() => expect(saves()).toHaveLength(1), slow);
    await settle();
    type("Words");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(saved()?.text).toBe("Words"));
    await settle();
    expect(page.writes()).toEqual([]);
    type("Words!");
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({ draft_revision: 1 });
    await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 2, live: false }));
    await settle();
    expect(textBox().value).toBe("");
  });

  it("leaves another page's newer draft the fence finds, sending without writing over it", async () => {
    await page.openWith([message(1)]);
    page.api.on("POST", "/t/41/messages", written(2));
    let calls = 0;
    page.api.on("POST", "/t/41/draft", (call) => {
      const { revision, draft } = call.body as { revision: number; draft: ThreadDraft };
      if (revision !== page.api.standing(key).revision) {
        return failure("conflict", "the draft changed since this revision: read it again", {
          field: "revision",
        });
      }
      const standing = page.api.keepDraft(key, draft);
      return ++calls === 1 ? unanswered() : { body: standing };
    });
    type("Words");
    await waitFor(() => expect(saved()?.text).toBe("Words"), slow);
    await settle();
    page.api.keepDraft(key, reply({ text: "From the phone" }));
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    await settle();
    expect(saved()?.text).toBe("From the phone");
  });

  it("is fenced before a send states it, after the keepalive save of a page that stayed", async () => {
    await page.openWith([message(1)]);
    page.api.on("POST", "/t/41/messages", written(2));
    type("Words");
    // The page is put away and kept, as a back-forward cache keeps it: its
    // keepalive save lands, and its answer is never read.
    act(() => void window.dispatchEvent(new Event("pagehide")));
    await waitFor(() => expect(saved()?.text).toBe("Words"));
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    expect(page.bodies()[0]).toMatchObject({ draft_revision: 1 });
    await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 2, live: false }));
    await settle();
    expect(textBox().value).toBe("");
  });

  it("never lets a keepalive save arriving after the fence land before the send", async () => {
    await page.openWith([message(1)]);
    const letGo = lateFirstSave();
    page.api.on("POST", "/t/41/messages", async () => {
      // The keepalive save arrives now, after the fence and before the send.
      letGo();
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      return written(2);
    });
    type("Words");
    act(() => void window.dispatchEvent(new Event("pagehide")));
    fireEvent.click(within(composer()).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(page.writes()).toHaveLength(1));
    await waitFor(() => expect(saves()[0]?.status).toBe(409));
    await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 2, live: false }));
    await settle();
    expect(saved()).toBeUndefined();
    expect(textBox().value).toBe("");
  });

  it("discards the page's own save that landed before the discard", async () => {
    await page.openWith([message(1)]);
    type("Words");
    act(() => void window.dispatchEvent(new Event("pagehide")));
    await waitFor(() => expect(saved()?.text).toBe("Words"));
    discard();
    await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 2, live: false }));
    await settle();
    expect(textBox().value).toBe("");
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
  });

  it("never lets a keepalive save arriving after the words were emptied bring them back", async () => {
    await page.openWith([message(1)]);
    const letGo = lateFirstSave();
    type("Words");
    act(() => void window.dispatchEvent(new Event("pagehide")));
    type("");
    // The empty draft saves, moving the key on, though no draft was live.
    await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 1, live: false }), slow);
    letGo();
    await waitFor(() => expect(saves()[0]?.status).toBe(409));
    await settle();
    expect(saved()).toBeUndefined();
  });

  describe("words cleared, and the page left before its first save was answered", () => {
    // leaveCleared types the words, lets their first save start, clears them,
    // and leaves before the empty save or the copy follows, as a page that
    // navigates away does.
    const leaveCleared = async () => {
      await page.openWith([message(1)]);
      type("Words");
      await waitFor(() => expect(saves()).toHaveLength(1), slow);
      type("");
      cleanup();
      expect(copyNow(threadKey(41))?.draft.text).toBe("");
    };
    // reopened says what the page shows when the thread opens again.
    const reopened = async () => {
      cleanup();
      await page.openWith([message(1)]);
      await settle();
      return [textBox().value, screen.queryByRole("button", { name: "Keep mine" })];
    };
    // firstSave answers draft saves as the server does, but for the first,
    // which commits when let go and answers as answer says.
    const firstSave = (answer: "answered" | "lost" | "lost before it lands") => {
      let calls = 0;
      let go: () => void = () => {};
      const gate = new Promise<void>((resolve) => (go = resolve));
      const commit = (call: { body: unknown }) => {
        const { revision, draft } = call.body as { revision: number; draft: ThreadDraft };
        return revision === page.api.standing(key).revision
          ? { body: page.api.keepDraft(key, draft.text === "" ? undefined : draft) }
          : failure("conflict", "the draft changed since this revision: read it again", {
              field: "revision",
            });
      };
      page.api.on("POST", "/t/41/draft", async (call) => {
        calls += 1;
        if (calls !== 1) {
          return commit(call);
        }
        if (answer === "lost before it lands") {
          void gate.then(() => commit(call));
          return unanswered();
        }
        await gate;
        const reply = commit(call);
        return answer === "lost" ? unanswered() : reply;
      });
      return go;
    };

    for (const answer of ["answered", "lost"] as const) {
      it(`end the draft the first save made, its answer ${answer}`, async () => {
        const letGo = firstSave(answer);
        await leaveCleared();
        letGo();
        await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 2, live: false }));
        await waitFor(() => expect(copyNow(threadKey(41))).toBeUndefined());
        expect(await reopened()).toEqual(["", null]);
      });
    }

    it("end the draft the first save made as the page reopens, when the save without it failed", async () => {
      const letGo = firstSave("lost");
      await leaveCleared();
      // The save the page leaves behind gets no answer either.
      page.api.on("POST", "/t/41/draft", failure("internal", "internal error"));
      letGo();
      await waitFor(() => expect(saves()).toHaveLength(2));
      expect(page.api.standing(key)).toEqual({ revision: 1, live: true });
      page.api.on("POST", "/t/41/draft", (call) => {
        const { revision } = call.body as { revision: number };
        return revision === page.api.standing(key).revision
          ? { body: page.api.keepDraft(key, undefined) }
          : failure("conflict", "the draft changed since this revision: read it again", {
              field: "revision",
            });
      });
      expect(await reopened()).toEqual(["", null]);
      await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 2, live: false }));
    });

    it("move the key on, so the first save landing after the empty end is refused", async () => {
      const letGo = firstSave("lost before it lands");
      await leaveCleared();
      await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 1, live: false }));
      letGo();
      await settle();
      expect(page.api.standing(key)).toEqual({ revision: 1, live: false });
      await waitFor(() => expect(copyNow(threadKey(41))).toBeUndefined());
      expect(await reopened()).toEqual(["", null]);
    });
  });

  it("never lets a keepalive save arriving after a discard bring the words back", async () => {
    await page.openWith([message(1)]);
    const letGo = lateFirstSave();
    type("Words");
    act(() => void window.dispatchEvent(new Event("pagehide")));
    discard();
    // The discard ends the draft that was never saved, moving the key on.
    await waitFor(() => expect(page.api.standing(key)).toEqual({ revision: 1, live: false }));
    letGo();
    await waitFor(() => expect(saves()[0]?.status).toBe(409));
    await settle();
    expect(saved()).toBeUndefined();
    expect(textBox().value).toBe("");
  });
});
