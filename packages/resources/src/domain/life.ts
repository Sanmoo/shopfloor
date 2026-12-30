import type { Situation } from "../api/sandbox-situation.ts";
import type { Looks } from "./looks.ts";
import { isOpen, isOperable, type Resource } from "./resource.ts";

/** Somebody has to find out whether it still runs. The looks that already go on stay as they are. */
export const beginReading = (resource: Resource, looks: Looks): Resource =>
  isOperable(resource) && resource.looks === null ? { ...resource, looks } : resource;

export const seeAlive = (resource: Resource): Resource =>
  isOperable(resource) && resource.looks !== null
    ? { ...resource, looks: null, waiting: null }
    : resource;

/** It stopped, and the Factory did not ask for it. The protections stay: who answers for each one still has to say what was lost. */
export const vanish = (resource: Resource, cessation: NonNullable<Resource["cessation"]>) =>
  isOperable(resource)
    ? { ...resource, looks: null, waiting: null, cessation, outcome: "vanished" as const }
    : resource;

export function situationOf(resource: Resource): Situation {
  if (!isOpen(resource)) return { kind: "ceased" };
  return { kind: isOperable(resource) && resource.looks === null ? "alive" : "verifying" };
}
