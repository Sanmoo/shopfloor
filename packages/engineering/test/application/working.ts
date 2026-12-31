import type { ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import type { Change, Point } from "../../src/domain/change.ts";
import type { CheckoutState } from "../../src/domain/inspection.ts";
import { emptySandbox } from "../doubles/workspace.ts";
import { installation, minute, w1 } from "./installation.ts";

export type Request = Parameters<ChangeAroundActivity["preserve"]>[0];
export const activity = { unit: w1, run: "r1", position: "0", attempt: 1 };
const request: Request = {
  ...activity,
  sandbox: "S1",
  mayModify: true,
  cessation: 1,
  final: true,
  nothingRan: false,
};

/** An agent works in S1, from `a1`. */
export async function begin(mayModify = true) {
  const place = installation();
  const s1 = emptySandbox();
  for (const [sandbox, state] of [
    ["S1", s1],
    ["S2", emptySandbox()],
    ["S9", emptySandbox()],
  ] as const) {
    place.sandboxes.set(sandbox, state);
    place.sandboxSituation.situations.set(sandbox, { kind: "alive" });
  }
  const changeOf = () => place.changes.get(w1)!;
  const change = (other: Partial<Change>) => place.changes.set(w1, { ...changeOf(), ...other });
  /** With the clock at the end of the three steps. */
  async function answered<Answer>(asked: Promise<Answer>): Promise<Answer> {
    asked.catch(() => undefined);
    for (const _ of [1, 2, 3, 4]) await place.clock.advance(2 * minute);
    return await asked;
  }
  await place.create().declare({ ...activity, request: 1 });
  await place.create().prepare({ ...activity, sandbox: "S1", mayModify });
  return {
    ...place,
    s1,
    answered,
    changeOf,
    change,
    refs: () => [...place.local.repositories.get(777)!.refs.keys()],
    leave: (commit: string, left: Partial<CheckoutState> = {}) => {
      s1.checkout!.commit = commit;
      s1.checkout!.left = left;
    },
    cease: () => void place.sandboxSituation.situations.set("S1", { kind: "ceased" }),
    prepare: (other: object) =>
      place.create().prepare({ ...activity, sandbox: "S2", mayModify, ...other }),
    inspect: () =>
      answered(place.create().inspect({ ...activity, sandbox: "S1", mayModify, delivery: 1 })),
    preserve: (other: Partial<Request> = {}, created = place.create()) =>
      answered(created.preserve({ ...request, mayModify, ...other })),
  };
}
export type Place = Awaited<ReturnType<typeof begin>>;

export const files = (...names: readonly string[]) => ({ total: names.length, names });
export const dirty = { uncommitted: files("pay.ts") };
export const point = (commit: string, other: Partial<Point> = {}): Point => ({
  commit,
  isEmergency: false,
  refusal: null,
  ...other,
});
export const commits = (...names: readonly string[]) =>
  names.map((commit) => ({ commit, subject: `make ${commit}` }));
export const threeTimes = <T>(value: T) => [value, value, value];
