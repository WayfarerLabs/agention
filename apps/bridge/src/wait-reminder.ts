import type { WriteStatus } from "@wayfarerlabs/agention-api";

// The most a wait reminder takes, in bytes of UTF-8 text, which the size every
// tool declares counts beside the answer's capped JSON (tools.ts toolMeta):
// its words, and the wait command with the longest names a session can have.
export const maxWaitReminderBytes = 500;

// waitReminder tells the agent, at the moments it is likeliest to end its turn
// with nothing waiting, that it needs a wait running, which the bridge cannot
// see. A wait started without acknowledging a message the agent has handled,
// such as one it learned of from a stale refusal, ends at once with it. The
// command comes last, so it copies whole.
export function waitReminder(command: string): string {
  return (
    "Answers wake you only while this command runs in the background. If it is not running, " +
    "start it before you end your turn, adding --ack THREAD:SEQ for what you have already " +
    "handled, which otherwise ends it at once. If you cannot run it, keep calling message_wait: " +
    command
  );
}

// writeNeedsWait says whether a write or a status update leaves the agent
// something to wait for: it reports idle, or asks, unless it also reports that
// the session stopped. An earlier report of stopped says nothing of an ask
// made since.
export function writeNeedsWait(
  input: WriteStatus & { asks?: readonly unknown[] | undefined },
): boolean {
  return input.state === "idle" || (input.state !== "stopped" && (input.asks?.length ?? 0) > 0);
}
