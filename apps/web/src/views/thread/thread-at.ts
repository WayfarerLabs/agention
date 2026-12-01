import type { AskRead, Message } from "@wayfarerlabs/agention-api";

// threadAt gives a thread's messages as they read when point was its latest:
// those at or before it, with what later messages change worked out again by
// the two rules every read of a thread comes from. A message is live at the
// point while no message at or before it replaces it; an ask is open at the
// point while its message is live then and no message live then answers or
// withdraws it, its answer or withdrawal read from that message's own. Nothing
// else in a message changes once it is written.
//
// Every message that acts on another follows it, so the rules are exact when
// messages run unbroken from the page's first through the thread's latest:
// then whatever acts on a message given is given too. An answer to an ask on
// a message before them is live at the point when it is live now, or when a
// message given after the point replaces the ask's message.
export function threadAt(messages: readonly Message[], point: number): Message[] {
  const replacer = new Map<number, number>();
  for (const message of messages) {
    if (message.replaces !== undefined) {
      replacer.set(message.replaces, message.seq);
    }
  }
  const at = messages.filter((message) => message.seq <= point);
  // liveAt says whether a message was live at the point, by its sequence.
  const liveAt = (seq: number, liveNow: boolean): boolean => {
    const by = replacer.get(seq);
    return by === undefined ? liveNow : by > point;
  };
  // The live answer or withdrawal each ask had at the point, by ask number.
  const answers = new Map<number, NonNullable<AskRead["answer"]>>();
  const withdrawals = new Map<number, NonNullable<AskRead["withdrawal"]>>();
  for (const message of at) {
    if (!liveAt(message.seq, message.live)) {
      continue;
    }
    for (const { ask, declined, picks, labels, text } of message.answers ?? []) {
      answers.set(ask, {
        seq: message.seq,
        declined,
        ...(picks === undefined ? {} : { picks }),
        ...(labels === undefined ? {} : { labels }),
        ...(text === undefined ? {} : { text }),
      });
    }
    for (const { ask, reason } of message.withdrawals ?? []) {
      withdrawals.set(ask, { seq: message.seq, reason });
    }
  }
  return at.map((message) => {
    const live = liveAt(message.seq, message.live);
    const { replaced_by: _, asks, answers: answered, ...rest } = message;
    const replacedBy = replacer.get(message.seq);
    return {
      ...rest,
      live,
      ...(live || replacedBy === undefined ? {} : { replaced_by: replacedBy }),
      ...(asks === undefined
        ? {}
        : {
            asks: asks.map((ask) => {
              const { answer: __, withdrawal: ___, ...base } = ask;
              const answer = answers.get(ask.number);
              const withdrawal = withdrawals.get(ask.number);
              return {
                ...base,
                open: live && answer === undefined && withdrawal === undefined,
                ...(answer === undefined ? {} : { answer }),
                ...(withdrawal === undefined ? {} : { withdrawal }),
              };
            }),
          }),
      ...(answered === undefined
        ? {}
        : {
            answers: answered.map((answer) => ({
              ...answer,
              ask_live: liveAt(answer.ask_seq, answer.ask_live),
            })),
          }),
    };
  });
}

// liveAtPoint takes one message read now, alone, as it stood at the point:
// live while nothing at or before the point replaces it. A page fetches such
// a message beside those it holds, without what acts on it.
export function liveAtPoint(message: Message, point: number): Message {
  if (message.live || message.replaced_by === undefined || message.replaced_by <= point) {
    return message;
  }
  const { replaced_by: _, ...rest } = message;
  return { ...rest, live: true };
}

// An ask open where the page shows the thread, on a live message, which
// words that wait can move to.
export interface OpenAsk {
  seq: number;
  ask: number;
  labels: string[];
}

// openAsksIn lists the open asks on the messages shown.
export function openAsksIn(messages: readonly Message[]): OpenAsk[] {
  return messages.flatMap((message) =>
    message.live
      ? (message.asks ?? [])
          .filter((ask) => ask.open)
          .map((ask) => ({
            seq: message.seq,
            ask: ask.number,
            labels: ask.suggestions.map((suggestion) => suggestion.label),
          }))
      : [],
  );
}
