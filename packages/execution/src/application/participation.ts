import type { InstallationChanges } from "@factory/administration/api/installation-changes";
import type { Act, OperatingCondition } from "@factory/administration/api/operating-condition";
import type { SafeStop } from "@factory/administration/api/safe-stop";
import type { Item } from "@factory/administration/api/types";
import type { ResourceChanges } from "@factory/resources/api/resource-changes";
import type { SandboxSituation, Situation } from "@factory/resources/api/sandbox-situation";
import { noteSituation, requireEnd, requireEndByOrder } from "../domain/cessation.ts";
import type { Invocation } from "../domain/invocation.ts";
import { changeAndHalt } from "./halt.ts";
import type { RunRepository, Supervisors, TechnicalRecords } from "./ports.ts";

/** Why the agents of a sandbox have to end. null: they go on. */
const causes = {
  alive: null,
  verifying: "sandbox-silent",
  ceased: "sandbox-lost",
} as const satisfies Record<Situation["kind"], string | null>;

const processRuns = {
  cause: "O processo do agente ainda não terminou.",
  action: "A Factory continua conferindo. Se demorar, encerre o processo na máquina.",
};
const toolOwes = {
  cause: "Uma ferramenta da Factory ainda não respondeu.",
  action: "A Factory continua conferindo.",
};

const howToRepair = "Siga «Registro estragado», no guia de instalação.";
const unreadable = (run: string) => `O registro da Execução do processo ${run} não pode ser lido.`;
const itemOfDamaged = (run: string): Item => ({
  subject: `Execução do processo ${run}`,
  cause: unreadable(run),
  action: howToRepair,
});

/** What Administration and Resources tell, and what Administration asks before it lets the Controller go. */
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
  readonly resourceChanges: ResourceChanges;
} {
  const { runs, records, now, wake } = deps;
  /** What is not proved yet of an agent that may still act. To keep its session and end its accesses comes later, also with another Controller. */
  function missingOf({ id, goneAt }: Invocation): readonly Item[] {
    const subject = `Invocação ${id}`;
    if (goneAt === null) return [{ subject, ...processRuns }];
    return deps.supervisors.get(id)?.isAwaitingTool() ? [{ subject, ...toolOwes }] : [];
  }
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
      async check() {
        const acting = runs.acting();
        const items = acting.flatMap((found) =>
          "run" in found ? found.run.invocations.flatMap(missingOf) : [],
        );
        const damaged = acting.flatMap((found) => ("damaged" in found ? [found.id] : []));
        if (items.length > 0)
          return { kind: "pending", items: [...items, ...damaged.map(itemOfDamaged)] };
        return damaged.length > 0
          ? { kind: "inconclusive", reason: [...damaged.map(unreadable), howToRepair].join(" ") }
          : { kind: "confirmed" };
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
              : noted;
          });
        }
        wake();
        return { kind: "noted" };
      },
    },
  };
}
