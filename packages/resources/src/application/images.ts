import type { ConfigurationHold } from "@factory/administration/api/configuration-hold";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { SandboxProviders } from "@factory/administration/api/sandbox-providers";
import type { Images } from "../api/images.ts";
import { blockedAfter } from "../domain/blocked.ts";
import { problemsOf } from "../domain/declaration.ts";
import type { Image, Sponsor } from "../domain/image.ts";
import { obtain, type ObtainAnswer, waitFor } from "../domain/preparation.ts";
import type { Waiting } from "../domain/reason.ts";
import { recipeOf, type SoundFile } from "../domain/recipe.ts";
import { isInForce, servedBy } from "../domain/resource.ts";
import type { ConstructionFiles } from "./construction-files.ts";
import type { ReadObject } from "./image-object.ts";
import type {
  ExecutionCapacityRepository,
  ImageRepository,
  ResourceRepository,
} from "./repositories.ts";

type Request = Parameters<Images["obtain"]>[0];

/** Null: the reading concluded. */
function waitingOf(seen: Awaited<ReturnType<ReadObject>>): Waiting | null {
  if (seen.kind === "unread") return seen.waiting;
  return seen.kind === "not-yet" ? "provider-silent" : null;
}

export function createImages(deps: {
  readonly capacity: ExecutionCapacityRepository;
  readonly images: ImageRepository;
  readonly resources: ResourceRepository;
  readonly configurationHold: ConfigurationHold;
  readonly operatingCondition: OperatingCondition;
  readonly sandboxProviders: SandboxProviders;
  readonly constructionFiles: ConstructionFiles;
  readonly readObject: ReadObject;
  /** The Declarations that are still to be constructed, by the image. The records do not have them: every request brings them again. */
  readonly declarations: Map<string, readonly SoundFile[]>;
  /** Null: the step stopped, and goes on only when somebody asks. `waiting`: what holds its auxiliary. */
  readonly carried: (image: Image) => { readonly waiting: Waiting | null } | null;
  /** With what the end of its auxiliary means, which may not be in the record yet. */
  readonly settled: (image: Image) => Image;
  readonly now: () => string;
  readonly sha256: (content: string | Uint8Array) => string;
  /** There is something to do with this image. */
  readonly wake: (id: string) => void;
}): Images {
  const { capacity, images, resources, declarations, sha256 } = deps;

  /** Whether the construction was missing these files. */
  function keep(id: string, image: Image | undefined, files: readonly SoundFile[]): boolean {
    if (image?.preparation.step !== "construct" || declarations.has(id)) return false;
    if (image.preparation.constructingSince !== null) return false;
    declarations.set(id, files);
    return true;
  }

  /** What the reading says to the team: nobody but who asks reads what is ready. */
  function note(id: string, sponsor: Sponsor, waiting: Waiting | null) {
    const { unread } = images.find(id)!;
    const isKnown =
      unread !== null && isInForce(capacity.find(unread.sponsor.slot), unread.sponsor);
    const blocked = blockedAfter(isKnown ? unread.blocked : null, waiting, deps.now());
    if (blocked === (unread?.blocked ?? null)) return;
    images.update(id, (current) => ({
      aggregate: { ...current, unread: blocked && { sponsor, blocked } },
      answer: { kind: "noted" },
    }));
  }

  function save(id: string, aggregate: Image, isNew: boolean) {
    const saved = { aggregate, answer: { kind: "saved" } };
    if (isNew) images.create(id, saved);
    else images.update(id, () => saved);
  }

  /** Decides with everything held still. `image`: the one whose object is to be read. */
  async function decide(
    { owner, slot, files, supersedes }: Request,
    looked: Parameters<typeof obtain>[1]["looked"],
  ): Promise<ObtainAnswer | { readonly kind: "read"; readonly id: string; readonly image: Image }> {
    const part = await deps.constructionFiles.factoryPart();
    const { result } = await deps.configurationHold.whileUnchanged(async () => {
      const configured = await deps.sandboxProviders.current();
      // The last question: the Configuration is held, and a stop may begin at any time.
      const condition = await deps.operatingCondition.check({ act: "start" });
      // From here on nothing waits.
      const providers = configured.kind === "configured" ? configured.providers : [];
      const provider = servedBy(capacity.find(slot), { slot, owner }, providers);
      if (provider === null) return { kind: "slot-unusable" } as const;
      const { name, type, project, region } = provider;
      const sound = files as readonly SoundFile[];
      const recipe = recipeOf(sound, { ...part, type }, sha256);
      // Two requests of the same content are always about the same record.
      const id = sha256(`${name}\n${recipe}\n`);
      const found = images.find(id);
      const image = found && deps.settled(found);
      const decided = obtain(image, {
        id,
        provider: name,
        recipe,
        account: { project, region },
        sponsor: { owner, slot },
        supersedes,
        isWithheld: condition.kind === "withheld",
        hasPrevious: resources.hasOpen(owner),
        carried: image ? deps.carried(image) : null,
        looked,
      });
      const { image: aggregate, answer } = decided;
      if (aggregate) save(id, aggregate, image === undefined);
      const isMissing = keep(id, aggregate ?? image, sound);
      if (aggregate || isMissing) deps.wake(id);
      return answer.kind === "read" ? ({ kind: "read", id, image: image! } as const) : answer;
    });
    return result;
  }

  return {
    async obtain(request) {
      const problems = problemsOf(request.files);
      if (problems.length > 0) return { kind: "invalid", problems };
      for (let looked: Parameters<typeof decide>[1] = null; ;) {
        const decided = await decide(request, looked);
        if (decided.kind !== "read") return decided;
        const { id, image } = decided;
        const { number, state } = image.preparation;
        const seen = await deps.readObject(image);
        const waiting = waitingOf(seen);
        note(id, { owner: request.owner, slot: request.slot }, waiting);
        if (seen.kind === "usable" && state === "ready") {
          return { kind: "ready", image: { image: id, preparation: number } };
        }
        if (waiting) return waitFor(image, waiting);
        looked = { number, isThere: seen.kind === "usable" };
      }
    },
  };
}
