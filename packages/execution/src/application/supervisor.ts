import type { HarnessSettings } from "@factory/administration/api/harness-settings";
import type { SandboxOperation } from "@factory/resources/api/sandbox-operation";
import type { SandboxSituation } from "@factory/resources/api/sandbox-situation";
import type { ChangeTools } from "../api/change-tools.ts";
import type { TicketReading } from "../api/ticket-reading.ts";
import type { ActivityRef } from "../api/types.ts";
import {
  invocationOf,
  noteSituation,
  requireEndOf,
  spendMessages,
  spendTime,
} from "../domain/cessation.ts";
import type { Invocation, RequiredEnd } from "../domain/invocation.ts";
import { limitReached, secondsLeft } from "../domain/limits.ts";
import type { Run } from "../domain/run.ts";
import { beginTurn, deliver, isInTurn, mayAct } from "../domain/turn.ts";
import type {
  AgentHost,
  AgentOrder,
  AgentProcess,
  AgentProcesses,
  Failed,
  Refused,
  TurnEnd,
} from "./agent-port.ts";
import { objectOfInvocation } from "./cease.ts";
import { createDelegations, never } from "./delegations.ts";
import type { RunRecord, RunRepository, SetAlarm, Supervisor } from "./ports.ts";
import type { Quotas } from "./quotas.ts";
import { createTools, type OpenCall } from "./tools.ts";

const msBetweenMarks = 60_000;

const refused: Refused = { kind: "refused", text: "This tool is not available now." };

export type Attended = Supervisor & {
  /** Creates the process of the invocation, already recorded. null: it has to end, and nothing was created. */
  create(order: AgentOrder): AgentProcess["ready"] | null;
  /** Asks the invocation to end, if nobody did: from now on it begins nothing more. */
  finish(end: RequiredEnd): void;
  /** A defect of the Factory: it asks for the end, and throws the error. */
  fail(error: unknown): never;
};

export type Supervised = {
  readonly run: string;
  readonly invocation: string;
  /** The identity of the queue of models of each agent that it may call. */
  readonly queueOf: (agent: string) => string;
};

/** Attends an agent while it works: what it calls, what it spends, and until when it may go on. */
export const createSupervision =
  (deps: {
    readonly runs: RunRepository;
    readonly processes: AgentProcesses;
    readonly quotas: Quotas;
    readonly harnessSettings: HarnessSettings;
    readonly sandboxOperation: SandboxOperation;
    readonly sandboxSituation: SandboxSituation;
    readonly changeTools: ChangeTools;
    readonly ticketReading: TicketReading;
    readonly elapsed: () => number;
    readonly setAlarm: SetAlarm;
    /** For the log: what the process of the agent wrote goes nowhere else, because it has the login. */
    readonly report: (entry: {
      readonly code: string;
      readonly invocation: string;
      readonly text: string;
    }) => void;
    readonly now: () => string;
    readonly newId: () => string;
    readonly wake: (object: string) => void;
  }) =>
  ({ run, invocation: id, queueOf }: Supervised): Attended => {
    const { runs, elapsed, now } = deps;
    let order: AgentOrder;
    let agent: AgentProcess | undefined;
    let isHalted = false;
    /** The Controller stops: the record may be closed already. */
    let isCut = false;
    /** The instant of the last mark of the open turn, by `elapsed`. null: no turn is open. */
    let markedAt: number | null = null;
    /** The last message brings the result. */
    let isDelivering = false;
    /** Ends the wait of `keepTime`. */
    let alarm: ReturnType<SetAlarm> | undefined;
    const calls = new Map<string, OpenCall>();
    let begun = 0;
    /** What failed while it attended the agent. */
    const broken = Promise.withResolvers<never>();
    broken.promise.catch(() => undefined);

    const read = () => runs.find(run) as Run;
    /** The parts of it that do not change. */
    const own = () => invocationOf(read(), id) as Invocation;
    const isOpen = () => !isHalted && markedAt !== null && mayAct(read(), id, runs.restriction());
    const unrecordedMs = () => (markedAt === null ? 0 : elapsed() - markedAt);

    function change(decide: (current: Run) => Run, records?: readonly RunRecord[]): void {
      if (!isCut) runs.update(run, decide, records);
    }

    function halt(): void {
      if (isHalted) return;
      isHalted = true;
      agent?.askToStop();
      delegations.refuseWaiting();
    }

    /** First nothing more begins, and then it is recorded. */
    function finish(
      end: RequiredEnd,
      records?: readonly RunRecord[],
      also = (current: Run) => current,
    ): void {
      halt();
      change((current) => requireEndOf(also(current), id, end), records);
      deps.wake(objectOfInvocation(id));
    }

    function fail(error: unknown): never {
      try {
        finish({ at: now(), cause: "internal-failure" });
      } catch (failure) {
        throw new SuppressedError(failure, error);
      }
      throw error;
    }

    /** Records the time of the turn until now. */
    function mark(isOver: boolean, also = (current: Run) => current): void {
      const measuredAt = elapsed();
      const time = { seconds: unrecordedMs() / 1000, at: now(), isOver };
      change((current) => also(spendTime(current, id, time)));
      markedAt = isOver ? null : measuredAt;
    }

    /** Ends the work at a limit, or when somebody asked for the end and it did not come here. */
    function check(): void {
      const current = read();
      const { end, position } = own();
      if (end !== null) {
        if (!isHalted) finish(end);
        return;
      }
      const cause = limitReached(current, position, {
        unrecordedSeconds: unrecordedMs() / 1000,
        judgesCost: !isDelivering,
      });
      if (cause !== null) finish({ at: now(), cause });
    }

    /** While the turn is open, also after it was asked to end: its time only ends with the process. */
    async function keepTime(): Promise<void> {
      while (!isCut && isInTurn(read(), id)) {
        check();
        if (unrecordedMs() >= msBetweenMarks) mark(false);
        const toMark = msBetweenMarks - unrecordedMs();
        const toLimit = secondsLeft(read(), own().position) * 1000 - unrecordedMs();
        // A sum of fractions may leave less than what a clock moves by.
        alarm = deps.setAlarm(Math.max(1, isHalted ? toMark : Math.min(toMark, toLimit)));
        await alarm.rung;
      }
    }

    const delegations = createDelegations({
      invocation: id,
      delegates: () => order.delegates,
      queueOf,
      async ceiling() {
        const settings = await deps.harnessSettings.current();
        if (settings.kind === "configured") return settings.simultaneousDelegations;
        throw new Error("an agent works, and there is no Configuration");
      },
      quotas: deps.quotas,
      refused,
      now,
      isOpen,
      change,
      finish,
    });

    /** The sandbox did not do what was asked: whether it still lives says if the agent goes on. */
    async function reportSilence(): Promise<Failed> {
      // Who ends the invocation asks it too.
      if (!isHalted) {
        const { sandbox: resource } = own();
        const { kind } = await deps.sandboxSituation.verify({ resource });
        const note = (current: Run) =>
          noteSituation(current, resource, kind, { now: now(), newId: deps.newId });
        const cause = kind === "ceased" ? "sandbox-lost" : "sandbox-silent";
        if (kind === "alive") change(note);
        else finish({ at: now(), cause }, [], note);
      }
      return { kind: "failed", text: "The sandbox did not answer. Try again." };
    }

    const tools = createTools({
      ...deps,
      calls,
      invocation: id,
      isOpen,
      unavailable: { kind: "failed", text: refused.text },
      activity(): ActivityRef & { readonly sandbox: string } {
        const { position, attempt, sandbox } = own();
        return { unit: read().request.unit, run, position, attempt, sandbox };
      },
      workingDirectory: () => order.workingDirectory,
      secondsLeft: () => secondsLeft(read(), own().position) - unrecordedMs() / 1000,
      reportSilence,
      onAnswered: () => deps.wake(objectOfInvocation(id)),
    });

    const host: AgentHost = attending({
      ...delegations,
      ...tools.host,
      async beginCall({ tool, delegation }) {
        if (!isOpen()) return refused;
        const number = ++begun;
        change(
          (current) => current,
          [{ kind: "call-started", invocation: id, number, delegation, tool, at: now() }],
        );
        const call = `${id}/${number}`;
        calls.set(call, { number, mayRun: false });
        return { kind: "begun", call };
      },
      async endCall(call) {
        const ended = calls.get(call);
        if (!ended) return;
        const { number, mayRun } = ended;
        change(
          (current) => current,
          [{ kind: "call-ended", invocation: id, number, at: now(), mayRun }],
        );
        calls.delete(call);
      },
      async counted(messages) {
        const news = runs.uncounted(messages);
        isDelivering = messages.at(-1)?.delivers === true;
        change(
          (current) => spendMessages(current, own().position, news),
          news.map((message) => ({
            kind: "message-counted",
            session: message.session,
            id: message.id,
          })),
        );
        if (markedAt !== null) check();
      },
    });

    /** A defect here ends the work of the agent, and is not one of its failures. */
    function attending(acts: AgentHost): AgentHost {
      const entries = Object.entries(acts).map(([name, act]) => [
        name,
        async (request: never) => {
          if (isCut) return await never();
          try {
            return await (act as (request: never) => Promise<unknown>)(request);
          } catch (error) {
            broken.reject(error);
            throw error;
          }
        },
      ]);
      return Object.fromEntries(entries) as AgentHost;
    }

    function close(end: TurnEnd): void {
      const report = (code: string, text: string) => deps.report({ code, invocation: id, text });
      const isAsked = own().end !== null;
      switch (end.kind) {
        case "delivered":
        case "nothing-delivered":
          // After it was asked to end, no result counts.
          if (isAsked) return;
          mark(true, (current) =>
            deliver(current, own(), end.kind === "delivered" ? end.output : undefined),
          );
          return;
        case "provider-failed": {
          const { category, resetsAt } = end;
          report("model-failed", end.text);
          finish(
            { at: now(), cause: "provider-failed", agent: order.agent.name, category },
            category === "quota" ? [deps.quotas.failed(order.profile.profile, resetsAt)] : [],
          );
          return;
        }
        case "stopped":
        case "lost":
          // Its time goes on: only the machine proves that the process ended.
          if (isAsked) return;
          report("agent-ended", end.kind === "lost" ? end.text : "It stopped, and nobody asked.");
          finish({ at: now(), cause: "agent-ended" });
      }
    }

    return {
      halt,
      isHalted: () => isHalted,
      recheck: () => alarm?.ring(),
      isAwaitingTool: tools.isAwaiting,
      unrecordedMs,
      finish: (end) => finish(end),
      fail,
      create(given) {
        if (isHalted || !mayAct(read(), id, runs.restriction())) return null;
        order = given;
        agent = deps.processes.create(order, host);
        return agent.ready;
      },
      async turn(message, signal) {
        if (signal.aborted || !agent || isHalted) return;
        isDelivering = false;
        // Without balance, or with the end asked for, the agent hears nothing more.
        check();
        if (isHalted || !mayAct(read(), id, runs.restriction())) return;
        const cut = Promise.withResolvers<null>();
        const stop = () => {
          isCut = true;
          isHalted = true;
          cut.resolve(null);
          alarm?.ring();
        };
        signal.addEventListener("abort", stop);
        try {
          change((current) => beginTurn(current, id, now()));
          markedAt = elapsed();
          keepTime()
            .catch(broken.reject)
            .finally(() => signal.removeEventListener("abort", stop));
          const end = await Promise.race([agent.turn(message), broken.promise, cut.promise]);
          if (end !== null) close(end);
        } catch (error) {
          return fail(error);
        } finally {
          alarm?.ring();
        }
      },
    };
  };
