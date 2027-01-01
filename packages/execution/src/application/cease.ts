import type { ModelQueue } from "@factory/definition/api/model-queue";
import type { AccessGrants } from "@factory/resources/api/access-grants";
import type { SandboxOperation } from "@factory/resources/api/sandbox-operation";
import type { SandboxSituation } from "@factory/resources/api/sandbox-situation";
import { type Series, urgent } from "@factory/shared/retry";
import {
  abandonCommands,
  endInvocation,
  invocationOf,
  type LeftSession,
  type OfferedQueue,
  noteSituation,
  proveCommands,
  proveGone,
  requireEndOf,
  spendTime,
  spendTimeUntil,
  spendUnseenTime,
} from "../domain/cessation.ts";
import { type Invocation, isCeasing, type RequiredEnd } from "../domain/invocation.ts";
import type { Run } from "../domain/run.ts";
import type { AgentProcesses, AgentSessions, CountedMessage } from "./agent-port.ts";
import type { AgentFolders, RunRepository, SessionStore, Supervisors } from "./ports.ts";

type Again = void | { waitSeconds: number };
/** What the work loop runs. `mark`: what is pending. */
export type Operation = {
  readonly name: string;
  readonly mark: string;
  readonly series: Series;
  /** After failing again and again, it waits for `renew` or for the next start. */
  readonly stopsWhenExhausted?: true;
  run(signal: AbortSignal): Promise<Again>;
};
type Plan = { readonly due: readonly Operation[] };

type Reading = Awaited<ReturnType<AgentProcesses["read"]>>;

/** For how long an agent that was asked to stop may take to do it. One that delivered has nothing more to do. */
const msToStop = ({ cause }: RequiredEnd) =>
  cause === "delivered" || cause === "output-rejected" ? 5000 : 30_000;
/** For how long what was killed may still appear in the machine. */
const msToVanish = 5000;
const msBetweenReadings = 250;

const ofInvocation = "invocation/";
export const objectOfInvocation = (id: string): string => `${ofInvocation}${id}`;

/** Takes to its proved end each invocation that has to end. */
export function createCease(deps: {
  readonly runs: RunRepository;
  readonly supervisors: Supervisors;
  readonly processes: AgentProcesses;
  readonly agentSessions: AgentSessions;
  readonly sessions: SessionStore;
  readonly folders: AgentFolders;
  readonly sandboxOperation: SandboxOperation;
  readonly sandboxSituation: SandboxSituation;
  readonly accessGrants: AccessGrants;
  readonly modelQueue: ModelQueue;
  readonly newId: () => string;
  readonly now: () => string;
  /** Ends early when the signal aborts. */
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** The loop has something new to do. */
  readonly wake: () => void;
}): { readonly objects: () => readonly string[]; readonly plan: (object: string) => Plan } {
  const { runs, supervisors, processes, now } = deps;
  const moment = () => ({ now: now(), newId: deps.newId });

  const ceasing = () =>
    runs
      .open()
      // A damaged record holds only its own run: without it, nothing proves that its agents stopped.
      .flatMap((found) => ("run" in found ? [found] : []))
      .flatMap(({ id, run }) => run.invocations.map((invocation) => ({ run: id, invocation })))
      .filter(({ invocation }) => isCeasing(invocation));

  /** The invocation as it is recorded now, which nothing takes out. */
  const read = (run: string, id: string) => invocationOf(runs.find(run) as Run, id) as Invocation;

  /** The last reading: `gone` as soon as it comes, or what the machine says at the end of the time. */
  async function readUntilGone({ id, process }: Invocation, ms: number, signal?: AbortSignal) {
    for (let left = ms; ; left -= msBetweenReadings) {
      const reading = await processes.read(id, process);
      if (reading === "gone" || left <= 0 || signal?.aborted) return reading;
      await deps.sleep(msBetweenReadings, signal);
    }
  }

  const msSince = ({ at }: RequiredEnd) =>
    Temporal.Instant.from(at).until(now()).total("milliseconds");

  /** The time that the agent spent until what the machine last said. `wasSeen`: alive, by this Controller. */
  function spend(
    current: Run,
    id: string,
    {
      at,
      last,
      wasSeen,
    }: { readonly at: string; readonly last: Reading; readonly wasSeen: boolean },
  ): Run {
    const isOver = last === "gone";
    const supervisor = supervisors.get(id);
    if (supervisor) {
      // While the process runs, the supervisor goes on measuring.
      const seconds = supervisor.unrecordedMs() / 1000;
      return isOver ? spendTime(current, id, { seconds, at, isOver }) : current;
    }
    if (isOver && !wasSeen) return spendUnseenTime(current, id, at);
    return last === "unknown" ? current : spendTimeUntil(current, id, at, isOver);
  }

  /** Whether the process is proved gone. */
  async function endProcess(run: string, invocation: Invocation, signal: AbortSignal) {
    const { id, process, end } = invocation;
    // Nobody can ask the one of an earlier Controller to stop.
    const patience = supervisors.has(id) ? msToStop(end!) - msSince(end!) : 0;
    const first = await readUntilGone(invocation, patience, signal);
    if (first !== "gone") await processes.kill(id, process);
    const last = first === "gone" ? first : await readUntilGone(invocation, msToVanish);
    const reading = { at: now(), last, wasSeen: first === "alive" };
    const isGone = last === "gone";
    runs.update(run, (current) => {
      const spent = spend(current, id, reading);
      return isGone ? proveGone(spent, id, reading.at) : spent;
    });
    // The turn ended with the process, and nothing is left to measure.
    supervisors.get(id)?.recheck();
    return isGone;
  }

  /** The queue of the agent whose model failed, or has no credential. After another end, nobody needs it. */
  async function queueOf(end: RequiredEnd): Promise<OfferedQueue | null> {
    if (end.cause !== "provider-failed" && end.cause !== "not-started") return null;
    const failed = end.cause === "not-started" ? end.refusal : end;
    if (!failed || !("agent" in failed)) return null;
    const queue = await deps.modelQueue.current({ agent: failed.agent });
    return queue.kind === "offered" ? { id: queue.id, length: queue.profiles.length } : null;
  }

  /** Ends the accesses, keeps the conversations and records the end. */
  async function conclude(run: string, { id, position, grants, end }: Invocation) {
    // First of all: an open access holds the stop of the Installation, and a full disk may keep the rest from being done.
    for (const grant of grants) await deps.accessGrants.end({ id: grant });

    const kept: LeftSession[] = [];
    const found: CountedMessage[] = [];
    for (const { delegation, path } of await deps.agentSessions.left(id)) {
      const digest = await deps.sessions.add({ path });
      const content = await deps.agentSessions.messages(deps.sessions.pathOf(digest));
      const messages = content.kind === "read" ? content.messages : [];
      kept.push({ delegation, digest, session: messages[0]?.session ?? null });
      found.push(...messages);
    }
    const queue = await queueOf(end!);

    // No `await` until it is recorded: a message that the process had sent may still be counted before.
    const messages = runs.uncounted(found);
    const left = { sessions: kept, messages, calls: runs.callsOf(id), queue };
    const before = runs.find(run)?.occurrences.find((each) => each.position === position)?.session;
    runs.update(
      run,
      (current) => endInvocation(current, id, left, moment()),
      messages.map((each) => ({ kind: "message-counted", session: each.session, id: each.id })),
    );
    supervisors.delete(id);
    // One that did not change is still the same file.
    if (before && runs.citing(before.digest).length === 0)
      await deps.sessions.remove(before.digest);
    await deps.folders.discard(id);
  }

  /** Whether every command stopped. When the sandbox does not say so, Resources says whether it still runs. */
  async function endCommands(run: string, { id, sandbox: resource }: Invocation): Promise<boolean> {
    // Each one is interrupted by its identity, whatever tool it is, and never repeated.
    const open = runs.callsOf(id).filter(({ mayRun }) => mayRun);
    const answers = await Promise.all(
      open.map(({ number }) =>
        deps.sandboxOperation.interrupt({ resource, id: `${id}/${number}` }),
      ),
    );
    if (answers.every(({ kind }) => kind === "stopped")) return true;
    const { kind } = await deps.sandboxSituation.verify({ resource });
    runs.update(run, (current) => noteSituation(current, resource, kind, moment()));
    return kind === "ceased";
  }

  async function cease(run: string, id: string, signal: AbortSignal): Promise<Again> {
    const supervisor = supervisors.get(id);
    supervisor?.halt();
    // Without a supervisor, a fall cut it, and the tools that it called ended with the Controller. With one, its end could not be recorded.
    const cause = supervisor ? "internal-failure" : "controller-gone";
    runs.update(run, (current) => requireEndOf(current, id, { cause, at: now() }));
    const invocation = read(run, id);

    // No call begins any more. To interrupt the open ones may take minutes, and the process does not wait for it.
    const commands = Promise.allSettled([endCommands(run, invocation)]);
    try {
      if (invocation.goneAt === null && !(await endProcess(run, invocation, signal)))
        return { waitSeconds: 60 };
      if (invocation.endedAt === null) {
        if (supervisor?.isAwaitingTool()) return { waitSeconds: 60 };
        await conclude(run, invocation);
      }
    } finally {
      await commands;
    }
    const [answer] = await commands;
    if (answer.status === "rejected") throw answer.reason;
    const close = (current: Run) =>
      answer.value ? proveCommands(current, id) : abandonCommands(current, id, now());
    if (isCeasing(invocationOf(close(runs.find(run) as Run), id) as Invocation))
      return { waitSeconds: 30 };
    runs.update(run, close, [{ kind: "forget", object: objectOfInvocation(id) }]);
    // The next agent of the run may be waiting for the commands of this one.
    deps.wake();
    return undefined;
  }

  return {
    objects: () => ceasing().map(({ invocation }) => objectOfInvocation(invocation.id)),
    plan(object) {
      const found = ceasing().find(
        ({ invocation }) => objectOfInvocation(invocation.id) === object,
      );
      if (!found) return { due: [] };
      const { run, invocation } = found;
      const { id, end } = invocation;
      if (end === null && supervisors.get(id)?.isHalted() === false) return { due: [] };
      const mark = end?.at ?? "without a supervisor";
      return {
        due: [{ name: "cease", mark, series: urgent, run: (signal) => cease(run, id, signal) }],
      };
    },
  };
}
