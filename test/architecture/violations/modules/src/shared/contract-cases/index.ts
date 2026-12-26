import type { TestContext } from "node:test";

type Case<Setup> = (setup: Setup) => Promise<unknown>;
type Cases<Api, Setup> = Record<keyof Api, Record<string, Record<string, Case<Setup>>>>;

/** Only the shape. The real mechanism, when `src/shared/` has it, goes over this file. */
export function contractCases<Api = never, Setup = never>(
  contract: string,
  direction: "provided" | "inverted",
  cases: Cases<NoInfer<Api>, NoInfer<Setup>>,
) {
  return (
    implementation: "real" | "stand-in",
    setup: (t: TestContext) => Promise<Setup>,
  ): readonly unknown[] => [contract, direction, cases, implementation, setup];
}
