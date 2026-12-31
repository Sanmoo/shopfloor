import type { SandboxOperation } from "@factory/resources/api/sandbox-operation";
import type { SandboxSituation } from "@factory/resources/api/sandbox-situation";
import type { ChangeAroundActivity } from "../api/change-around-activity.ts";
import type { Fact } from "../api/types.ts";
import { isSilentForLong, noteSituation } from "../domain/cessation.ts";
import { delays } from "../domain/delays.ts";
import type { PlacedInputs, PreparedCode } from "../domain/environment.ts";
import {
  folderOf,
  receiveCode,
  receiveInputs,
  refuseWork,
  takeSandbox,
} from "../domain/preparation.ts";
import { stopForPreparation, stopForUnreadableProcess } from "../domain/stops.ts";
import { type BoundActivity, isOver, type Over, type Pass } from "./pass.ts";
import type { AgentMaterials } from "./ports.ts";

export type EquipmentNeighbors = {
  readonly changeAroundActivity: { readonly engineering: ChangeAroundActivity };
  readonly sandboxOperation: SandboxOperation;
  readonly sandboxSituation: SandboxSituation;
  readonly materials: AgentMaterials;
  readonly now: () => string;
  readonly log: (entry: { code: string } & Record<string, unknown>) => void;
};
type Assembled = Extract<
  Awaited<ReturnType<AgentMaterials["assemble"]>>,
  { readonly kind: "assembled" }
>;
/** What the agent of the activity finds: in the sandbox, and in the folder of this machine that its process is going to see. */
export type Equipped = {
  readonly code: PreparedCode;
  readonly inputs: PlacedInputs;
  readonly assembled: Assembled;
};

const workRefused: Fact = {
  code: "work-refused",
  text: "O ambiente recusou os arquivos da atividade.",
};

export function createEquipment({
  changeAroundActivity,
  sandboxOperation,
  sandboxSituation,
  materials,
  now,
  log,
}: EquipmentNeighbors): {
  /** Whether the sandbox that the run has still serves. A silent one is asked about again. null: it does, or there is none. */
  readonly checkSandbox: (pass: Pass) => Promise<Over | null>;
  /** Puts in it the code and what the agent reads there. */
  readonly equipSandbox: (
    pass: Pass,
    activity: BoundActivity,
    resource: string,
  ) => Promise<Equipped | Over>;
} {
  /** The attempt ends, and the sandbox with it. `detail`: who refused, and why. */
  function refuse(pass: Pass, detail: unknown): Over {
    log({ code: workRefused.code, run: pass.id, position: pass.position, detail });
    const over = pass.settle((run, moment) => refuseWork(run, pass.position, workRefused, moment));
    return over ?? { again: undefined };
  }

  /** Whether an agent may work in it, from what Resources says: from its records, or after it looks. */
  async function check(
    pass: Pass,
    resource: string,
    how: keyof SandboxSituation,
  ): Promise<Over | null> {
    const { kind } = await pass.ask(() => sandboxSituation[how]({ resource }));
    const isNews = kind !== (pass.run().sandbox!.isSilent ? "verifying" : "alive");
    if (isNews) pass.record((run, moment) => noteSituation(run, resource, kind, moment));
    if (kind === "ceased") return { again: undefined };
    return pass.occupied();
  }

  async function prepare(
    pass: Pass,
    { step }: BoundActivity,
    sandbox: string,
  ): Promise<PreparedCode | Over> {
    const { id: run, position } = pass;
    const { attempt, code: known } = pass.occurrence();
    if (known?.attempt === attempt && known.sandbox === sandbox) return known;
    const { unit } = pass.run().request;
    const mayModify = step.modifiesChange;
    const { user } = pass.run().sandbox!;
    // When it may not begin any more, neither does the question after it.
    if (user.position !== position || user.attempt !== attempt)
      pass.begin((current) => takeSandbox(current, position, mayModify));
    const answer = await pass.ask(() =>
      changeAroundActivity.engineering.prepare({
        unit,
        run,
        position,
        attempt,
        sandbox,
        mayModify,
      }),
    );
    switch (answer.kind) {
      case "ready": {
        const { checkouts, change, recovery } = answer;
        const code = { attempt, sandbox, checkouts, change, recovery };
        return pass.settle((current) => receiveCode(current, position, code)) ?? code;
      }
      case "inconclusive":
        return pass.wait(delays.code);
      case "blocked": {
        const over = pass.settle((current, moment) =>
          stopForPreparation(current, position, answer.fact, null, moment),
        );
        return over ?? { again: undefined };
      }
      case "sandbox-unusable":
        return refuse(pass, answer.fact);
    }
  }

  /** In every look, also when the sandbox has it all: the agent process is going to see the copies. */
  async function assemble(
    pass: Pass,
    { step, definition }: BoundActivity,
    { checkouts, change }: PreparedCode,
  ): Promise<Assembled | Over> {
    const { unit, files } = pass.run().request;
    const { [step.agent]: agent } = definition.agents;
    // When the loop stops, this one is waited for: what still wrote there would mix with what the next start puts.
    const answer = await materials.assemble({
      run: pass.id,
      unit,
      folder: folderOf(pass.position),
      inputs: [
        ...files,
        { path: "request/checkouts.json", text: JSON.stringify(checkouts) },
        { path: "request/change.json", text: JSON.stringify(change) },
      ],
      version: definition.version,
      skills: [step.agent, ...agent!.delegates].map((name) => ({
        agent: name,
        names: definition.agents[name]!.skills,
      })),
      code: checkouts,
    });
    switch (answer.kind) {
      case "assembled":
        return answer;
      case "inconclusive":
        return pass.wait(delays.code);
      case "unreadable":
        return pass.settle(stopForUnreadableProcess) ?? { again: undefined };
    }
  }

  /** The path that the content got in the sandbox. The same name always goes with the same identity. */
  async function put(
    pass: Pass,
    content: { resource: string; name: string; identity: string; from: string },
  ): Promise<{ readonly path: string } | Over> {
    const occupied = pass.occupied();
    if (occupied) return occupied;
    const answer = await pass.ask(() => sandboxOperation.putContent(content));
    switch (answer.kind) {
      case "put":
        return answer;
      case "denied":
      case "refused":
        return refuse(pass, answer);
      case "unreachable": {
        const over = (await check(pass, content.resource, "verify")) ?? pass.held();
        if (over) return over;
        return isSilentForLong(pass.occurrence(), now())
          ? refuse(pass, answer)
          : pass.wait(delays.silent);
      }
      case "conflict":
        throw new Error(`${content.name} is already something else in ${content.resource}`);
    }
  }

  async function place(
    pass: Pass,
    version: string,
    assembled: Assembled,
    resource: string,
  ): Promise<PlacedInputs | Over> {
    const { inputs } = assembled;
    const name = folderOf(pass.position);
    const own = await put(pass, { resource, name, identity: pass.id, from: inputs });
    if (isOver(own)) return own;
    const skills: { agent: string; path: string }[] = [];
    for (const { agent, path: from } of assembled.skills) {
      const content = { resource, name: `skills-${agent}`, identity: version, from };
      const of = await put(pass, content);
      if (isOver(of)) return of;
      skills.push({ agent, path: of.path });
    }
    return { sandbox: resource, path: own.path, skills };
  }

  return {
    async checkSandbox(pass) {
      const { sandbox } = pass.run();
      if (!sandbox?.resource) return null;
      return await check(pass, sandbox.resource, sandbox.isSilent ? "verify" : "read");
    },
    async equipSandbox(pass, activity, resource) {
      const code = await prepare(pass, activity, resource);
      if (isOver(code)) return code;
      const held = pass.held() ?? pass.occupied();
      if (held) return held;
      const assembled = await assemble(pass, activity, code);
      if (isOver(assembled)) return assembled;
      const known = pass.occurrence().inputs;
      if (known?.sandbox === resource) return { code, inputs: known, assembled };
      const inputs = await place(pass, activity.definition.version, assembled, resource);
      if (isOver(inputs)) return inputs;
      const over = pass.settle((run) => receiveInputs(run, pass.position, inputs));
      return over ?? { code, inputs, assembled };
    },
  };
}
