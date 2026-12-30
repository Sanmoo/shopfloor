import type { ConfigurationHold } from "@factory/administration/api/configuration-hold";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { SandboxProviders } from "@factory/administration/api/sandbox-providers";
import type { ResourceChanges } from "../api/resource-changes.ts";
import type { ContractItem, Refusal } from "../api/types.ts";
import { wait } from "../domain/blocked.ts";
import { retire } from "../domain/ending.ts";
import type { FailureCode, Image, Preparation } from "../domain/image.ts";
import type { Informed } from "../domain/informed.ts";
import {
  beginAgain,
  construct,
  constructionSeconds,
  factOf,
  fail,
  isStopped,
  judge,
  keepObject,
  refuse,
  refuseObject,
  secondsSince,
  sendObject,
  settle,
  untoldOf,
  verify,
} from "../domain/preparation.ts";
import type { Waiting } from "../domain/reason.ts";
import type { SoundFile } from "../domain/recipe.ts";
import {
  born,
  isInForce,
  isOpen,
  isOperable,
  type Resource,
  servedBy,
} from "../domain/resource.ts";
import { change as changeIn } from "./change.ts";
import type { ConstructionFiles } from "./construction-files.ts";
import type { ReadObject } from "./image-object.ts";
import type {
  ExecutionCapacityRepository,
  ImageRepository,
  ResourceRepository,
} from "./repositories.ts";
import type { Reached, Unreached } from "./resource-work.ts";
import type { Outputs, SandboxLink } from "./sandbox-link.ts";
import type { Transfers } from "./transfers.ts";

const ofImage = "image/";
export const objectOfImage = (id: string): string => `${ofImage}${id}`;
export const isOfImage = (object: string): boolean => object.startsWith(ofImage);

const verificationSeconds = 15 * 60;
const uploadSeconds = 5 * 60;
const outputBytes = 16 * 1024;
/** What the program still has, past the time of the script, to end it and answer. */
const graceSeconds = 5 * 60;
/** How long until the next look at what is not there yet. */
const lookSeconds = 10;

/** What the work loop runs. `mark`: what is pending. `signal`: the loop is stopping. */
type Operation = {
  readonly name: string;
  readonly mark: string;
  run(signal: AbortSignal): Promise<Again>;
};
type Again = undefined | { waitSeconds: number };

/** An answer out of form comes out of form again: it is not worth asking twice. */
const readable = <Answer>(work: Promise<Answer>) =>
  work.catch((error: Error) => ({ kind: "unreadable", detail: error.message }) as const);

/** Null: the step stopped, and goes on only when somebody asks. `waiting`: what holds its auxiliary. */
export const createCarried =
  (deps: {
    readonly capacity: ExecutionCapacityRepository;
    readonly resources: ResourceRepository;
  }) =>
  ({ preparation }: Image): { readonly waiting: Waiting | null } | null => {
    const { sponsor, auxiliary } = preparation;
    if (isStopped(preparation)) return null;
    if (!isInForce(deps.capacity.find(sponsor.slot), sponsor)) return null;
    if (auxiliary === null) return { waiting: null };
    const resource = deps.resources.find(auxiliary)!;
    return isOpen(resource) && resource.ending === null ? { waiting: resource.waiting } : null;
  };

/** With what the end of its auxiliary means. It comes from the records of both, and so no fall loses it. The end of the slot means nothing. */
export const createSettled =
  (deps: {
    readonly capacity: ExecutionCapacityRepository;
    readonly resources: ResourceRepository;
  }) =>
  (image: Image): Image => {
    const { sponsor, auxiliary } = image.preparation;
    if (auxiliary === null || !isInForce(deps.capacity.find(sponsor.slot), sponsor)) return image;
    const preparation = settle(image.preparation, deps.resources.find(auxiliary)!);
    return preparation === image.preparation ? image : { ...image, preparation };
  };

/** Takes each image to its end, one step after another, while the slot of its sponsor is in force. */
export function createImageWork(deps: {
  readonly capacity: ExecutionCapacityRepository;
  readonly images: ImageRepository;
  readonly resources: ResourceRepository;
  readonly configurationHold: ConfigurationHold;
  readonly operatingCondition: OperatingCondition;
  readonly sandboxProviders: SandboxProviders;
  readonly resourceChanges: Readonly<Record<Informed, ResourceChanges>>;
  readonly constructionFiles: ConstructionFiles;
  /** What `obtain` left to be constructed, until it is. After a fall, somebody has to ask again. */
  readonly declarations: Map<string, readonly SoundFile[]>;
  readonly carried: ReturnType<typeof createCarried>;
  readonly settled: ReturnType<typeof createSettled>;
  readonly transfers: Transfers;
  readonly reachAccount: (resource: Resource) => Promise<Reached | Unreached>;
  readonly readInstance: (
    reached: Reached,
    instance: string,
  ) => Promise<"alive" | "terminal" | "absent" | "failed">;
  readonly readObject: ReadObject;
  /** The last 16 KiB of a text of third parties. */
  readonly endOfText: (...pieces: readonly (string | Uint8Array)[]) => string;
  /** The program inside, reached with that key. */
  readonly linkOf: (reached: Reached, resource: string, instance: string) => SandboxLink;
  /** The mark of the Installation. */
  readonly mark: () => string;
  readonly newId: () => string;
  readonly now: () => string;
  /** The step was given up, and why. */
  readonly reportStop: (image: string, detail: string) => void;
}): { objects(): readonly string[]; plan(object: string): { readonly due: readonly Operation[] } } {
  const { images, resources, operatingCondition, constructionFiles, declarations, now } = deps;

  /** What broke comes at the end of the errors. With an old `docker` the step is in the other output. */
  const failed = ({ stdout, stderr }: Outputs, minutes: number | null): Refusal => ({
    type: "construction-failed",
    output: deps.endOfText(stdout, stderr),
    minutes,
  });
  const short = (item: ContractItem): ContractItem => ({
    ...item,
    detail: item.detail && deps.endOfText(item.detail),
  });

  /** Of the image while its step is still in that auxiliary: what comes late changes nothing. */
  function change(
    id: string,
    auxiliary: string | null,
    decide: (current: Preparation) => Preparation,
  ) {
    const image = images.find(id)!;
    if (image.preparation.auxiliary !== auxiliary) return;
    const preparation = decide(image.preparation);
    if (preparation === image.preparation) return;
    // Nothing waits in between: it is still the same one.
    images.update(id, () => ({
      aggregate: { ...image, preparation },
      answer: { kind: "changed" },
    }));
    // Until there is something constructed, it may have to begin again.
    if (preparation.step !== "construct" || preparation.refusal !== null) declarations.delete(id);
  }

  /** Why it waits, for who asks. */
  const note = (id: string, auxiliary: string | null, waiting: Waiting | null) =>
    change(id, auxiliary, (current) => wait(current, waiting, now()));

  function hold(id: string, auxiliary: string | null, waiting: Waiting) {
    note(id, auxiliary, waiting);
    return { waitSeconds: 60 };
  }

  /** The owner has no other sandbox, and the auxiliary before this one is over. */
  function isClear({ sponsor, before }: Preparation): boolean {
    return (
      !resources.hasOpen(sponsor.owner) && (before === null || !isOpen(resources.find(before)!))
    );
  }

  /** Records the instance where the step will run. From there on it lives as the others do. */
  async function register(id: string): Promise<Again> {
    const { result } = await deps.configurationHold.whileUnchanged(async () => {
      const configured = await deps.sandboxProviders.current();
      // The last question: the Configuration is held, and a stop may begin at any time.
      const condition = await operatingCondition.check({ act: "start" });
      // From here on nothing waits.
      if (condition.kind === "withheld") return hold(id, null, "withheld");
      const image = images.find(id)!;
      const { sponsor, number, step } = image.preparation;
      const providers = configured.kind === "configured" ? configured.providers : [];
      // Who asks hears that the slot does not serve.
      const capacity = deps.capacity.find(sponsor.slot);
      if (servedBy(capacity, sponsor, providers) === null) return { waitSeconds: 60 };
      if (!isClear(image.preparation)) return undefined;
      const auxiliary = deps.newId();
      const request = { ...sponsor, id: null, image: { image: id, preparation: number } };
      // If it falls in between, nobody names that resource, and it ends without having been created.
      resources.create(auxiliary, {
        aggregate: born(auxiliary, request, image.provider, step),
        answer: { kind: "registered" },
      });
      change(id, null, (current) => ({ ...current, auxiliary, waiting: null }));
      return undefined;
    });
    return result;
  }

  /** The step, inside its auxiliary. All that it asks for has an identity, and after a fall it is found again. */
  async function advance(id: string, auxiliary: string, signal: AbortSignal): Promise<Again> {
    const resource = resources.find(auxiliary)!;
    const instance = resource.instance!;
    const { step, object } = images.find(id)!.preparation;
    /** The slot is in force, and the image still counts on this auxiliary. */
    function isCarried() {
      const image = images.find(id)!;
      return image.preparation.auxiliary === auxiliary && deps.carried(image) !== null;
    }
    async function goesOn() {
      const condition = await operatingCondition.check({ act: "finish" });
      return !signal.aborted && condition.kind === "allowed" && isCarried();
    }

    /** Nobody waits for the step any more, and it says nothing of the image. When only the loop stops, the next start finds the step as it is. */
    function leave(): undefined {
      if (signal.aborted) return;
      deps.reportStop(id, "nobody waits for it any more");
      changeIn(resources, auxiliary, (current) => retire(current, now()));
    }

    async function giveUp(code: FailureCode, detail: string): Promise<undefined> {
      if (!(await goesOn())) return leave();
      deps.reportStop(id, detail);
      change(id, auxiliary, (current) => fail(current, code));
      return undefined;
    }

    /** `there`: the machine still runs, and the step is still wanted. */
    async function lookAtMachine(): Promise<"there" | Again> {
      const reached = await deps.reachAccount(resource);
      if (typeof reached === "string") return hold(id, auxiliary, reached);
      const seen = await deps.readInstance(reached, instance);
      if (!(await goesOn())) return leave();
      if (seen === "alive") return "there";
      if (seen === "failed") return hold(id, auxiliary, "provider-silent");
      return await giveUp("step-lost", `the machine is ${seen}`);
    }

    /** A machine that is being taken away breaks what runs inside, and that is not of the files. Asked again, the program says the same. */
    async function blame(refusal: Refusal): Promise<Again> {
      const seen = await lookAtMachine();
      if (seen !== "there") return seen;
      change(id, auxiliary, (current) => refuse(current, refusal));
      return undefined;
    }

    /** `since` and `seconds`: past them the program is not waited for any more. */
    async function callAgain(
      link: SandboxLink,
      detail: string,
      since: string,
      seconds: number,
    ): Promise<Again> {
      // The program is silent also when it was this that gave up, and then the provider has nothing to say.
      if (!(await goesOn())) return leave();
      const seen = await lookAtMachine();
      if (seen !== "there") return seen;
      if (secondsSince(since, now()) >= seconds) return await giveUp("step-lost", detail);
      // A machine that the provider started again has its disk, and not the program. If it already runs, nothing changes.
      await link.start();
      return { waitSeconds: lookSeconds };
    }

    async function constructIn(reached: Reached): Promise<Again> {
      const link = deps.linkOf(reached, auxiliary, instance);
      if (images.find(id)!.preparation.constructingSince === null) {
        const files = declarations.get(id);
        // A fall lost them, and they come when somebody asks again. A stop does not wait for that.
        if (files === undefined) return { waitSeconds: 60 };
        const placed = await deps.transfers.using(async (from) => {
          await constructionFiles.pack(files, from);
          return await link.unpack({ from, path: "/build/context", seconds: uploadSeconds });
        });
        if (placed.kind === "unreachable") {
          return await callAgain(link, placed.detail, resource.creation!.at, constructionSeconds);
        }
        if (placed.kind === "denied")
          return await giveUp("step-lost", `the files: ${placed.detail}`);
        change(id, auxiliary, (current) => ({ ...current, constructingSince: now() }));
      }
      const command = {
        // Each auxiliary runs only this one.
        id: "construct",
        invocation: null,
        argv: ["sh", "-c", reached.provider.script],
        cwd: "/",
        seconds: constructionSeconds,
        maxOutputBytes: outputBytes,
      };
      const ran = await readable(link.run(command, goesOn));
      const { constructingSince } = images.find(id)!.preparation;
      switch (ran.kind) {
        case "finished":
          return ran.exitCode === 0 ? await save() : await blame(failed(ran, null));
        case "timed-out":
          return await blame(failed(ran, constructionSeconds / 60));
        case "unreachable": {
          // Whoever comes back late still hears how the script ended.
          const seconds = constructionSeconds + graceSeconds;
          return await callAgain(link, ran.detail, constructingSince!, seconds);
        }
        case "unreadable":
        case "not-started":
          return await giveUp("step-lost", `the script: ${ran.kind}: ${ran.detail}`);
        case "lost":
        case "interrupted":
          return await giveUp("step-lost", `the script: ${ran.kind}`);
      }
    }

    async function save(): Promise<Again> {
      // The key and the account may have changed since the script began.
      const reached = await deps.reachAccount(resource);
      if (typeof reached === "string") return hold(id, auxiliary, reached);
      const name = `factory-${deps.mark()}-${deps.newId()}`;
      const condition = await operatingCondition.check({ act: "finish" });
      if (signal.aborted || condition.kind === "withheld" || !isCarried()) return leave();
      // From here until the request leaves nothing waits.
      change(id, auxiliary, (current) => sendObject(current, name, now()));
      const answer = await reached.provider.save(reached.access, instance, name);
      if (answer.kind === "accepted") change(id, auxiliary, keepObject);
      // Without an answer it may be there: from now on it is only looked for.
      if (answer.kind !== "refused") return undefined;
      if (answer.cause === "failure") {
        change(id, auxiliary, refuseObject);
        return await giveUp("provider-failure", "the provider refused to save it");
      }
      change(id, auxiliary, (current) => {
        const refused = wait(refuseObject(current), "provider-limit", now());
        const isLate = secondsSince(current.constructingSince!, now()) >= constructionSeconds;
        return isLate ? beginAgain(refused, "provider-limit") : refused;
      });
      return { waitSeconds: 60 };
    }

    async function awaitObject(): Promise<Again> {
      const image = images.find(id)!;
      const seen = await deps.readObject(image);
      if (seen.kind === "usable") {
        change(id, auxiliary, (current) => construct(current, seen.snapshot));
        return undefined;
      }
      if (seen.kind === "unread") return hold(id, auxiliary, seen.waiting);
      note(id, auxiliary, null);
      if (seen.kind === "not-yet") change(id, auxiliary, keepObject);
      const { constructingSince, objectSince } = image.preparation;
      // A script that took almost all of the time still leaves the window to what it made.
      const isPast = secondsSince(objectSince!, now()) >= seen.windowMinutes * 60;
      const isLate = secondsSince(constructingSince!, now()) >= constructionSeconds;
      if (isPast && (isLate || seen.kind === "absent")) {
        return await giveUp("step-lost", `the object is ${seen.kind}`);
      }
      return { waitSeconds: lookSeconds };
    }

    async function verifyIn(reached: Reached): Promise<Again> {
      const link = deps.linkOf(reached, auxiliary, instance);
      change(id, auxiliary, (current) =>
        current.verifyingSince === null ? { ...current, verifyingSince: now() } : current,
      );
      const since = images.find(id)!.preparation.verifyingSince!;
      // Whoever comes back late still hears a report that is ready.
      const seconds = Math.max(verificationSeconds - secondsSince(since, now()), lookSeconds);
      const answer = await readable(link.verify({ seconds }, goesOn));
      if (answer.kind === "unreachable") {
        return await callAgain(link, answer.detail, since, verificationSeconds);
      }
      if (answer.kind === "unreadable")
        return await giveUp("step-lost", `the report: ${answer.detail}`);
      switch (judge(answer.items, await constructionFiles.contract())) {
        case "met":
          change(id, auxiliary, verify);
          return undefined;
        case "unmet":
          return await blame({ type: "contract-unmet", items: answer.items.map(short) });
        case "incomplete":
          return await giveUp("step-lost", "the report does not have every item");
      }
    }

    if (!(await goesOn())) return leave();
    if (step === "construct" && object !== null) return await awaitObject();
    const reached = await deps.reachAccount(resource);
    if (typeof reached === "string") return hold(id, auxiliary, reached);
    // Another slot may have taken the step over meanwhile.
    if (!isCarried()) return leave();
    note(id, auxiliary, null);
    return await (step === "construct" ? constructIn(reached) : verifyIn(reached));
  }

  /** A stop does not wait for a step, which may take half an hour: what it was doing is found again by its identity. */
  async function advanceUntil(id: string, auxiliary: string, signal: AbortSignal): Promise<Again> {
    const { promise: stopped, resolve } = Promise.withResolvers<undefined>();
    const leave = () => resolve(undefined);
    signal.addEventListener("abort", leave);
    try {
      return await Promise.race([advance(id, auxiliary, signal), stopped]);
    } finally {
      signal.removeEventListener("abort", leave);
    }
  }

  function noticesOf(id: string, image: Image): readonly Operation[] {
    const { sponsor } = image.preparation;
    const fact = factOf(image.preparation);
    return untoldOf(image).map((name) => ({
      name: `tell-${name}`,
      mark: fact,
      async run() {
        await deps.resourceChanges[name].changed({ owner: sponsor.owner });
        // Meanwhile there may be another fact, and that one is still due.
        images.update(id, (current) => ({
          aggregate: { ...current, told: { ...current.told, [name]: fact } },
          answer: { kind: "told" },
        }));
        return undefined;
      },
    }));
  }

  function stepsOf(id: string, image: Image): readonly Operation[] {
    const { preparation } = image;
    const { state, step, auxiliary, constructingSince, object, number } = preparation;
    const mark = [number, step, auxiliary, object].join("/");
    const settled = deps.settled(image);
    if (settled !== image) {
      const run = async () => {
        change(id, auxiliary, () => deps.settled(images.find(id)!).preparation);
        return undefined;
      };
      return [{ name: "settle", mark, run }];
    }
    if (state !== "under-way" || deps.carried(image) === null) return [];
    if (auxiliary === null) {
      const isMissing = step === "construct" && constructingSince === null && !declarations.has(id);
      return !isMissing && isClear(preparation)
        ? [{ name: "register", mark, run: () => register(id) }]
        : [];
    }
    if (!isOperable(resources.find(auxiliary)!)) return [];
    return [{ name: "advance", mark, run: (signal) => advanceUntil(id, auxiliary, signal) }];
  }

  return {
    objects: () => images.pending().map(objectOfImage),
    plan(object) {
      const id = object.slice(ofImage.length);
      const image = images.find(id)!;
      return { due: [...noticesOf(id, image), ...stepsOf(id, image)] };
    },
  };
}
