import { type Clock, textOf } from "@factory/shared/clock";
import { onTestFinished } from "vitest";
import type { Access, SandboxProvider } from "../../src/application/sandbox-provider.ts";
import { type Disk, programInMemory, type Program, type Work } from "./program.ts";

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
  /** It did not come from an image, which would have the program. */
  readonly isUploaded: boolean;
  state: "running" | "stopped" | "deleted";
};

/** The content of the key file. No record, answer, line or request may have it. */
export const markedKey = "marked-key-of-lizard";

/** With a name of its own, for who exports something that has one. */
export interface ProviderWorld extends ReturnType<typeof providerWorld> {}
/** An account of a provider: who uses it only says what happens there, and never what a call answers. */
export function providerWorld(
  clock: Clock,
  whenOver: (check: () => void) => void = onTestFinished,
) {
  const defects: Error[] = [];
  whenOver(() => {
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
    /** Of `elapsed`. An instance whose end arrives before this is out of reach at once, and only then the provider shows that it ended. */
    confirmsEndsFrom: 0,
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
    /** What happens to an object that is saved, or to the answer. */
    saving: "works" as "works" | "limit" | "failure" | "does not arrive" | "its answer is lost",
    /** How long one takes to be usable, and the names that arrived, with the instant. */
    usableAfterSeconds: 0,
    saved: [] as { readonly at: string; readonly object: string }[],
    objects: new Map<string, { readonly bornAt: number; readonly snapshot: string }>(),
    objectReadings: [] as string[],
    /** What runs inside the auxiliary instances. */
    work: {
      script: "the script",
      scriptSeconds: 0,
      exitCode: 0,
      output: "",
      errors: "",
      verificationSeconds: 0,
      states: {
        tmp: "met",
        docker: "met",
        workspace: "met",
        shell: "met",
        bash: "met",
        git: "met",
      },
      details: {},
      trouble: null,
    } as Work,
    /** How long the program takes to be ready in the next instances. */
    bootSeconds: 0,
    /** Where the next ones that come from an image have their files. null: nobody puts a file there, and no command does anything. */
    disk: null as Disk | null,
  };
  /** The creations that nothing refused: the instance is there, or nobody knows. */
  const taken = new Set<string>();

  function seenBy({ key, project }: Access) {
    if (world.isDown) return "failed";
    const seen = world.projects.get(key);
    if (seen === undefined) return "refused";
    return seen === project ? "reached" : "other";
  }

  /** Nothing of the test looks at the files of who constructs an image. */
  const diskFor = ({ from }: CreationRequest) => (from === "construction" ? null : world.disk);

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
      const program = programInMemory(
        clock,
        resource,
        world.bootSeconds,
        world.work,
        () => world.instances.get(instance)!.state === "running",
        diskFor(request),
      );
      const bornAt = clock.elapsed();
      const isUploaded = request.from === "construction";
      const running = [...world.instances.values()].filter(({ state }) => state === "running");
      if (isUploaded && running.some((other) => other.isUploaded)) breaks("two construct at once");
      world.instances.set(instance, { resource, bornAt, program, isUploaded, state: "running" });
      return creation === "works" ? { kind: "created", instance } : { kind: "unanswered" };
    },
    link(_access, instance, resource, from) {
      const found = world.instances.get(instance);
      if (found?.resource !== resource) return breaks(`${instance} is not of ${resource}`);
      if (found.isUploaded !== (from === "uploaded")) breaks(`${instance} has another program`);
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
      const left = world.end === "only stops" ? "stopped" : "deleted";
      const confirm = () => void (found.state = left);
      found.program.eraseDisk();
      const wait = world.confirmsEndsFrom - clock.elapsed();
      if (wait > 0) clock.sleep(wait).then(confirm, confirm);
      else confirm();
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
    script: world.work.script,
    async save(access, instance, object) {
      world.saved.push({ at: textOf(clock.now()), object });
      const { saving } = world;
      if (saving === "limit" || saving === "failure") return { kind: "refused", cause: saving };
      if (saving === "does not arrive" || world.isDown) return { kind: "unanswered" };
      if (seenBy(access) !== "reached") breaks("an object left with the key of another account");
      if (world.objects.has(object)) breaks(`${object} already exists`);
      const found = world.instances.get(instance)!;
      if (found.state !== "running") breaks(`${instance} does not run`);
      if (found.program.scripts !== 1) breaks(`${instance} constructed nothing`);
      const snapshot = `snap-of-${object}`;
      world.objects.set(object, { bornAt: clock.elapsed(), snapshot });
      return { kind: saving === "works" ? "accepted" : "unanswered" };
    },
    async readObject(access, object) {
      world.objectReadings.push(textOf(clock.now()));
      const seen = seenBy(access);
      if (seen === "failed" || seen === "refused") return { kind: "failed" };
      const found = seen === "reached" && world.objects.get(object);
      // To another account, nothing is there.
      if (!found) return { kind: "absent" };
      const isUsable = clock.elapsed() - found.bornAt >= world.usableAfterSeconds * 1000;
      return isUsable ? { kind: "usable", snapshot: found.snapshot } : { kind: "not-yet" };
    },
    async close() {},
  };
  return Object.assign(world, { provider });
}
