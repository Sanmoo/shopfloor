import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type {
  LizardProvider,
  SandboxProviders,
} from "@factory/administration/api/sandbox-providers";
import type { ResourceChanges } from "../api/resource-changes.ts";
import {
  awaitsCleaning,
  cease,
  clean,
  dismiss,
  giveUpOpening,
  isDismissable,
  isSpent,
  maySendEnd,
  passLook,
  readableFrom,
  readsInstance,
  retire,
  secondsToTry,
  sendEnd,
} from "../domain/ending.ts";
import type { Account } from "../domain/image.ts";
import type { Informed } from "../domain/informed.ts";
import {
  beginReading,
  closeCheck,
  isCheckDue,
  isVerifying,
  see,
  seeAlive,
  vanish,
} from "../domain/life.ts";
import { beginLooks, beginLooksLater, isLookDue, type Looks } from "../domain/looks.ts";
import { afterSilence, type Waiting } from "../domain/reason.ts";
import {
  awaitsCreation,
  begunOpening,
  concludeCreation,
  factOf,
  hold as holdIn,
  isInForce,
  isOpen,
  isOpening,
  isOperable,
  type Resource,
  sendCreation,
  untoldOf,
} from "../domain/resource.ts";
import { settleCreation } from "../domain/uncertain-creation.ts";
import { change as changeIn } from "./change.ts";
import type { CredentialFiles } from "./credential-files.ts";
import type {
  ExecutionCapacityRepository,
  ImageRepository,
  ResourceRepository,
} from "./repositories.ts";
import type { SandboxLink } from "./sandbox-link.ts";
import type { Access, SandboxProvider } from "./sandbox-provider.ts";
import type { SlotEnd } from "./slot-end.ts";

/** What the work loop runs. `mark`: what is pending. */
export type Operation = {
  readonly name: string;
  readonly mark: string;
  run(): Promise<void | { waitSeconds: number }>;
};
/** Undefined: it did not end in that time. What comes of it later is ignored. */
export type Within = <Answer>(
  seconds: number,
  work: () => Promise<Answer>,
) => Promise<Answer | undefined>;
type Plan = { readonly due: readonly Operation[]; readonly next?: Temporal.Instant };
export type Reached = { readonly provider: SandboxProvider; readonly access: Access };

/** What was created in a provider, or is about to be. `creation`: the account where it was born. */
type Placed = { readonly provider: string; readonly creation: Account | null };

const ofResource = "resource/";
const ofSlot = "slot/";
export const objectOf = (id: string): string => `${ofResource}${id}`;
export const objectOfSlot = (id: string): string => `${ofSlot}${id}`;

const accountProblems = {
  other: "other-account",
  refused: "key-refused",
  failed: "provider-silent",
} as const;
export type Unreached = "key-missing" | (typeof accountProblems)[keyof typeof accountProblems];

export function createResourceWork(deps: {
  readonly capacity: ExecutionCapacityRepository;
  readonly images: ImageRepository;
  readonly resources: ResourceRepository;
  readonly credentialFiles: CredentialFiles;
  readonly operatingCondition: OperatingCondition;
  readonly slotEnd: SlotEnd;
  readonly resourceChanges: Readonly<Record<Informed, ResourceChanges>>;
  readonly sandboxProviders: SandboxProviders;
  /** By the type that the Configuration gives. */
  readonly providers: Readonly<Record<LizardProvider["type"], SandboxProvider>>;
  /** The mark of the Installation. */
  readonly mark: () => string;
  readonly now: () => string;
  readonly within: Within;
  readonly reportSilence: (resource: string, detail: string) => void;
}): {
  objects(): readonly string[];
  plan(object: string): Plan;
  /** At the start: nobody knows what became of the sandboxes meanwhile. */
  readonly beginReadings: () => void;
  /** Looks now, for up to 30 s, whether this sandbox still runs. */
  readonly look: (id: string) => Promise<void>;
  /** The program inside, reached with the key of now. Null: the file of the key is missing or not private. */
  readonly link: (id: string) => Promise<SandboxLink | null>;
  readonly linkOf: (reached: Reached, id: string, instance: string) => SandboxLink;
  /** Whether the instance still may act. `reached`: with the proof that the key is of its account. */
  readonly readInstance: (
    reached: Reached,
    instance: string,
  ) => Promise<"alive" | "terminal" | "absent" | "failed">;
  /** The provider and the key of now, with the proof that the key is of that account. Before everything that is sent, and before a reading that proves something. */
  readonly reachAccount: (placed: Placed) => Promise<Reached | Unreached>;
} {
  const { capacity, images, resources, credentialFiles, operatingCondition, slotEnd, now } = deps;

  const change = (id: string, decide: (current: Resource) => Resource) =>
    changeIn(resources, id, decide);

  /** Why it waits, for who asks. */
  function hold(id: string, waiting: Waiting) {
    change(id, (current) => holdIn(current, waiting, now()));
    return { waitSeconds: 60 };
  }

  async function configured({ provider: name }: Placed) {
    const current = await deps.sandboxProviders.current();
    const all = current.kind === "configured" ? current.providers : [];
    return all.find((provider) => provider.name === name);
  }

  /** The provider as the Configuration has it now, and its key, read for this act. Once it was created, in the account where it was born. */
  async function reach(placed: Placed): Promise<Reached | "key-missing"> {
    const found = await configured(placed);
    if (!found) {
      throw new Error(`the provider ${placed.provider} has a sandbox, and is not configured`);
    }
    const { type, size } = found;
    const { project, region } = placed.creation ?? found;
    const key = await credentialFiles.key(found.key);
    if (key === null) return "key-missing";
    return { provider: deps.providers[type], access: { key, project, region, size } };
  }

  /** The same, with the proof that the key is of that account. Before everything that is sent, and before a reading that proves something. */
  async function reachAccount(placed: Placed): Promise<Reached | Unreached> {
    const reached = await reach(placed);
    if (typeof reached === "string") return reached;
    const account = await reached.provider.account(reached.access);
    if (account !== "reached") return accountProblems[account];
    // The team may have taken the key away, or changed it, while the provider answered.
    const after = await reach(placed);
    if (typeof after === "string") return after;
    return after.access.key === reached.access.key ? reached : await reachAccount(placed);
  }

  async function create(id: string) {
    const resource = resources.find(id)!;
    const { request } = resource;
    const reached = await reachAccount(resource);
    if (typeof reached === "string") return hold(id, reached);
    const condition = await operatingCondition.check({ act: "start" });
    if (condition.kind === "withheld") return hold(id, "withheld");

    // From here until the request leaves nothing waits, and after the record nothing else may fail.
    const { provider, access } = reached;
    const { project, region } = access;
    const mark = deps.mark();
    const facts = {
      capacity: capacity.find(request.slot),
      image: images.find(request.image.image),
    };
    const creation = { at: now(), project, region };
    const sending = resources.update(id, (current) => sendCreation(current, creation, facts));
    if (sending.kind === "not-sent") return undefined;
    const answer = await provider.create(access, {
      resource: id,
      mark,
      owner: request.owner,
      auxiliary: resource.auxiliary !== null,
      from: sending.from,
    });

    // The instance may exist: the record of what was sent stays, and from now on it is only looked for.
    if (answer.kind === "unanswered") return undefined;
    resources.update(id, (current) => ({
      aggregate: concludeCreation(current, answer, now()),
      answer: { kind: "concluded" },
    }));
    return answer.kind === "refused" && answer.cause === "limit" ? { waitSeconds: 60 } : undefined;
  }

  /** The program inside the instance. The one that constructs does not come from an image, which would have it. */
  function linkOf({ provider, access }: Reached, id: string, instance: string) {
    const isUploaded = resources.find(id)!.auxiliary === "construct";
    return provider.link(access, instance, id, isUploaded ? "uploaded" : "installed");
  }

  async function open(id: string, instance: string) {
    const again = { waitSeconds: 2 };
    const reached = await reach(resources.find(id)!);
    if (typeof reached === "string") return hold(id, reached);
    change(id, (current) => begunOpening(current, now()));
    const { openingSince } = resources.find(id)!;
    // Its slot ended while the key was read.
    if (openingSince === null) return undefined;
    const link = linkOf(reached, id, instance);
    // A call that nobody answers may take minutes.
    const answer = await deps.within(secondsToTry(openingSince, now()), async () => {
      // If it already runs, nothing changes: this holds also after a fall.
      const started = await link.start();
      return started.kind === "started" ? await link.hello() : started;
    });
    if (answer === undefined) deps.reportSilence(id, "the time to open ended");
    else if (answer.kind === "unreachable") deps.reportSilence(id, answer.detail);
    if (answer?.kind !== "ready") {
      change(id, (current) => giveUpOpening(current, now()));
      return again;
    }
    // Its slot may have ended meanwhile.
    change(id, (current) => (isOpening(current) ? { ...current, isReady: true } : current));
    return undefined;
  }

  /** The account does not let this look read, or send. Without a key that works there is nothing to look with, and the look does not pass. */
  function missLook(id: string, reason: Unreached) {
    if (reason !== "provider-silent") return hold(id, reason);
    change(id, (current) => passLook(current, afterSilence(current.waiting), now()));
    return undefined;
  }

  /** Whether the instance still may act. `absent` counts only if the key saw the account before and after: with another one, everything is absent. */
  async function readInstance({ provider, access }: Reached, instance: string) {
    const seen = await provider.read(access, instance);
    if (seen !== "absent") return seen;
    return (await provider.account(access)) === "reached" ? seen : "failed";
  }

  /** Looks for the instance of a creation without an answer, by the label that it was sent with. Answers what to record. */
  async function search(id: string, { provider, access }: Reached) {
    const at = now();
    const found = await provider.find(access, id, resources.instances());
    // To another account, nothing is there.
    const isProved =
      found.kind === "found" &&
      (found.instance !== null || (await provider.account(access)) === "reached");
    return (current: Resource) => {
      if (!isProved) return passLook(current, null, at);
      const { slot } = current.request;
      return settleCreation(current, {
        at,
        instance: found.instance,
        windowMinutes: provider.propagationMinutes,
        isSlotInForce: isInForce(capacity.find(slot), current.request),
      });
    };
  }

  async function settle(id: string) {
    const reached = await reachAccount(resources.find(id)!);
    if (typeof reached === "string") return missLook(id, reached);
    change(id, await search(id, reached));
    return undefined;
  }

  /** The reading out of turn that was asked for at that instant. It sends nothing, and the looks that are marked keep their turns. */
  async function check(id: string, asked: string) {
    const resource = resources.find(id)!;
    const { instance } = resource;
    const reached = await reachAccount(resource);
    if (typeof reached === "string" && reached !== "provider-silent") {
      change(id, (current) => beginReading(current, beginLooksLater(now())));
      return hold(id, reached);
    }
    /** In the same record as what it says: a fall only makes the reading again. */
    const conclude = (decide: (current: Resource) => Resource) =>
      change(id, (current) => closeCheck(decide(current), asked));
    if (typeof reached === "string") conclude((current) => see(current, reached, now()));
    else if (instance === null) conclude(await search(id, reached));
    else {
      let seen = await readInstance(reached, instance);
      if (seen === "alive" && isVerifying(resources.find(id)!) && !(await startAgain(id, instance)))
        seen = await readInstance(reached, instance);
      conclude((current) => see(current, seen, now()));
    }
    return undefined;
  }

  /**
   * Answers `alive` only by its own reading, and who asked records it. Once the end began, the looks are of the end, and this reading does not count
   * as one.
   */
  async function readLife(id: string, instance: string) {
    const reached = await reachAccount(resources.find(id)!);
    if (!isOperable(resources.find(id)!)) return undefined;
    if (typeof reached === "string") return missLook(id, reached);
    const seen = await readInstance(reached, instance);
    if (!isOperable(resources.find(id)!)) return undefined;
    if (seen === "alive") return seen;
    change(id, (current) => {
      if (seen === "failed") return passLook(current, null, now());
      return vanish(current, seen === "terminal" ? "ended" : seen);
    });
    return undefined;
  }

  /**
   * A machine that the provider started again has its disk, and not the program. If it already runs, nothing changes. Unless it answers that it
   * runs, what was read before is old: the network may be gone since then.
   */
  const startAgain = (id: string, instance: string) =>
    deps.within(30, async () => {
      const reached = await reach(resources.find(id)!);
      if (typeof reached === "string") return false;
      const started = await linkOf(reached, id, instance).start();
      if (started.kind === "unreachable") deps.reportSilence(id, started.detail);
      return started.kind === "started";
    });

  /** Who hears that it came back uses it at once, and only once: the program goes first. The machine is alive also when it does not start. */
  async function comeBack(id: string, instance: string) {
    const read = (await startAgain(id, instance)) ? "alive" : await readLife(id, instance);
    if (read !== "alive") return read;
    change(id, seeAlive);
    return undefined;
  }

  async function end(id: string, instance: string) {
    const resource = resources.find(id)!;
    if (readsInstance(resource.ending!, now())) {
      const reached = await reachAccount(resource);
      if (typeof reached === "string") return missLook(id, reached);
      const seen = await readInstance(reached, instance);
      if (seen === "terminal" || seen === "absent") {
        change(id, (current) => cease(current, seen === "terminal" ? "ended" : seen));
        return undefined;
      }
      if (seen === "failed" || !maySendEnd(resource.ending!, now())) {
        change(id, (current) => passLook(current, null, now()));
        return undefined;
      }
    }

    const reached = await reachAccount(resource);
    if (typeof reached === "string") return missLook(id, reached);
    const condition = await operatingCondition.check({ act: "cease" });
    if (condition.kind === "withheld") return { waitSeconds: 60 };
    // From here until the request leaves nothing waits.
    const sending = resources.update(id, (current) => sendEnd(current, now()));
    if (sending.kind === "not-sent") return undefined;
    // No answer proves anything: only a reading does.
    await reached.provider.end(reached.access, instance);
    return undefined;
  }

  /** Asks the provider to erase what stopped. It is recorded before, also when it cannot leave: nothing waits for it. */
  async function erase(id: string, instance: string) {
    const resource = resources.find(id)!;
    // Nothing holds the provider in the Configuration any more.
    const reached = (await configured(resource)) && (await reachAccount(resource));
    const condition = await operatingCondition.check({ act: "clean" });
    const request = resources.update(id, clean);
    if (request.kind === "not-asked" || condition.kind === "withheld") return;
    if (typeof reached === "object") await reached.provider.end(reached.access, instance);
  }

  function planOfLooks(looks: Looks, name: string, run: Operation["run"]): Plan {
    return isLookDue(looks, now())
      ? { due: [{ name, mark: String(looks.done), run }] }
      : { due: [], next: Temporal.Instant.from(looks.nextAt) };
  }

  /** Each one is told alone: the failure of one does not make the other hear again. */
  function noticesOf(resource: Resource): readonly Operation[] {
    const { id, request } = resource;
    const fact = factOf(resource);
    return untoldOf(resource).map((name) => ({
      name: `tell-${name}`,
      mark: String(fact),
      async run() {
        await deps.resourceChanges[name].changed({ owner: request.owner });
        // Meanwhile there may be another fact, and that one is still due.
        change(id, (current) => ({ ...current, told: { ...current.told, [name]: fact } }));
      },
    }));
  }

  function planOf(resource: Resource): Plan {
    const work = planOfWork(resource);
    return { ...work, due: [...noticesOf(resource), ...work.due] };
  }

  /** Asked only of an auxiliary one. */
  const isNeeded = ({ id, request }: Resource) =>
    images.find(request.image.image)?.preparation.auxiliary === id;

  function planOfWork(resource: Resource): Plan {
    const { id, request, instance } = resource;
    const slot = capacity.find(request.slot);
    if (!isInForce(slot, request) && isDismissable(resource)) {
      const run = async () => change(id, (current) => dismiss(current, now()));
      return { due: [{ name: "dismiss", mark: id, run }] };
    }
    if (isSpent(resource, isNeeded(resource))) {
      const run = async () => change(id, (current) => retire(current, now()));
      return { due: [{ name: "retire", mark: id, run }] };
    }
    if (isOpen(resource)) {
      const life = planOfLife(resource);
      if (!isCheckDue(resource, now())) return life;
      const asked = resource.check!;
      return {
        ...life,
        due: [{ name: "check", mark: asked, run: () => check(id, asked) }, ...life.due],
      };
    }
    if (instance === null || !awaitsCleaning(resource)) return { due: [] };
    return { due: [{ name: "delete", mark: instance, run: () => erase(id, instance) }] };
  }

  /** Of one that has no outcome yet. */
  function planOfLife(resource: Resource): Plan {
    const { id, request, instance, looks, ending, check } = resource;
    if (awaitsCreation(resource)) {
      return { due: [{ name: "create", mark: request.id ?? id, run: () => create(id) }] };
    }
    if (instance === null) return planOfLooks(looks!, "settle", () => settle(id));
    if (isOpening(resource)) {
      return { due: [{ name: "open", mark: instance, run: () => open(id, instance) }] };
    }
    if (looks !== null) {
      return planOfLooks(looks, "read-life", async () => {
        const read = await readLife(id, instance);
        return read === "alive" ? await comeBack(id, instance) : read;
      });
    }
    if (ending === null) return { due: [] };
    const plan = planOfLooks(ending.looks, "end", () => end(id, instance));
    return check === null ? plan : { ...plan, next: readableFrom(ending) };
  }

  function planOfSlot(slot: string): Plan {
    const run = async () => {
      await slotEnd.conclude(slot);
    };
    return { due: slotEnd.isFree(slot) ? [{ name: "conclude", mark: slot, run }] : [] };
  }

  return {
    objects: () => [...resources.pending().map(objectOf), ...capacity.ending().map(objectOfSlot)],
    plan: (object) =>
      object.startsWith(ofSlot)
        ? planOfSlot(object.slice(ofSlot.length))
        : planOf(resources.find(object.slice(ofResource.length))!),
    beginReadings() {
      for (const id of resources.pending()) {
        try {
          change(id, (current) => beginReading(current, beginLooks(now())));
        } catch (error) {
          // The loop says which one is damaged, when it plans it.
          if ((error as Error).name !== "DamagedDocument") throw error;
        }
      }
    },
    linkOf,
    readInstance,
    reachAccount,
    async link(id) {
      const resource = resources.find(id)!;
      const reached = await reach(resource);
      return typeof reached === "string" ? null : linkOf(reached, id, resource.instance!);
    },
    async look(id) {
      const resource = resources.find(id)!;
      const { instance } = resource;
      if (instance === null || !isOperable(resource)) return;
      const looks = beginLooksLater(now());
      let isAlive = false;
      await deps.within(30, async () => {
        isAlive = (await readLife(id, instance)) === "alive";
        if (isAlive) await comeBack(id, instance);
      });
      // Only now is it something to find out, and the loop makes the other looks: one that runs at once did not come back from anywhere, and until
      // then nobody has a reason to stop using it.
      change(id, (current) => (isAlive ? current : beginReading(current, looks)));
    },
  };
}
