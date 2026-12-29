import type { WrittenStep } from "./content.ts";
import { pathOf } from "./diagnostic.ts";

/** The activities that already ran at a point of the entry: in every path to it, and in at least one. null: no path gets there. */
type Ran = { readonly always: ReadonlySet<string>; readonly sometimes: ReadonlySet<string> } | null;

/** A step, and what ran before it. */
export type Visit = { readonly step: WrittenStep; readonly path: string; readonly ran: Ran };

export type Paths = {
  /** Every step, also the ones inside a `choose`: its cases before its `otherwise`. */
  readonly visits: readonly Visit[];
  /** The steps that come after an `end`. Not the ones inside them. */
  readonly leftover: readonly string[];
  /** Whether some path gets to the end of the list without an `end`. */
  readonly isOpen: boolean;
};

/** Follows every path of an entry, once. `path`: the one of its list. */
export function followPaths(entry: readonly WrittenStep[], path: string): Paths {
  const visits: Visit[] = [];
  const leftover: string[] = [];

  function follow(steps: readonly WrittenStep[], list: string, start: Ran): Ran {
    let ran = start;
    for (const [index, step] of steps.entries()) {
      const own = pathOf(list, index);
      visits.push({ step, path: own, ran });
      if (start && !ran) leftover.push(own);
      ran = after(step, own, ran);
    }
    return ran;
  }

  function after(step: WrittenStep, own: string, ran: Ran): Ran {
    switch (step.kind) {
      case "publish":
        return ran;
      case "end":
        return null;
      case "agent":
        return (
          ran && {
            always: new Set([...ran.always, step.name]),
            sometimes: new Set([...ran.sometimes, step.name]),
          }
        );
      case "choose":
        return [
          ...step.cases.map(({ steps }, index) =>
            follow(steps, `${own}.cases[${index}].steps`, ran),
          ),
          follow(step.otherwise.steps, `${own}.otherwise.steps`, ran),
        ].reduce(joined);
    }
  }

  const end = follow(entry, path, { always: new Set(), sometimes: new Set() });
  return { visits, leftover, isOpen: end !== null };
}

/** After a `choose`, only what did not get to an `end` counts. */
function joined(one: Ran, other: Ran): Ran {
  if (!one || !other) return one ?? other;
  return {
    always: one.always.intersection(other.always),
    sometimes: one.sometimes.union(other.sometimes),
  };
}
