import type { InstallationChanges } from "@factory/administration/api/installation-changes";
import type { Act, OperatingCondition } from "@factory/administration/api/operating-condition";
import type { RecordsClosure } from "@factory/administration/api/records-closure";
import type { SafeStop } from "@factory/administration/api/safe-stop";
import type { Item } from "@factory/administration/api/types";
import type { ResourceChanges } from "@factory/resources/api/resource-changes";
import type { SandboxSituation, Situation } from "@factory/resources/api/sandbox-situation";
import { noteSituation, requireEnd, requireEndByOrder } from "../domain/cessation.ts";
import type { Consumer } from "../domain/events.ts";
import type { Invocation } from "../domain/invocation.ts";
import type { Run } from "../domain/run.ts";
import { askAlone } from "../domain/stop-acts.ts";
import { changeAndHalt } from "./halt.ts";
import type { FoundRun, RunRepository, Supervisors, TechnicalRecords } from "./ports.ts";
import { unprovenOf } from "./unproven.ts";

/** Why the agents of a sandbox have to end. null: they go on. */
const causes = {
  alive: null,
  verifying: "sandbox-silent",
  ceased: "sandbox-lost",
} as const satisfies Record<Situation["kind"], string | null>;

const unproven = {
  process: {
    cause: "O processo do agente ainda não terminou.",
    action: "A Factory continua conferindo. Se demorar, encerre o processo na máquina.",
  },
  tool: {
    cause: "Uma ferramenta da Factory ainda não respondeu.",
    action: "A Factory continua conferindo.",
  },
};
const contexts: Readonly<Record<Consumer, string>> = {
  steering: "Condução",
  engineering: "Engenharia",
};

const subjectOf = (run: string) => `Execução do processo ${run}`;
const howToRepair = "Siga «Registro estragado», no guia de instalação.";
const unreadable = (run: string) => `O registro da Execução do processo ${run} não pode ser lido.`;
const itemOfDamaged = (run: string): Item => ({
  subject: subjectOf(run),
  cause: unreadable(run),
  action: howToRepair,
});

/** What is missing in these runs. null: nothing. With a damaged one, nobody knows, unless something is missing in another. */
function missingIn(
  found: readonly FoundRun[],
  itemsOf: (id: string, run: Run) => readonly Item[],
):
  | { readonly kind: "pending"; readonly items: readonly Item[] }
  | { readonly kind: "inconclusive"; readonly reason: string }
  | null {
  const items = found.flatMap((each) => ("run" in each ? itemsOf(each.id, each.run) : []));
  const damaged = found.flatMap((each) => ("damaged" in each ? [each.id] : []));
  if (items.length > 0)
    return { kind: "pending", items: [...items, ...damaged.map(itemOfDamaged)] };
  if (damaged.length === 0) return null;
  return { kind: "inconclusive", reason: [...damaged.map(unreadable), howToRepair].join(" ") };
}

/** What a run still has to do, with a Controller, before its records are closed. */
function dueIn(id: string, { outcome, owed }: Run): readonly Item[] {
  const subject = subjectOf(id);
  const waiting = (Object.keys(contexts) as Consumer[]).filter((consumer) =>
    owed.some(({ owedTo }) => owedTo.includes(consumer)),
  );
  return [
    ...(outcome === null
      ? [
          {
            subject,
            cause: "Ainda não terminou.",
            action: "Inicie o Controlador e encerre o Trabalho.",
          },
        ]
      : []),
    ...waiting.map((consumer) => ({
      subject,
      cause: `Falta avisar ${contexts[consumer]}.`,
      action: "Inicie o Controlador.",
    })),
  ];
}

/** What Administration and Resources tell, and what Administration asks before it lets the Controller go, and before it closes the records. */
export function createParticipation(deps: {
  readonly runs: RunRepository;
  readonly records: TechnicalRecords;
  readonly supervisors: Supervisors;
  readonly operatingCondition: OperatingCondition;
  readonly sandboxSituation: SandboxSituation;
  readonly newId: () => string;
  readonly now: () => string;
  /** The loop has something new to do. */
  readonly wake: () => void;
}): {
  readonly installationChanges: InstallationChanges;
  readonly safeStop: SafeStop;
  readonly recordsClosure: RecordsClosure;
  readonly resourceChanges: ResourceChanges;
} {
  const { runs, records, now, wake } = deps;
  function agentOf(invocation: Invocation): readonly Item[] {
    const missing = unprovenOf(deps.supervisors, invocation);
    return missing ? [{ subject: `Invocação ${invocation.id}`, ...unproven[missing] }] : [];
  }
  const agentsOf = (_id: string, { invocations }: Run) => invocations.flatMap(agentOf);
  const isWithheld = async (act: Act) =>
    (await deps.operatingCondition.check({ act })).kind === "withheld";

  // A damaged record takes no order. To fail because of it would keep every other agent from stopping, and the stop from ending.
  return {
    installationChanges: {
      async changed() {
        const [start, finish, cease] = await Promise.all([
          isWithheld("start"),
          isWithheld("finish"),
          isWithheld("cease"),
        ]);
        // First of all: from here on, nothing begins, also if the process falls before the end of this.
        records.restrict({ start, finish });
        if (!cease) {
          const end = { at: now(), cause: "installation" } as const;
          for (const found of runs.acting())
            if ("run" in found)
              changeAndHalt(deps, found.id, (run, restriction) =>
                requireEndByOrder(run, restriction, end),
              );
        }
        wake();
        return { kind: "noted" };
      },
    },
    safeStop: {
      check: async () => missingIn(runs.acting(), agentsOf) ?? { kind: "confirmed" },
    },
    recordsClosure: {
      check: async () =>
        missingIn(runs.unsettled(), (id, run) => [...dueIn(id, run), ...agentsOf(id, run)]) ?? {
          kind: "nothing-pending",
          // Engineering is who knows the commits.
          unpublished: [],
        },
    },
    resourceChanges: {
      async changed({ owner }) {
        for (const found of runs.open()) {
          const resource = "run" in found && found.run.sandbox?.resource;
          if (!resource || found.run.request.unit !== owner.unit) continue;
          const { kind } = await deps.sandboxSituation.read({ resource });
          const cause = causes[kind];
          changeAndHalt(deps, found.id, (run) => {
            const noted = noteSituation(run, resource, kind, { now: now(), newId: deps.newId });
            return cause
              ? requireEnd(noted, { at: now(), cause }, ({ sandbox }) => sandbox === resource)
              : askAlone(noted, resource);
          });
        }
        wake();
        return { kind: "noted" };
      },
    },
  };
}
