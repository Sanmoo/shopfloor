import { Agent, getGlobalDispatcher, setGlobalDispatcher } from "undici";

/** Above every deadline of ours, which is what counts. It lets go of a connection that Lizard accepted and forgot. */
const patienceMs = 16 * 60_000;
/** One piece of a file, and room to spare. */
const maxResponseSize = 9 * 1024 * 1024;

/**
 * From a distant server, the `fetch` of Node receives 3 to 10 times slower by HTTP/2. The SDK takes no other
 * `fetch`, so the exchange is in the dispatcher of the whole process, and only for this origin.
 * Returns what undoes it.
 */
export function useHttp1(origin: string): () => Promise<void> {
  const before = getGlobalDispatcher();
  const agent = new Agent({
    allowH2: false,
    headersTimeout: patienceMs,
    bodyTimeout: patienceMs,
    maxResponseSize,
  });
  setGlobalDispatcher(
    before.compose(
      (dispatch) => (options, handler) =>
        options.origin === origin
          ? agent.dispatch({ ...options, origin }, handler)
          : dispatch(options, handler),
    ),
  );
  return async () => {
    setGlobalDispatcher(before);
    await agent.destroy();
  };
}
