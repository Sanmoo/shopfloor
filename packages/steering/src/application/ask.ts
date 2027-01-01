/** Each one answers from its own records, at once. Who takes this long does not answer, and may not hold an agent that has to stop. */
const mostSeconds = 10;

/** The answer, or nothing as soon as `signal` aborts: nobody waits for who does not answer. */
async function unlessStopped<Answer>(
  signal: AbortSignal,
  call: () => Promise<Answer>,
): Promise<Answer | undefined> {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const stop = () => resolve(undefined);
  signal.addEventListener("abort", stop);
  try {
    return await Promise.race([call(), promise]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

export type Within = <T>(seconds: number, work: (late: AbortSignal) => Promise<T>) => Promise<T>;

/** What another module answers. undefined: the Controller is stopping. Without an answer in time, it throws. */
export const createAsk =
  (within: Within) =>
  async <Answer>(
    signal: AbortSignal,
    what: string,
    call: () => Promise<Answer>,
  ): Promise<Answer | undefined> => {
    // It may have come while something else was asked: nobody would hear it any more.
    if (signal.aborted) return undefined;
    const answer = await within(mostSeconds, (late) =>
      unlessStopped(signal, () => unlessStopped(late, call)),
    );
    if (answer === undefined && !signal.aborted)
      throw new Error(`${what} had no answer in ${mostSeconds} s`);
    return answer;
  };
export type Ask = ReturnType<typeof createAsk>;
