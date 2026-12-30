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
type Instance = {
  readonly resource: string;
  /** Of `elapsed`. */
  readonly bornAt: number;
  readonly program: Program;
  state: "running" | "stopped" | "deleted";
};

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
    /** What happens to an end that arrives, or to its answer. */
    end: "works" as
      | "works"
      | "only stops"
      | "has no effect"
      | "refused"
      | "does not arrive"
      | "its answer is lost",
    /** When the account was asked about, each end arrived, and an instance was read. */
    accounts: [] as string[],
    ends: [] as string[],
    readings: [] as string[],
    /** When an instance was looked for by its label, and how long a new one takes to appear there. */
    searches: [] as string[],
    listedAfterSeconds: 0,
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
    async account(access) {
      world.accounts.push(textOf(clock.now()));
      return seenBy(access);
    },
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
      const bornAt = clock.elapsed();
      world.instances.set(instance, { resource, bornAt, program, state: "running" });
      return creation === "works" ? { kind: "created", instance } : { kind: "unanswered" };
    },
    link(_access, instance, resource, from) {
      // Every instance here comes from an image, which has the program.
      if (from !== "installed") breaks(`${instance} already has the program`);
      const found = world.instances.get(instance);
      if (found?.resource !== resource) return breaks(`${instance} is not of ${resource}`);
      return found.program.link;
    },
    async read(access, instance) {
      world.readings.push(textOf(clock.now()));
      const seen = seenBy(access);
      if (seen === "failed" || seen === "refused") return "failed";
      const state = world.instances.get(instance)?.state;
      // To another account, everything is absent.
      if (seen === "other" || state === "deleted") return "absent";
      return state === "running" ? "alive" : "terminal";
    },
    async end(access, instance) {
      world.ends.push(textOf(clock.now()));
      const found = world.instances.get(instance) ?? breaks(`nobody created ${instance}`);
      if (world.isDown || world.end === "does not arrive") return "unanswered";
      if (seenBy(access) !== "reached") breaks("an end left with the key of another account");
      if (world.end === "refused") return "refused";
      if (world.end === "has no effect") return "accepted";
      found.state = world.end === "only stops" ? "stopped" : "deleted";
      return world.end === "its answer is lost" ? "unanswered" : "accepted";
    },
    async find(access, resource, known) {
      world.searches.push(textOf(clock.now()));
      const seen = seenBy(access);
      if (seen === "failed" || seen === "refused") return { kind: "failed" };
      // To another account, nothing is there.
      if (seen === "other") return { kind: "found", instance: null };
      const isListed = ([instance, { state, bornAt }]: [string, Instance]) =>
        state !== "deleted" &&
        clock.elapsed() - bornAt >= world.listedAfterSeconds * 1000 &&
        !known.includes(instance);
      const listed = [...world.instances].filter(isListed);
      const [instance = null] = listed.find(([, other]) => other.resource === resource) ?? [];
      return { kind: "found", instance };
    },
    save: unasked,
    readObject: unasked,
    async close() {},
  };
  return Object.assign(world, { provider });
}
