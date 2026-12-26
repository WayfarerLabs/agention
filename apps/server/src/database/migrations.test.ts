import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { migrations } from "./migrations.ts";

// The SHA-256 of every migration, in order. An operator's database ran each
// one as a release shipped it, so changing one would leave that database
// unlike a new one: a schema change is a new migration. Every migration is
// frozen, released or not, so none can reach a release unfrozen: a change that
// adds a migration adds its hash here, and one that edits a migration no
// release has shipped yet updates its hash with it.
const frozen = [
  // 1, the first schema.
  "f9b61056f8a1369831725f57006632e262c2192c83611bfc1179f7e6cccc75c4",
  // 2, the session status log.
  "600b158072dc5e03dc9a0464667439694d13f59a86f3959db67f56c561796804",
  // 3, session groups.
  "8372811d0732312937988851d44b200dd3ca27b6e9d1077a96021d595395d34f",
  // 4, voice settings.
  "652c9ccd78799758a2e6a52829d49d0fd0565a25e2b42181ab44e5cb2219e55c",
  // 5, uploaded files.
  "863fc3b963e757568831d85aca8f91f37adae21bc3c1abf0a45951410562fa2e",
  // 6, API keys.
  "218c1f48f752ead9bf86b7d31c82eeafd8a8498f70ac98ba70a57cae61bbc5de",
  // 7, message positions.
  "00ee3ad5db44b38f532362f9ba4aa10c0e653871fe186c51d0de6d1e80650050",
  // 8, inferred session updates.
  "25c3c21b1c1e7aca5a5c42c10e97df84fb6bef573e74bd09bc1e02afe90ba754",
  // 9, group colors and order, and tags of their own.
  "c2f5bcfd9cacfcbbb7f23688a119ed71244d4071fd77f4dcddb836329465be63",
  // 10, the pull requests and branches messages name.
  "5325889655de911ccfa4b4710b209e88db1a1930bf215eb08e9e314f13486a61",
  // 11, the audit log, and the instance's and browser sessions' ids.
  "c24c677d50056cafeead80814df0accad3840019ec7612366ddf475313064eac",
  // 12, saved views.
  "78e043925788d4ab1a76dedca1123a2d05251e206eaf3e30b8532749bee4ac51",
  // 13, notifications: saved views that notify, the starting view, devices,
  // the notified mark and the push key.
  "6134294d0cb9659e8681219e44023e5de4baf275e9eb32c7cc71e05d1d66c345",
  // 14, messages that settle their thread.
  "d185ca9425557a32af92c492a90b51a4bd7ca93d7abd2718b7861f8acc460994",
  // 15, the method each message was written with.
  "e04c76c16d9d8a0f9dec71a55e7472f55a5a7b6df3fc264dec68f26afb32667c",
  // 16, the API version each session's bridge last stated, where in its status
  // log one was last refused, and the approved registrations' index.
  "c3ee474873a7ff3fb6de4ae469ede55e09f6295a405c9bd68f504220f3946d60",
  // 17, the operator's drafts.
  "a2dc74976c1b9733c280253986b27b5fd3009f87c5c2de6492f497fd63e38694",
  // 18, reading the audit log: its read indexes and each sink's delivery.
  "a8f231fdff104b692ae6e73de318afb2db24f63c133c5abb78d1a4c58e0e7a13",
  // 19, test messages: a session's test actor, test threads and the scheduled
  // test messages.
  "c5f5374883dead0ae1398398457193dea18f813fe009e5002f1f49274971b12a",
  // 20, whether each device's service worker closes notifications.
  "c52b60799f6e205328923b6680b225d48a3491af910a7ec62fd57044e03bfaaf",
  // 21, the OTLP audit sink and each sink's failure class and status.
  "55f816ae012d8c1cd6f4d3624e69532f232fac89602d5342aa520d4058bdf584",
  // 22, the one event a destination refused, which agention audit skip-event
  // moves a paused sink past.
  "39da7041ec5ce980a789c792315147392c32602f13ac8f6f01c4f30ae65ed6e5",
  // 23, the audit log's retention saved in Settings, and its warning's record.
  "080ff1f451431a0aefd88886d4404ed2677d0e57d6ecfdc9941f9c7c28ab10b3",
  // 24, the operator's snooze on a thread, and the count of the wakes that
  // notified of it.
  "039c8d4fac7115155849f850b5df12a77582d787cbce3ef0b4b557acc9ab364b",
  // 25, where each API key's wait starts and what it has acknowledged.
  "c4d9a9342f00f489afde3df19eb76f1dfb2e642eadb13ca4c8913c968a3f8f01",
  // 26, what an ask wants of its audience.
  "a68a0cd70bea6abfd6d221d4b274f810deb11ad712ec03e4fc3e8c847584a5d1",
];

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

it("keeps every migration as its hash froze it", () => {
  expect(
    migrations.map(sha256),
    "the migrations differ from their frozen hashes in migrations.test.ts: add a new migration's " +
      "hash to frozen; for a changed migration, if a release has shipped it, restore it and add a " +
      "new migration instead, and if none has, update its hash",
  ).toEqual(frozen);
});
