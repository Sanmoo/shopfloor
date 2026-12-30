import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { OwnerResources, ResourceView } from "../src/api/owner-resources.ts";
import type { Owner, Reason } from "../src/api/types.ts";

type Listed = Awaited<ReturnType<OwnerResources["read"]>>;
export type SituationOfResource = ResourceView["state"] | "constructing";

const missing: Readonly<Record<string, Reason>> = {
  limit: {
    code: "provider-limit",
    text: "O provedor recusou por cota, crédito ou armazenamento.",
  },
  constructing: { code: "constructing", text: "A imagem está sendo construída." },
  use: { code: "use-open", text: "Execução ainda usa a Sandbox." },
  preservation: { code: "preservation-open", text: "O progresso ainda não está guardado." },
  cessation: {
    code: "cessation-unconfirmed",
    text: "O provedor não confirmou o fim da Sandbox.",
  },
};
const both = ["use", "preservation"] as const;
/** What is read in each situation. `constructing`: an auxiliary one. */
export const situations: Readonly<
  Record<SituationOfResource, Omit<ResourceView, "resource" | "provider">>
> = {
  requested: { state: "requested", openProtections: both, waiting: [missing["limit"]!] },
  active: {
    state: "active",
    openProtections: both,
    waiting: [missing["use"]!, missing["preservation"]!],
  },
  ending: { state: "ending", openProtections: [], waiting: [missing["cessation"]!] },
  ended: { state: "ended", openProtections: [], waiting: [] },
  absent: { state: "absent", openProtections: [], waiting: [] },
  "not-created": { state: "not-created", openProtections: [], waiting: [] },
  constructing: { state: "active", openProtections: both, waiting: [missing["constructing"]!] },
};

export type OwnerResourcesSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<OwnerResources>;
  /** W1 has one sandbox, in the provider `main`, in that situation. Gives back its identity. */
  reach: (situation: SituationOfResource) => Promise<string>;
};
const ownerOf = (unit: string): Owner => ({ type: "work", unit });

const readsOneThatIs =
  (situation: SituationOfResource) =>
  async ({ open, reach }: OwnerResourcesSetup): Promise<Listed> => {
    const resource = await reach(situation);
    const answer = await (await open()).read({ owner: ownerOf("W1") });
    const view = { resource, provider: "main", ...situations[situation] };
    assert.deepEqual(answer, { kind: "read", resources: [view] });
    return answer;
  };

export const ownerResourcesContractTests = contractTests<OwnerResources, OwnerResourcesSetup>(
  "owner-resources",
  "provided",
  {
    read: {
      read: {
        "an owner without any, while another one has": async ({ open, reach }) => {
          await reach("requested");
          const answer = await (await open()).read({ owner: ownerOf("W2") });
          assert.deepEqual(answer, { kind: "read", resources: [] });
          return answer;
        },
        "asked for, and the provider has no room": readsOneThatIs("requested"),
        "in use": readsOneThatIs("active"),
        "ending, and the provider did not confirm it": readsOneThatIs("ending"),
        "over, and the provider still shows it": readsOneThatIs("ended"),
        "over, and the provider does not have it": readsOneThatIs("absent"),
        "never created": readsOneThatIs("not-created"),
        "one that constructs the image": readsOneThatIs("constructing"),
      },
    },
  },
);

/** `kept`: the ones of each unit. */
export function ownerResourcesStandIn(): OwnerResources & {
  readonly kept: Map<string, readonly ResourceView[]>;
} {
  const kept = new Map<string, readonly ResourceView[]>();
  return {
    kept,
    read: async ({ owner }) => ({ kind: "read", resources: kept.get(owner.unit) ?? [] }),
  };
}
