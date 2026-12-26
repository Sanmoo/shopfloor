import type { Terminal } from "./terminal.ts";

export interface FakeTerminal extends Terminal {
  /** Everything shown to the person, questions included. */
  readonly shown: string[];
  readonly opened: string[];
  columns: number;
}

/** Answers the questions in order. A secret never reaches `shown`, so a leak found there came from the script. */
export function fakeTerminal(...answers: readonly string[]): FakeTerminal {
  const pending = [...answers];
  const shown: string[] = [];
  const opened: string[] = [];
  const answer = (question: string): Promise<string> => {
    shown.push(question);
    const next = pending.shift();
    return next === undefined
      ? Promise.reject(new Error(`no answer left for: ${question}`))
      : Promise.resolve(next);
  };
  return {
    shown,
    opened,
    columns: 120,
    givenUp: new AbortController().signal,
    lend: (work) => work(),
    say: (text) => {
      shown.push(text);
    },
    open: (page) => {
      opened.push(page);
    },
    ask: answer,
    askSecret: answer,
    confirm: async (question) => (await answer(question)) === "s",
  };
}
