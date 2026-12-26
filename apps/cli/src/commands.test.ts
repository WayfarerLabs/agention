import type {
  Message,
  SessionsPage,
  ThreadGetResult,
  ThreadPage,
  WriteResult,
} from "@wayfarerlabs/agention-api";
import { linkSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import packageJson from "../package.json" with { type: "json" };
import { operationPath } from "./api-command.ts";
import { CliHarness, until } from "./test-harness.ts";

let harness: CliHarness;

beforeEach(async () => {
  harness = await new CliHarness().begin();
});

afterEach(async () => {
  await harness.close();
});

const ask = {
  question: "Which region?",
  suggestions: [{ label: "Frankfurt" }, { label: "Dublin", description: "Cheaper" }],
};

const isWrite = (request: Request) =>
  request.method === "POST" && /\/(messages|threads)$/.test(new URL(request.url).pathname);

describe("reading", () => {
  it("lists sessions and threads as the API answers them", async () => {
    const thread = await harness.agentStarts({ asks: [ask] });
    const { agents } = await harness.ok<SessionsPage>(["sessions"]);
    expect(agents.map(({ agent }) => agent)).toContain("builder");
    const { threads } = await harness.ok<ThreadPage>(["threads", "--status", "open"]);
    expect(threads.map(({ id }) => id)).toEqual([thread]);
  });

  it("passes each filter on, one that repeats with every value", async () => {
    const asked: string[] = [];
    harness.beforeRequest = (request) => void asked.push(new URL(request.url).search);
    await harness.ok([
      ...["threads", "--session", "builder/main", "--session", "builder/other"],
      ...["--agent", "builder", "--unread", "--search", "a b", "--limit", "3"],
    ]);
    expect([...new URLSearchParams(asked[0])]).toEqual([
      ["agent", "builder"],
      ["session", "builder/main"],
      ["session", "builder/other"],
      ["unread", "true"],
      ["search", "a b"],
      ["limit", "3"],
    ]);
  });

  it("says how to go on when a list or a thread is longer than its page", async () => {
    const thread = await harness.agentStarts({ text: "One." });
    await harness.agentSends(thread, { text: "Two." });
    await harness.agentStarts({ text: "Another." });
    const { next } = await harness.ok<ThreadPage>(["threads", "--limit", "1"]);
    const list = await harness.cli(["threads", "--limit", "1"]);
    expect(list.stdout).toContain(`--cursor ${next}`);
    const rest = await harness.ok<ThreadPage>(["threads", "--cursor", String(next)]);
    expect(rest.threads).toHaveLength(1);
    const shown = await harness.cli(["thread", String(thread), "--limit", "1"]);
    expect(shown.stdout).toContain("--after 1");
    const after = await harness.ok<ThreadGetResult>(["thread", `#${thread}`, "--after", "1"]);
    expect(after.messages.map(({ seq }) => seq)).toEqual([2]);
  });

  it("numbers suggested answers as the API and --pick do", async () => {
    const thread = await harness.agentStarts({ asks: [ask] });
    const { stdout } = await harness.cli(["thread", String(thread)]);
    expect(stdout).toMatch(/0\. Frankfurt/);
    expect(stdout).toMatch(/1\. Dublin/);
  });

  it("prints every ask's type, a decision's too", async () => {
    const thread = await harness.agentStarts({ asks: [ask, { ...ask, type: "merge" }] });
    const { stdout } = await harness.cli(["thread", String(thread)]);
    expect(stdout).toMatch(/Ask 1 \([^)]*\bdecision\b/);
    expect(stdout).toMatch(/Ask 2 \([^)]*\bmerge\b/);
  });
});

describe("writing", () => {
  it("answers an ask with a pick and words, read from standard input", async () => {
    const thread = await harness.agentStarts({ asks: [ask] });
    const { seq } = await harness.ok<WriteResult>(
      ["answer", String(thread), "--ask", "1", "--pick", "1", "--text", "-", "--seen-through", "1"],
      { stdin: "Until May.\n" },
    );
    const { messages, thread: after } = await harness.asOperator(thread);
    expect(after.status).toBe("answered");
    expect(messages.find((each) => each.seq === seq)).toMatchObject({
      method: "api_key",
      answers: [{ ask: 1, declined: false, picks: [1], text: "Until May." }],
    });
  });

  it("declines an ask", async () => {
    const thread = await harness.agentStarts({ asks: [ask] });
    await harness.ok(["decline", String(thread), "--ask", "1", "--seen-through", "1"]);
    const { messages } = await harness.asOperator(thread);
    expect(messages[1]).toMatchObject({ answers: [{ ask: 1, declined: true }] });
  });

  it("starts a thread and sends a message, each with files", async () => {
    const log = path.join(harness.directory, "build.log");
    const notes = path.join(harness.directory, "notes.md");
    writeFileSync(log, "failed\n");
    writeFileSync(notes, "# Notes\n");
    const started = await harness.ok<WriteResult>([
      ...["start", "builder/main", "--title", "Look at this", "--text", "Two files."],
      ...["--attach", log, "--attach", notes],
    ]);
    const id = String(started.thread_id);
    await harness.ok(["send", id, "--seen-through", "1", "--attach", log]);
    const { messages } = await harness.asOperator(started.thread_id);
    const names = (message: Message | undefined) => message?.attachments?.map(({ name }) => name);
    expect(messages.map(names)).toEqual([["build.log", "notes.md"], ["build.log"]]);
  });

  it("uploads nothing when one of the files cannot be attached", async () => {
    const log = path.join(harness.directory, "build.log");
    writeFileSync(log, "failed\n");
    const requests: string[] = [];
    harness.beforeRequest = (request) => void requests.push(request.url);
    const ran = await harness.cli([
      ...["start", "builder/main", "--title", "Look"],
      ...["--attach", log, "--attach", harness.directory],
    ]);
    expect(ran).toMatchObject({ code: 1, stdout: "" });
    expect(requests).toEqual([]);
  });

  it("attaches no key of Agention's, by whatever name", async () => {
    const keys = path.join(harness.directory, ".config", "agention", "server");
    mkdirSync(keys, { recursive: true });
    const sessionKey = path.join(keys, "key.pem");
    writeFileSync(sessionKey, "secret");
    const link = path.join(harness.directory, "innocent.txt");
    symlinkSync(sessionKey, link);
    const own = path.join(harness.directory, "private");
    mkdirSync(own, { mode: 0o700 });
    const apiKey = path.join(own, "key");
    writeFileSync(apiKey, harness.secret, { mode: 0o600 });
    const hardLink = path.join(harness.directory, "copy.txt");
    linkSync(apiKey, hardLink);
    const requests: string[] = [];
    harness.beforeRequest = (request) => void requests.push(request.url);
    const settings = path.join(harness.directory, "tool.env");
    writeFileSync(settings, `URL=https://a.example\nKEY=${harness.secret}\n`);
    for (const file of [sessionKey, link, apiKey, hardLink, settings]) {
      const ran = await harness.cli(["start", "builder/main", "--title", "A", "--attach", file]);
      expect(ran).toMatchObject({ code: 1, stdout: "" });
    }
    expect(requests).toEqual([]);
  });

  it("marks a thread read and archives it only as far as it is told", async () => {
    const thread = await harness.agentStarts({ text: "One." });
    await harness.agentSends(thread, { text: "Two." });
    const id = String(thread);
    await harness.ok(["read", id, "--through", "1"]);
    expect((await harness.asOperator(thread)).thread).toMatchObject({ read_through: 1, unread: 1 });
    await harness.ok(["archive", id, "--through", "2"]);
    expect((await harness.asOperator(thread)).thread.archived).toBe(true);
    expect((await harness.cli(["read", id])).code).toBe(2);
  });

  it("shows what a stale write missed, and writes nothing", async () => {
    const thread = await harness.agentStarts({ asks: [ask] });
    await harness.agentSends(thread, { text: "Dublin is full." });
    const ran = await harness.cli([
      ...["answer", String(thread), "--ask", "1", "--pick", "1", "--seen-through", "1"],
    ]);
    expect(ran).toMatchObject({ code: 1, stdout: "" });
    expect(ran.stderr).toContain("Dublin is full.");
    expect((await harness.asOperator(thread)).thread.last_seq).toBe(2);
  });
});

describe("a write whose answer is lost", () => {
  // losesOneAnswer has the server make the next write and a proxy answer in
  // its place.
  function losesOneAnswer(): () => number {
    let writes = 0;
    harness.beforeRequest = async (request) => {
      if (!isWrite(request)) {
        return undefined;
      }
      writes++;
      if (writes > 1) {
        return undefined;
      }
      const url = new URL(request.url);
      const made = await harness.server.operator(
        harness.secret,
        "POST",
        url.pathname.slice("/api".length),
        await request.json(),
      );
      expect(made.status).toBe(200);
      return new Response("Bad gateway", { status: 502 });
    };
    return () => writes;
  }

  const printedId = (stderr: string) => /--request-id (\S+?),/.exec(stderr)?.[1] as string;

  it("is not repeated by itself, and lands once when repeated with the id printed", async () => {
    const thread = await harness.agentStarts({ asks: [ask] });
    const writes = losesOneAnswer();
    const args = ["answer", String(thread), "--ask", "1", "--pick", "0", "--seen-through", "1"];
    const lost = await harness.cli(args);
    expect(lost).toMatchObject({ code: 1, stdout: "" });
    expect(writes()).toBe(1);
    expect(await harness.ok([...args, "--request-id", printedId(lost.stderr)])).toEqual({
      thread_id: thread,
      seq: 2,
    });
    expect((await harness.asOperator(thread)).thread.last_seq).toBe(2);
  });

  it("with a file, says when repeated that the id was already used", async () => {
    const thread = await harness.agentStarts({ text: "Logs?" });
    const log = path.join(harness.directory, "build.log");
    writeFileSync(log, "failed\n");
    losesOneAnswer();
    const args = ["send", String(thread), "--seen-through", "1", "--attach", log];
    const id = printedId((await harness.cli(args)).stderr);
    const repeated = await harness.cli([...args, "--request-id", id]);
    expect(repeated).toMatchObject({ code: 1, stdout: "" });
    expect(repeated.stderr).toContain("request_id_conflict");
    expect(repeated.stderr).toContain(id);
    expect((await harness.asOperator(thread)).thread.last_seq).toBe(2);
  });

  const send = (thread: number) => [
    ...["send", String(thread), "--text", "Hello.", "--seen-through", "1"],
  ];

  it("because it was interrupted, prints the id", async () => {
    const thread = await harness.agentStarts({ text: "One." });
    let release = () => {};
    const held = new Promise<undefined>((resolve) => (release = () => resolve(undefined)));
    let reached = false;
    harness.beforeRequest = () => {
      reached = true;
      return held;
    };
    const sending = harness.running(send(thread));
    await until(() => reached);
    sending.interrupt();
    const ran = await sending.ended;
    release();
    expect(ran.code).toBe(1);
    expect(printedId(ran.stderr)).toMatch(/^cli-/);
  });

  it.each(["ENOSPC", "EPIPE"])("because printing it fails with %s, prints the id", async (code) => {
    const thread = await harness.agentStarts({ text: "One." });
    const args = [...send(thread), "--request-id", "mine"];
    const ran = await harness.cli(args, { unwritable: code });
    expect(ran.code).toBe(1);
    expect(ran.stderr).toContain("mine");
    expect((await harness.asOperator(thread)).thread.last_seq).toBe(2);
  });

  it("is told from one that never reached the server, or was refused", async () => {
    const thread = await harness.agentStarts({ text: "One." });
    const away = await harness.cli(send(thread), {
      environment: { AGENTION_CONNECT: "127.0.0.1:9" },
    });
    const refused = await harness.cli([
      ...["send", "999", "--text", "Hello.", "--seen-through", "1"],
    ]);
    for (const ran of [away, refused]) {
      expect(ran.code).toBe(1);
      expect(ran.stderr).not.toContain("cli-");
    }
  });
});

describe("api", () => {
  it("calls an operation with its query, and with a body from each place", async () => {
    const thread = await harness.agentStarts({ text: "One." });
    expect(await harness.ok(["api", "GET", "/threads?unread=true"])).toMatchObject({ total: 1 });
    const file = path.join(harness.directory, "body.json");
    writeFileSync(file, '{"through":1}');
    const to = `/api/t/${thread}/read`;
    for (const [data, stdin] of [['{"through":1}'], [`@${file}`], ["-", '{"through":1}']]) {
      const args = ["api", "post", to, "--data", data as string];
      expect(await harness.ok(args, stdin === undefined ? {} : { stdin })).toHaveProperty(
        "participants",
      );
    }
  });

  it("passes on a refusal of an operation no key may call", async () => {
    const ran = await harness.cli(["api", "GET", "/keys"]);
    expect(ran).toMatchObject({ code: 1, stdout: "" });
    expect(ran.stderr).toContain("insufficient_scope");
  });

  it.each([
    ["/threads?status=open", "/threads?status=open"],
    ["/api/threads", "/threads"],
    ["/t/1/messages/2/files/a%20b", "/t/1/messages/2/files/a%20b"],
    ["/threads?search=../x", "/threads?search=../x"],
  ])("takes the path %s", (given, sent) => {
    expect(operationPath(given)).toBe(sent);
  });

  it.each([
    "threads",
    "https://elsewhere.example/api/threads",
    "/../docs/api/",
    "/%2e%2e/docs",
    "/t/..%2F..%2F",
    "/./threads",
    "/\\..\\docs",
    "/web/session",
    "/api/web/session",
    "/%77eb/session",
    "/web",
    "/we\tb/session",
    "/%",
    "/",
    "/api",
    "/api/",
    "/api?x=1",
    "/web%2F1",
    "/%2F/web/1",
    "/WEB%5C1",
    "/%5C/web/1",
    "/api//web/session",
    "/t/1/..#",
    "/threads#top",
    "/web ",
    "/.. ",
    "/t/1/.\t./2",
    "/threads\n",
  ])("refuses the path %j", (given) => {
    expect(() => operationPath(given)).toThrow();
  });
});

describe("a command line", () => {
  it.each([
    ["no command", []],
    ["an unknown command", ["constructor"]],
    ["an unknown option", ["threads", "--verbose"]],
    ["a missing argument", ["thread"]],
    ["an extra argument", ["thread", "1", "2"]],
    ["an id that is no number", ["thread", "one"]],
    ["a session without its agent", ["start", "main", "--title", "A"]],
    ["an answer that says nothing", ["answer", "1", "--ask", "1", "--seen-through", "1"]],
    ["a send without what was seen", ["send", "1", "--text", "Hello"]],
    [
      "two texts from standard input",
      ["start", "a/b", "--title", "A", "--text", "-", "--detail", "-"],
    ],
    ["a start that says nothing", ["start", "a/b", "--title", "A"]],
    ["a send that says nothing", ["send", "1", "--seen-through", "1"]],
    ["a detail without its text", ["send", "1", "--seen-through", "1", "--detail", "More"]],
    ["an empty text", ["send", "1", "--seen-through", "1", "--text", ""]],
    [
      "a request id the API does not take",
      ["send", "1", "--seen-through", "1", "--text", "-", "--request-id", "a b"],
    ],
    ["an unknown status", ["threads", "--status", "closed"]],
    ["a limit past the API's", ["threads", "--limit", "101"]],
    ["an empty output", ["download", "1", "1", "a.txt", "--output", ""]],
    ["no acknowledgment", ["ack"]],
    ["more acknowledgments than the API takes", ["ack", Array(101).fill("1:1").join(",")]],
    ["an ask numbered 0", ["decline", "1", "--ask", "0", "--seen-through", "1"]],
    ["a pick past the last", ["answer", "1", "--ask", "1", "--pick", "10", "--seen-through", "1"]],
    ["an empty cursor", ["threads", "--cursor", ""]],
    ["a file under no name", ["api", "POST", "/threads", "--data", "@"]],
    ["a download from message 0", ["download", "1", "0", "a.txt", "--output", "-"]],
    ["a download of no file's name", ["download", "1", "1", "..", "--output", "-"]],
    [
      "too many files",
      [
        "send",
        "1",
        "--seen-through",
        "1",
        ...Array.from({ length: 11 }, (_, n) => `--attach=${n}`),
      ],
    ],
    [
      "two files of one name",
      [
        ...["send", "1", "--seen-through", "1"],
        ...["--attach", "a/caf\u00e9.log", "--attach", "b/cafe\u0301.log"],
      ],
    ],
    ["a method the API does not use", ["api", "DELETE", "/threads"]],
    ["a body that is not JSON", ["api", "POST", "/threads", "--data", "{"]],
  ])("with %s is a usage error that sends nothing", async (_, args) => {
    let requests = 0;
    harness.beforeRequest = () => void requests++;
    const ran = await harness.cli(args);
    expect(ran).toMatchObject({ code: 2, stdout: "" });
    expect(ran.stderr).not.toBe("");
    expect(requests).toBe(0);
  });

  it("tells its mistakes before it reads standard input", async () => {
    let read = false;
    const stdin = () => {
      read = true;
      return "Hello.";
    };
    for (const args of [
      ["answer", "1", "--ask", "0", "--seen-through", "1", "--text", "-"],
      ["send", "1", "--seen-through", "1", "--text", "-", "--detail", ""],
      ["send", "1", "--seen-through", "1", "--text", "-", "--attach", "a", "--attach", "b/a"],
    ]) {
      expect(await harness.cli(args, { stdin })).toMatchObject({ code: 2, stdout: "" });
    }
    expect(read).toBe(false);
  });

  it("prints a command's help without settings", async () => {
    for (const name of ["threads", "wait", "api"]) {
      const ran = await harness.cli([name, "--help"], {
        environment: { AGENTION_URL: undefined, AGENTION_API_KEY: undefined },
      });
      expect(ran).toMatchObject({ code: 0, stderr: "" });
      expect(ran.stdout).not.toBe("");
      expect(await harness.cli(["--help", name])).toEqual(ran);
    }
    expect((await harness.cli(["--help", "nothing"])).code).toBe(2);
  });
});

describe("a server older than the client", () => {
  it("is refused, saying which side to update", async () => {
    harness.beforeRequest = () =>
      Response.json({ threads: [] }, { headers: { "Agention-API": "10" } });
    const ran = await harness.cli(["threads"]);
    expect(ran).toMatchObject({ code: 1, stdout: "" });
    expect(ran.stderr).toContain(packageJson.version);
  });
});

describe("the API key", () => {
  const noKey = { AGENTION_API_KEY: undefined };

  function keyFile(mode: { directory?: number; file?: number } = {}): string {
    const directory = path.join(harness.directory, "private");
    mkdirSync(directory, { mode: mode.directory ?? 0o700 });
    const file = path.join(directory, "key");
    writeFileSync(file, `${harness.secret}\n`, { mode: mode.file ?? 0o600 });
    return file;
  }

  it("is read from a private file", async () => {
    const environment = { ...noKey, AGENTION_API_KEY_FILE: keyFile() };
    expect((await harness.cli(["threads"], { environment })).code).toBe(0);
  });

  it.each([
    ["a file others can read", () => ({ AGENTION_API_KEY_FILE: keyFile({ file: 0o644 }) })],
    [
      "a directory others can open",
      () => ({ AGENTION_API_KEY_FILE: keyFile({ directory: 0o755 }) }),
    ],
    ["a file that is not there", () => ({ AGENTION_API_KEY_FILE: "/nonexistent/key" })],
    [
      "a file too large to be a key",
      () => {
        const file = keyFile();
        writeFileSync(file, `${harness.secret}${" ".repeat(5000)}`);
        return { AGENTION_API_KEY_FILE: file };
      },
    ],
    ["neither variable", () => ({})],
    [
      "both variables",
      () => ({ AGENTION_API_KEY: harness.secret, AGENTION_API_KEY_FILE: keyFile() }),
    ],
    ["something that is no key", () => ({ AGENTION_API_KEY: `${harness.secret}x` })],
    ["a file variable holding the key itself", () => ({ AGENTION_API_KEY_FILE: harness.secret })],
    [
      "an address holding the key",
      () => ({ AGENTION_API_KEY: harness.secret, AGENTION_URL: `https://${harness.secret}/` }),
    ],
  ])("from %s is refused before anything is sent, and never printed", async (_, given) => {
    let requests = 0;
    harness.beforeRequest = () => void requests++;
    const ran = await harness.cli(["threads"], { environment: { ...noKey, ...given() } });
    expect(ran).toMatchObject({ code: 1, stdout: "" });
    expect(ran.stderr).not.toContain(harness.secret);
    expect(requests).toBe(0);
  });

  it("is never printed when the server refuses it or cannot be reached", async () => {
    await harness.revokeKey();
    const refused = await harness.cli(["threads"]);
    const away = await harness.cli(["threads"], {
      environment: {
        AGENTION_CONNECT: "127.0.0.1:9",
      },
    });
    for (const ran of [refused, away]) {
      expect(ran).toMatchObject({ code: 1, stdout: "" });
      expect(ran.stderr).not.toContain(harness.secret);
    }
  });
});

describe("text from the server", () => {
  const hostile = "\u001b]0;owned\u0007 \u009b31m \u202egnp.exe \u200bhidden\u00ad\u{e0041}";
  // What a terminal would act on, or hide.
  const acting = /[\p{Cc}\u202e\u200b\u00ad\u{e0041}]/u;

  it("reaches the terminal with nothing it would act on", async () => {
    const thread = await harness.agentStarts({ text: hostile, detail: `${hostile}\n${hostile}` });
    for (const args of [["thread", String(thread)], ["wait"]]) {
      const { stdout } = await harness.cli(args);
      expect(stdout).toContain("owned");
      expect(stdout.replaceAll("\n", "")).not.toMatch(acting);
    }
  });

  it("is the same value in JSON, which writes none of it raw", async () => {
    const thread = await harness.agentStarts({ text: `${hostile}\u007f` });
    const { stdout } = await harness.cli(["thread", String(thread), "--json"]);
    expect(stdout.trimEnd()).not.toMatch(acting);
    expect((JSON.parse(stdout) as ThreadGetResult).messages[0]?.text).toBe(`${hostile}\u007f`);
  });
});
