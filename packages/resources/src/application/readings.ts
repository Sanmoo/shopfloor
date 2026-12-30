import type { SandboxProviders } from "@factory/administration/api/sandbox-providers";
import type { ImageList } from "../api/image-list.ts";
import type { OwnerResources } from "../api/owner-resources.ts";
import type { ResourceAttention } from "../api/resource-attention.ts";
import type { SlotOccupation } from "../api/slot-occupation.ts";
import type { Reason } from "../api/types.ts";
import type { Image } from "../domain/image.ts";
import { blockedIssues, issuesOf, type Stuck } from "../domain/issue.ts";
import { isIn } from "../domain/preparation.ts";
import { reasonOf, type Waiting } from "../domain/reason.ts";
import { isInForce, isOpen, type Resource } from "../domain/resource.ts";
import { missingOf, viewOf } from "../domain/resource-view.ts";
import type {
  ExecutionCapacityRepository,
  Found,
  ImageRepository,
  ResourceRepository,
} from "./repositories.ts";

const readable = <Aggregate>(found: readonly Found<Aggregate>[]) =>
  found.flatMap((one) => ("aggregate" in one ? [one] : []));

/** What a sandbox misses. When what it says is lost, nothing proves that it stopped. */
export const missingIn = (found: Found<Resource>): readonly Reason[] =>
  "damaged" in found ? [reasonOf("cessation-unconfirmed")] : missingOf(found.aggregate);

/** What the team sees. Everything comes from the records of now, and nothing is kept. */
export function createReadings(deps: {
  readonly capacity: ExecutionCapacityRepository;
  readonly images: ImageRepository;
  readonly resources: ResourceRepository;
  readonly sandboxProviders: SandboxProviders;
  /** Null: nobody carries the step of that image. */
  readonly carried: (image: Image) => { readonly waiting: Waiting | null } | null;
  readonly now: () => string;
}): {
  readonly ownerResources: OwnerResources;
  readonly slotOccupation: SlotOccupation;
  readonly imageList: ImageList;
  readonly resourceAttention: ResourceAttention;
} {
  const { capacity, images, resources } = deps;

  async function configured() {
    const current = await deps.sandboxProviders.current();
    return current.kind === "configured" ? current.providers : [];
  }

  return {
    ownerResources: {
      read: async ({ owner }) => ({
        kind: "read",
        resources: resources.ofOwner(owner).map(viewOf),
      }),
    },
    slotOccupation: {
      async read() {
        const providers = await configured();
        // From here on nothing waits: it is all of one instant.
        const taken = capacity.inForce();
        return {
          kind: "read",
          total: {
            limit: providers.reduce((sum, provider) => sum + provider.capacity, 0),
            taken: taken.length,
          },
          slots: taken.map(({ id, owner, provider, state, since }) => ({
            owner,
            provider,
            state,
            since,
            waiting: resources.inSlot(id).flatMap(missingIn),
          })),
        };
      },
    },
    imageList: {
      async list() {
        const providers = await configured();
        // From here on nothing waits: it is all of one instant.
        const uses = resources.uses();
        const viewsOf = ({ id, aggregate }: { readonly id: string; readonly aggregate: Image }) =>
          [...aggregate.former, aggregate.preparation].map((preparation) => {
            const { number, account, state, step, object, objects, refusal } = preparation;
            const provider = providers.find(({ name }) => name === aggregate.provider);
            const use = uses.find((one) => one.image === id && one.preparation === number);
            return {
              image: id,
              preparation: number,
              provider: aggregate.provider,
              object,
              leftovers: objects.filter((name) => name !== object),
              state,
              step: state === "under-way" ? step : null,
              refusal,
              outOfReach: provider === undefined || !isIn(account, provider),
              lastUsedAt: use?.lastUsedAt ?? null,
              inUse: use?.isInUse ?? false,
            };
          });
        return { kind: "read", preparations: readable(images.all()).flatMap(viewsOf) };
      },
    },
    resourceAttention: {
      async list() {
        const now = deps.now();
        const found = resources.all();
        const open = readable(found).flatMap(({ aggregate }) =>
          isOpen(aggregate) ? aggregate : [],
        );
        const damaged = new Set(found.flatMap((one) => ("damaged" in one ? one.id : [])));
        const stuckIn = (isAuxiliary: boolean): readonly Stuck[] =>
          open.flatMap(({ provider, auxiliary, blocked, ending }) =>
            blocked && ending === null && (auxiliary !== null) === isAuxiliary
              ? { provider, blocked }
              : [],
          );
        const stuckImages = readable(images.all()).flatMap(({ aggregate }): readonly Stuck[] => {
          const { provider, preparation, unread } = aggregate;
          if (unread && isInForce(capacity.find(unread.sponsor.slot), unread.sponsor)) {
            return [{ provider, blocked: unread.blocked }];
          }
          const { blocked, auxiliary, state } = preparation;
          if (blocked === null || state !== "under-way") return [];
          // Of a step that stopped, or whose auxiliary cannot be read, nobody tries again.
          if (auxiliary !== null && damaged.has(auxiliary)) return [];
          return deps.carried(aggregate) ? [{ provider, blocked }] : [];
        });
        return {
          kind: "read",
          issues: [
            ...open.flatMap((resource) => issuesOf(resource, now)),
            ...blockedIssues("sandbox-creation-blocked", stuckIn(false), now),
            ...blockedIssues("image-construction-blocked", [...stuckIn(true), ...stuckImages], now),
          ],
        };
      },
    },
  };
}
