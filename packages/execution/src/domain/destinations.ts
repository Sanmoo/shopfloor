import type { StartRequest } from "../api/work-runs.ts";

/** `allowedDestinations`: null forbids nothing, and an empty list forbids everything. */
export type Target = {
  readonly repository: string;
  readonly allowedDestinations: readonly string[] | null;
};

/** Where the data of a run may go now: every list must allow a destination. `applied`: the targets of the Definition applied now. */
export const restrictionsNow = (
  { targets, allowedDestinations }: Pick<StartRequest, "targets" | "allowedDestinations">,
  applied: Readonly<Record<string, Target>>,
): StartRequest["allowedDestinations"] => [
  ...allowedDestinations,
  ...targets.flatMap((target) => {
    const list = targetNow(target, applied)?.allowedDestinations ?? null;
    return list === null ? [] : [list];
  }),
];

/** The one of the same repository. Without it, the one of the same name: its repository may have changed. */
function targetNow(
  { repository, name }: StartRequest["targets"][number],
  applied: Readonly<Record<string, Target>>,
): Target | undefined {
  // GitHub does not tell upper case from lower case in the name of a repository.
  const wanted = repository.toLowerCase();
  return (
    Object.values(applied).find((target) => target.repository.toLowerCase() === wanted) ??
    applied[name]
  );
}
