import { expect, test, type TestContext } from "vitest";
type Answer<Fn> = Fn extends (...input: never[]) => Promise<infer A> ? A : never;
type Kind<Fn> =
  Answer<Fn> extends infer A ? (A extends { kind: infer K extends string } ? K : never) : never;
type Group<Fn, Setup> = { [name: string]: (setup: Setup) => Promise<Answer<Fn>> };
/** At least one case for every function of the contract and every kind of answer; each case returns the answer it proves. */
export type Cases<Api, Setup> = {
  [F in keyof Api]: Api[F] extends (...input: never[]) => Promise<unknown>
    ? [Exclude<Answer<Api[F]>, { kind: string }>] extends [never]
      ? { [K in Kind<Api[F]>]: Group<Api[F], Setup> }
      : "every answer needs a kind"
    : "every function returns a promise";
};
/** The kinds an implementer of an inverted contract never answers, each with the reason. */
export type Never<Api> = { [F in keyof Api]?: { [K in Kind<Api[F]>]?: string } };
export function contractTests<Api = never, Setup = never>(
  contract: string,
  direction: "provided" | "inverted",
  cases: Cases<NoInfer<Api>, NoInfer<Setup>>,
) {
  return (
    implementation: "real" | "stand-in",
    setup: (t: TestContext) => Promise<Setup>,
    never: Never<Api> = {},
  ): void => {
    const reasons = never as Record<string, Record<string, string> | undefined>;
    if (Object.keys(reasons).length > 0 && (direction !== "inverted" || implementation !== "real"))
      throw new Error(`${contract}: only an implementer of an inverted contract may skip a kind`);
    for (const [fn, kinds] of Object.entries(
      cases as Record<string, Record<string, Group<never, Setup>>>,
    ))
      for (const [kind, group] of Object.entries(kinds)) {
        if (Object.keys(group).length === 0)
          throw new Error(`${contract}.${fn}: no case for ${kind}`);
        const reason = reasons[fn]?.[kind];
        for (const [name, run] of Object.entries(group)) {
          test(`${contract}.${fn} ${kind}: ${name} (${implementation})`, async (t) => {
            if (reason !== undefined) t.skip(`contract: ${reason}`);
            expect(((await run(await setup(t))) as { kind: string }).kind).toBe(kind);
          });
        }
      }
  };
}
