import { type Clock, textOf } from "@factory/shared/clock";
import { onTestFinished } from "vitest";
import type { Access, SandboxProvider } from "../../src/application/sandbox-provider.ts";
import { programInMemory, type Program } from "./program.ts";

type CreationRequest = Parameters<SandboxProvider["create"]>[1];
type Creation = Awaited<ReturnType<SandboxProvider["create"]>>;
type Received = CreationRequest & {
  readonly at: string;
  readonly project: string;
  readonly region: string;
  readonly size: string;
};
type Instance = { readonly resource: string; readonly program: Program };

/** The content of the key file. No record, answer, line or request may have it. */
export const markedKey = "marked-key-of-lizard";

/** An account of a provider: who uses it only says what happens there, and never what a call answers. */
export function providerWorld(clock: Clock) {
  const defects: Error[] = [];
  onTestFinished(() => {
    // Who called may have caught it, as the loop does.
    if (defects[0]) throw defects[0];
  });
  function breaks(message: string): never {
    const defect = new Error(message);
    defects.push(defect);
    throw defect;
  }
  const world = {
    /** What each key sees. */
    projects: new Map([[markedKey, "prj_123"]]),
    isDown: false,
    /** What happens to a creation that arrives, or to its answer. */
    creation: "works" as
      | "works"
      | "does not arrive"
      | "its answer is lost"
      | Extract<Creation, { kind: "refused" }>["cause"],
    /** Every creation that the module sent, with the instant. */
    received: [] as Received[],
    instances: new Map<string, Instance>(),
    /** How long the program takes to be ready in the next instances. */
    bootSeconds: 0,
  };
  /** The creations that nothing refused: the instance is there, or nobody knows. */
  const taken = new Set<string>();

  function seenBy({ key, project }: Access) {
    if (world.isDown) return "failed";
    const seen = world.projects.get(key);
    if (seen === undefined) return "refused";
    return seen === project ? "reached" : "other";
  }
  const unasked = async () => breaks("the world does not know this call yet");

  const provider: SandboxProvider = {
    propagationMinutes: 5,
    account: async (access) => seenBy(access),
    async create(access, request) {
      const { project, region, size } = access;
      world.received.push({ at: textOf(clock.now()), project, region, size, ...request });
      const { resource } = request;
      if (taken.has(resource)) breaks(`${resource} was already created, or may have been`);
      const { creation } = world;
      if (creation === "limit" || creation === "failure" || creation === "invalid") {
        return { kind: "refused", cause: creation };
      }
      taken.add(resource);
      if (creation === "does not arrive") return { kind: "unanswered" };
      if (seenBy(access) !== "reached") breaks("the key of another account created a sandbox");
      const instance = `i-${world.instances.size + 1}`;
      const program = programInMemory(clock, resource, world.bootSeconds);
      world.instances.set(instance, { resource, program });
      return creation === "works" ? { kind: "created", instance } : { kind: "unanswered" };
    },
    link(_access, instance, resource, from) {
      // Every instance here comes from an image, which has the program.
      if (from !== "installed") breaks(`${instance} already has the program`);
      const found = world.instances.get(instance);
      if (found?.resource !== resource) return breaks(`${instance} is not of ${resource}`);
      return found.program.link;
    },
    read: unasked,
    find: unasked,
    end: unasked,
    save: unasked,
    readObject: unasked,
    async close() {},
  };
  return Object.assign(world, { provider });
}
