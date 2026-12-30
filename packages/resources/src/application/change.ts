import type { Resource } from "../domain/resource.ts";
import type { ResourceRepository } from "./repositories.ts";

/** Writes only what changes. */
export function change(
  resources: ResourceRepository,
  id: string,
  decide: (current: Resource) => Resource,
): void {
  const current = resources.find(id);
  if (current === undefined) throw new Error(`there was never a sandbox ${id}`);
  const aggregate = decide(current);
  // Nothing waits in between: it is still the same one.
  if (aggregate !== current) {
    resources.update(id, () => ({ aggregate, answer: { kind: "changed" } }));
  }
}
