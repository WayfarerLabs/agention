import { answerParse, type ParseAnswer } from "./parser.ts";

// The parse worker: parses long Markdown off the page's thread (parse.ts),
// one text at a time, and says once it has loaded, so the page times each
// parse from when the worker could start it. A tree too deeply nested to
// send, which only text written to be slow makes, goes as no tree, and its
// text shows as text.
const answer = (message: ParseAnswer) => self.postMessage(message);

self.addEventListener("message", (event: MessageEvent<string>) => {
  try {
    answer(answerParse(event.data));
  } catch {
    answer({});
  }
});
answer({ ready: true });
