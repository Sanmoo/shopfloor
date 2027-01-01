import type { ConfigurationValidation } from "@factory/administration/api/configuration-validation";
import type { InstallationChanges } from "@factory/administration/api/installation-changes";
import type { RecordsClosure } from "@factory/administration/api/records-closure";
import type { SafeStop } from "@factory/administration/api/safe-stop";
import type { SandboxProviders } from "@factory/administration/api/sandbox-providers";
import type { Item } from "@factory/administration/api/types";
import type { CandidateValidation } from "@factory/definition/api/candidate-validation";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import { incompatibilities } from "./compatibility.ts";
import { forbiddenDestinations } from "./destinations.ts";
import { mayAct } from "../domain/ending.ts";
import { freeProvider } from "../domain/execution-capacity.ts";
import type { Grant } from "../domain/grant.ts";
import { goesOn, meanwhile } from "../domain/issue.ts";
import type { Resource } from "../domain/resource.ts";
import { missingIn } from "./readings.ts";
import type {
  ExecutionCapacityRepository,
  Found,
  GrantRepository,
  ResourceRepository,
} from "./repositories.ts";
import type { SlotEnd } from "./slot-end.ts";

const resourceName = (id: string) => `Recurso ${id}`;
const slotName = (id: string) => `Vaga ${id}`;

const item = (subject: string, cause: string, action = goesOn): Item => ({
  subject,
  cause,
  action,
});
/** The records are closed with the Controller stopped, and then nothing goes on by itself. */
const withoutController = (one: Item): Item => ({
  ...one,
  action: "Inicie o Controlador: ele termina o que falta.",
});
const itemOfResource = (found: Found<Resource>) =>
  item(
    resourceName(found.id),
    missingIn(found)
      .map(({ text }) => text)
      .join(" "),
    "damaged" in found ? goesOn : meanwhile(found.aggregate),
  );
const itemOfGrant = ({ id }: Found<Grant>) =>
  item(`Concessão ${id}`, "Um processo de agente ainda pode usar credenciais.");

/** What Administration and Definition ask before they change something under a sandbox, or let the Controller go. */
export function createParticipation(deps: {
  readonly capacity: ExecutionCapacityRepository;
  readonly resources: ResourceRepository;
  readonly grants: GrantRepository;
  readonly sandboxProviders: SandboxProviders;
  readonly definitionContent: DefinitionContent;
  readonly slotEnd: SlotEnd;
  /** Something changed that may let any of them go on. */
  readonly wakeAll: () => void;
}): {
  readonly configurationValidation: ConfigurationValidation;
  readonly installationChanges: InstallationChanges;
  readonly safeStop: SafeStop;
  readonly recordsClosure: RecordsClosure;
  readonly candidateValidation: CandidateValidation;
} {
  const { capacity, resources, grants, definitionContent, slotEnd } = deps;

  function aliveIn(provider: string): readonly string[] {
    const open = new Set(resources.open().map(({ id }) => id));
    // No sandbox lives longer than its slot, and so this finds every one.
    return capacity
      .inForce()
      .filter((slot) => slot.provider === provider)
      .flatMap(({ id: slot }) => [
        ...resources.inSlot(slot).flatMap(({ id }) => (open.has(id) ? resourceName(id) : [])),
        slotName(slot),
      ]);
  }

  return {
    configurationValidation: {
      async validate({ candidate, current }) {
        const before = current?.sandboxProviders ?? [];
        const problems = incompatibilities(candidate.sandboxProviders, before, aliveIn);
        return problems.length > 0 ? { kind: "incompatible", problems } : { kind: "compatible" };
      },
    },
    installationChanges: {
      async changed() {
        deps.wakeAll();
        const current = await deps.sandboxProviders.current();
        const providers = current.kind === "configured" ? current.providers : [];
        if (freeProvider(capacity.inForce(), providers)) await slotEnd.hint();
        return { kind: "noted" };
      },
    },
    safeStop: {
      async check() {
        // A damaged one says nothing, and so it may act.
        const acting = resources
          .open()
          .filter((found) => "damaged" in found || mayAct(found.aggregate));
        const items = [...acting.map(itemOfResource), ...grants.open().map(itemOfGrant)];
        return items.length > 0 ? { kind: "pending", items } : { kind: "confirmed" };
      },
    },
    recordsClosure: {
      async check() {
        const slots = capacity.inForce().map(({ id }) => {
          const texts = resources.inSlot(id).flatMap((found) => missingIn(found));
          const cause = texts.map(({ text }) => text).join(" ");
          return item(slotName(id), cause || "Um Trabalho ainda a ocupa.");
        });
        const items = [
          ...resources.open().map(itemOfResource),
          ...slots,
          ...grants.open().map(itemOfGrant),
        ];
        return items.length > 0
          ? { kind: "pending", items: items.map(withoutController) }
          : { kind: "nothing-pending", unpublished: [] };
      },
    },
    candidateValidation: {
      async validate({ candidate, offer }) {
        const content = await definitionContent.read({ version: candidate });
        if (content.kind === "unreadable") {
          const finding = {
            severity: "inconclusive",
            code: "not-read",
            path: null,
            message: "A cópia guardada desta Definição não pode ser lida.",
            fix: "Confira de novo.",
            affected: [],
          } as const;
          return { kind: "inconclusive", findings: [finding] };
        }
        const findings = forbiddenDestinations(content.definition, offer);
        return { kind: findings.length > 0 ? "incompatible" : "compatible", findings };
      },
    },
  };
}
