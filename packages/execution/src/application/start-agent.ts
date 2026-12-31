import type { HarnessSettings } from "@factory/administration/api/harness-settings";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { Agent } from "@factory/definition/api/types";
import type { AccessGrants } from "@factory/resources/api/access-grants";
import { beginInvocation, identify, lastAtWork } from "../domain/beginning.ts";
import { delays } from "../domain/delays.ts";
import { restrictionsNow } from "../domain/destinations.ts";
import { folderOf } from "../domain/preparation.ts";
import type { RequiredEnd } from "../domain/invocation.ts";
import type { Delivery } from "../domain/run.ts";
import type {
  AgentOrder,
  AgentProcess,
  AgentSessions,
  AgentSetup,
  InvocationContext,
} from "./agent-port.ts";
import { type Access, createAskAccess } from "./ask-access.ts";
import type { Authorize } from "./authorize.ts";
import type { ChooseProfile, Models } from "./choose-profile.ts";
import { type Conversation, createContinueSession, hasActed } from "./continue-session.ts";
import type { Equipped } from "./equip-sandbox.ts";
import { type BoundActivity, Held, isOver, type Over, type Pass } from "./pass.ts";
import type {
  AgentMaterials,
  RunRepository,
  SessionStore,
  SetAlarm,
  Supervisors,
} from "./ports.ts";
import type { Attended, Supervised } from "./supervisor.ts";

/** An agent that takes longer than this to open does not open any more. The slowest part of it waits 10 s for each server. */
const msToOpen = 2 * 60_000;

type NotStarted = Omit<Extract<RequiredEnd, { cause: "not-started" }>, "at" | "cause">;
/** What the agent is going to work with, as it was when everything was asked again. */
type Known = {
  readonly models: Models;
  readonly retries: number;
  readonly version: string;
  readonly restrictions: readonly (readonly string[])[];
  readonly conversation: Conversation;
};

export type StartAgent = (pass: Pass, activity: BoundActivity, equipped: Equipped) => Promise<Over>;

/** Puts an agent to work in a sandbox that is ready, and attends its first turn. */
export function createStartAgent(deps: {
  readonly runs: RunRepository;
  readonly supervisors: Supervisors;
  readonly supervise: (invocation: Supervised) => Attended;
  readonly authorize: Authorize;
  readonly chooseProfile: ChooseProfile;
  readonly harnessSettings: HarnessSettings;
  readonly definitionContent: DefinitionContent;
  readonly accessGrants: AccessGrants;
  readonly materials: AgentMaterials;
  readonly sessions: SessionStore;
  readonly agentSessions: AgentSessions;
  readonly setAlarm: SetAlarm;
  readonly log: (entry: { code: string } & Record<string, unknown>) => void;
  readonly newId: () => string;
  readonly now: () => string;
}): StartAgent {
  const { definitionContent } = deps;
  const askAccess = createAskAccess(deps);
  const continueSession = createContinueSession(deps);

  /** To prepare the sandbox may have taken half an hour: everything that may have changed is asked again. */
  async function askAgain(pass: Pass, activity: BoundActivity): Promise<Known | Over> {
    const unauthorized = await deps.authorize(pass);
    if (unauthorized) return unauthorized;
    // Before the models: when it is still the same in the end, they are its models.
    const applied = await pass.ask(() => definitionContent.applied());
    if (applied.kind === "nothing-applied") return pass.wait(delays.definition);
    const { version } = applied;
    const models = await deps.chooseProfile(pass, activity);
    if (isOver(models)) return models;
    const settings = await pass.ask(() => deps.harnessSettings.current());
    if (settings.kind !== "configured")
      throw new Error("an activity is due, and there is no Configuration");
    const content = await pass.ask(() => definitionContent.read({ version }));
    // Without its targets, a restriction would be lost.
    if (content.kind === "unreadable") return pass.wait(delays.definition);
    return {
      models,
      retries: settings.piRetries,
      version,
      restrictions: restrictionsNow(pass.run().request, content.definition.targets),
      conversation: await continueSession(pass),
    };
  }

  /** The folder of the process, what it may use, and what it is told. Or why it does not start. */
  async function orderFor(
    pass: Pass,
    activity: BoundActivity,
    { code, inputs, assembled }: Equipped,
    { invocation, known }: { readonly invocation: string; readonly known: Known },
  ): Promise<AgentOrder | NotStarted> {
    const { step, definition } = activity;
    const { models, restrictions, retries, version, conversation } = known;
    const folder = folderOf(pass.position);
    const placeOf = await deps.materials.hand({ run: pass.id, folder, invocation });
    // Nobody stops waiting for a folder in the middle: what comes now is only for who goes on.
    pass.signal.throwIfAborted();
    const access = await askAccess(pass, activity, { invocation, models, restrictions });
    if ("kind" in access) return { failsAttempt: access.kind === "next-profile", refusal: access };
    // Who applied another one in the meantime already counts on its models and on its restrictions.
    const applied = await pass.ask(() => definitionContent.applied());
    if (applied.kind === "nothing-applied" || applied.version !== version)
      return { failsAttempt: false };

    const skillsOf = (agent: string) =>
      inputs.skills.flatMap((each) => (each.agent === agent ? [each.path] : []));
    const setupOf = (name: string) => ({
      name,
      ...setupFor(definition.agents[name]!, activity, access),
      skills: skillsOf(name),
    });
    return {
      invocation,
      run: pass.id,
      agent: setupOf(step.agent),
      profile: access.offer(models.profile),
      delegates: [...models.delegates].map(([name, { profiles }]) => ({
        ...setupOf(name),
        description: definition.agents[name]!.description,
        queue: profiles.map(access.offer),
      })),
      result: step.result,
      hasPullRequest: code.change?.hasPullRequest ?? false,
      retries,
      views: [
        ...assembled.copies.map((copy, index) => ({
          from: placeOf(copy),
          at: code.checkouts[index]!.path,
        })),
        ...assembled.skills.flatMap(({ agent, path }) =>
          skillsOf(agent).map((at) => ({ from: placeOf(path), at })),
        ),
      ],
      workingDirectory: code.checkouts[0]!.path,
      toolOutputs: `/workspace/tool-outputs/${invocation}`,
      session: conversation.file === null ? null : { file: conversation.file },
    };
  }

  /** What the last agent of the activity left behind; and the code and the inputs, for one that knows nothing. */
  function contextOf(
    pass: Pass,
    { code, inputs }: Equipped,
    { file, lost }: Conversation,
  ): InvocationContext {
    const last = lastAtWork(pass.run(), pass.position);
    // Engineering repeats them in the same sandbox. After somebody acted there, they may not hold any more.
    const isKnown = file !== null && hasActed(deps.runs, pass, code.sandbox);
    const delivery = pass.occurrence().delivery;
    const calls = last ? deps.runs.callsOf(last.id) : [];
    const delegations = last?.delegations ?? [];
    return {
      kind: file === null ? "first" : "resumed",
      code: code.checkouts,
      inputs: inputs.path,
      recovery: isKnown ? [] : [...code.recovery, ...lost],
      unanswered: calls
        .filter(({ endedAt, tool }) => endedAt === null && tool !== "delegate")
        .map(({ tool }) => ({ tool })),
      interrupted: delegations
        .filter(({ outcome }) => outcome === "interrupted")
        .map(({ agent }) => ({ agent })),
      returned: returnedTo(delivery, file !== null),
    };
  }

  /** Waits until the process may take a turn. Why it may not goes only to the log: it may have what a process with the login wrote. */
  async function open(pass: Pass, invocation: string, ready: AgentProcess["ready"]) {
    const alarm = deps.setAlarm(msToOpen);
    const late = async () => {
      await alarm.rung;
      return {
        kind: "not-started",
        reason: "O processo de agente não respondeu em 2 minutos.",
      } as const;
    };
    try {
      const answer = await pass.ask(() => Promise.race([ready, late()]));
      if (answer.kind === "ready") pass.record((run) => identify(run, invocation, answer.identity));
      else deps.log({ code: "agent-not-started", invocation, text: answer.reason });
      return answer.kind === "ready";
    } finally {
      alarm.ring();
    }
  }

  /** Creates the process of an invocation that was just recorded. null: it takes a turn. Otherwise, why it does not. */
  async function start(
    pass: Pass,
    attended: Attended,
    invocation: string,
    prepare: () => Promise<AgentOrder | NotStarted>,
  ): Promise<NotStarted | null> {
    try {
      const order = await prepare();
      if (!("invocation" in order)) return order;
      // No `await` between these two: an order to stop that was answered before keeps the process from being created.
      const ready = pass.mayWork() === null ? attended.create(order) : null;
      if (ready === null) return { failsAttempt: false };
      return (await open(pass, invocation, ready)) ? null : { failsAttempt: true };
    } catch (error) {
      if (error instanceof Held) return { failsAttempt: false };
      if (pass.signal.aborted) throw error;
      return attended.fail(error);
    }
  }

  return async (pass, activity, equipped) => {
    const known = await askAgain(pass, activity);
    if (isOver(known)) return known;
    const { step, definition } = activity;
    const context = contextOf(pass, equipped, known.conversation);
    const { delegates, ...chosen } = known.models;
    const queueOf = (agent: string) => delegates.get(agent)!.id;

    // No `await` until it is recorded. In memory first: an invocation without a supervisor was cut by a fall.
    const over = pass.mayWork();
    if (over) return over;
    const id = deps.newId();
    const attended = deps.supervise({ run: pass.id, invocation: id, queueOf });
    deps.supervisors.set(id, attended);
    try {
      pass.record((run, { now }) => beginInvocation(run, pass.position, { id, ...chosen }, now));
    } catch (error) {
      deps.supervisors.delete(id);
      throw error;
    }

    const serving = pass.serving(id);
    const prepare = () => orderFor(serving, activity, equipped, { invocation: id, known });
    const notStarted = await start(serving, attended, id, prepare);
    if (notStarted) attended.finish({ at: deps.now(), cause: "not-started", ...notStarted });
    else {
      const prompt = definition.prompts[step.prompt]!;
      await attended.turn({ kind: "begin", prompt, context }, pass.signal);
    }
    // What it recorded says what comes next.
    return { again: undefined };
  };
}

/** What the agent has to hear of the last delivery. The conversation that goes on ends with a result that was received. */
function returnedTo(delivery: Delivery | null, goesOn: boolean): string | null {
  const judgement = delivery?.judgement;
  if (judgement?.kind === "returned") return judgement.text;
  const isLost = judgement?.kind === "discarded" && delivery?.output !== undefined;
  return isLost && goesOn ? "Your last result does not count. Deliver it again." : null;
}

function setupFor(
  { systemPrompt, tools, mcp }: Agent,
  { definition: { prompts, mcpServers } }: BoundActivity,
  { tokenOf }: Access,
): Pick<AgentSetup, "systemPrompt" | "tools" | "mcp"> {
  return {
    systemPrompt: systemPrompt === null ? null : prompts[systemPrompt]!,
    tools,
    mcp: Object.entries(mcp).map(([name, offered]) => ({
      name,
      url: mcpServers[name]!.url,
      token: tokenOf(name),
      tools: offered,
    })),
  };
}
