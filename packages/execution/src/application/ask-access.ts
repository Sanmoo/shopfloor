import type { Definition } from "@factory/definition/api/types";
import type { AccessGrants, GrantItem, GrantRefusal } from "@factory/resources/api/access-grants";
import type { Fact } from "../api/types.ts";
import { nameGrant } from "../domain/beginning.ts";
import type { AccessRefusal } from "../domain/invocation.ts";
import type { Profile } from "../domain/process.ts";
import type { OfferedProfile } from "./agent-port.ts";
import type { Models } from "./choose-profile.ts";
import { type BoundActivity, Held, type Pass } from "./pass.ts";

type Cause = GrantRefusal["cause"];
/** The credentials of one agent process, by where they are in this machine. */
export type Access = {
  readonly offer: (profile: Profile) => OfferedProfile;
  /** null: the server needs none. */
  readonly tokenOf: (server: string) => string | null;
};

const notAllowed: Fact = {
  code: "reserved-or-malformed",
  text: "A credencial é reservada ou está malformada.",
};
/** What the team reads. */
const facts: Readonly<Record<Cause, Fact>> = {
  "not-provisioned": { code: "not-provisioned", text: "A credencial não está configurada." },
  reserved: notAllowed,
  malformed: notAllowed,
  "destination-forbidden": {
    code: "destination-not-allowed",
    text: "A Definição não permite enviar dados deste repositório a esse destino.",
  },
};
/** What an agent reads about another one that it called. */
const reasons: Readonly<Record<Cause, string>> = {
  "not-provisioned": "the credential of its model is not set up",
  reserved: "the credential of its model may not be used",
  malformed: "the credential of its model may not be used",
  "destination-forbidden": "the data of this repository may not go to its model",
};
const anotherLogin: Fact = {
  code: "another-login",
  text: "another Anthropic login is in use by this process",
};

const loginOf = ({ provider, credential }: Profile) => JSON.stringify([provider, credential]);
const modelItem = ({ provider, credential }: Profile): GrantItem => ({
  name: "model",
  purpose: "model",
  reference: credential,
  destination: provider,
});
const itemOfServer = (server: string) => `mcp:${server}`;

/** The servers of the agent and of the ones that it may call. */
function serverItems({ step, definition }: BoundActivity): readonly GrantItem[] {
  const { agents, mcpServers } = definition;
  const { [step.agent]: own } = agents;
  const names = [own!, ...own!.delegates.map((name) => agents[name]!)].flatMap(({ mcp }) =>
    Object.keys(mcp),
  );
  return [...new Set(names)].map((server) => ({
    name: itemOfServer(server),
    purpose: "mcp",
    // Without a credential, only its destination is checked.
    reference: mcpServers[server]!.credential,
    destination: server,
  }));
}

/** Of all of them, the team fixes the first one, and reads about the next when it asks again. */
function impedimentOf(
  [refusal]: readonly GrantRefusal[],
  { model }: Profile,
  servers: Definition["mcpServers"],
): AccessRefusal {
  const { name, cause } = refusal!;
  const server = Object.keys(servers).find((each) => itemOfServer(each) === name);
  return {
    kind: "impeded",
    fact: facts[cause],
    resource:
      server === undefined
        ? { kind: "resource", type: "model", name: model }
        : { kind: "resource", type: "mcp-server", name: server },
  };
}

/** Asks for what the process of an invocation may use, and nothing more. Each identity is recorded before it is asked for. */
export const createAskAccess =
  ({
    accessGrants,
    newId,
    log,
  }: {
    readonly accessGrants: AccessGrants;
    readonly newId: () => string;
    readonly log: (entry: { code: string } & Record<string, unknown>) => void;
  }) =>
  async (
    pass: Pass,
    activity: BoundActivity,
    {
      invocation,
      models: { profile, delegates },
      restrictions,
    }: {
      readonly invocation: string;
      readonly models: Models;
      /** They go in every one of them. */
      readonly restrictions: readonly (readonly string[])[];
    },
  ): Promise<Access | AccessRefusal> => {
    const { agent } = activity.step;
    const { mcpServers } = activity.definition;

    async function grant(items: readonly GrantItem[]) {
      const id = newId();
      pass.record((run) => nameGrant(run, invocation, id));
      const owner = { type: "work", unit: pass.run().request.unit } as const;
      const answer = await pass.ask(() => accessGrants.grant({ id, owner, items, restrictions }));
      // After an order, who ends the invocation may have ended this one before it was given.
      const over = pass.held();
      if (over) throw new Held(over);
      if (answer.kind === "ended" || answer.kind === "conflict")
        throw new Error(`the access ${id}, which nobody asked for before, is ${answer.kind}`);
      if (answer.kind !== "granted")
        log({ code: "access-refused", invocation, refusals: answer.refusals });
      return answer;
    }

    const own = await grant([modelItem(profile), ...serverItems(activity)]);
    if (own.kind === "next-profile") return { kind: "next-profile", agent };
    if (own.kind === "impeded") return impedimentOf(own.refusals, profile, mcpServers);

    const offers = new Map<string, Omit<OfferedProfile, "profile">>([
      [loginOf(profile), { credential: own.paths["model"]!, unavailable: null }],
    ]);
    for (const other of [...delegates.values()].flatMap(({ profiles }) => profiles)) {
      const login = loginOf(other);
      if (offers.has(login)) continue;
      // The process has only one folder for the login of a provider.
      if (other.provider === profile.provider) {
        offers.set(login, {
          credential: null,
          unavailable: { advances: true, fact: anotherLogin },
        });
        continue;
      }
      const answer = await grant([modelItem(other)]);
      if (answer.kind === "granted") {
        offers.set(login, { credential: answer.paths["model"]!, unavailable: null });
        continue;
      }
      const { cause } = answer.refusals[0]!;
      const advances = answer.kind === "next-profile";
      const fact = { code: cause, text: reasons[cause] };
      offers.set(login, { credential: null, unavailable: { advances, fact } });
    }
    return {
      offer: (asked) => ({ profile: asked, ...offers.get(loginOf(asked))! }),
      tokenOf: (server) => own.paths[itemOfServer(server)] ?? null,
    };
  };
