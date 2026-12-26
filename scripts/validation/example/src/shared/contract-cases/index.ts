import assert from "node:assert/strict";
import { test } from "node:test";

type Answer<Fn> = Fn extends (...input: never[]) => Promise<infer A> ? A : never;
type Kind<Fn> = Answer<Fn> extends { kind: infer K extends string } ? K : never;
type Group<Fn, Setup> = Record<string, (setup: Setup) => Promise<Answer<Fn>>>;
type Cases<Api, Setup> = {
  [F in keyof Api]: { [K in Kind<Api[F]>]: Group<Api[F], Setup> };
};

export function contractCases<Api, Setup>(
  contract: string,
  _direction: "provided" | "inverted",
  cases: Cases<Api, Setup>,
) {
  return async (implementation: "real" | "stand-in", setup: () => Promise<Setup>) => {
    for (const [fn, kinds] of Object.entries<Record<string, Group<never, Setup>>>(cases)) {
      for (const [kind, group] of Object.entries(kinds)) {
        for (const [name, run] of Object.entries(group)) {
          await test(`${contract}.${fn} ${kind}: ${name} (${implementation})`, async () => {
            const answer: { readonly kind: string } = await run(await setup());
            assert.equal(answer.kind, kind);
          });
        }
      }
    }
  };
}
