/**
 * How a provider reaches the program inside one sandbox. A call that throws had no answer: what it asked
 * may have been done. Each one gives up by itself. The message of the error goes to who asked, without a credential.
 *
 * `name` is a path inside `/factory/transfers/`. To write creates the folders.
 */
export type SandboxTransport = {
  /** `factory-sandbox serve --detach`. */
  start(): Promise<void>;
  /** `factory-sandbox call`, with the request in FACTORY_REQUEST or, if it was written before, with FACTORY_REQUEST_FILE. Gives what it wrote. `waitSeconds`: what the server may take. Without it, it answers at once. */
  exchange(
    request: { readonly text: string } | { readonly name: string },
    waitSeconds?: number,
  ): Promise<string>;
  write(name: string, content: Uint8Array): Promise<void>;
  /** Fails if there are more than `maxBytes`. A provider may only find it out after bringing some of them. */
  read(name: string, maxBytes: number): Promise<Uint8Array>;
};
