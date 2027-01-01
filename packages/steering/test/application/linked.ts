import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleRisk } from "@factory/engineering/api-test/preservation-risk";
import { sampleReadiness } from "@factory/engineering/api-test/readiness-situation";
import { sampleStop } from "@factory/execution/api-test/run-events";
import { sampleSituation } from "@factory/execution/api-test/run-situation";
import type { Stop, StopCode } from "@factory/execution/api/types";
import { textOf } from "@factory/shared/clock";
import { expect } from "vitest";
import type { Work } from "../../src/domain/work/work.ts";
import { factory } from "../doubles/github.ts";
import { over, spent } from "../runs.ts";
import type { Retained } from "../../src/domain/work/run.ts";
import { at, idOf, installation, label, minute } from "./installation.ts";

type Integration = ReturnType<typeof sampleReadiness>["integration"];
type Process = ReturnType<ReturnType<typeof installation>["create"]>;
type Call = { readonly name: string; readonly request: Readonly<Record<string, unknown>> };
/** What another module tells, again and again until it hears that it was recorded. */
type Event = (process: Process) => Promise<unknown>;

const nothingSpent = { seconds: 0, costMicroUsd: 0 };

/** The ones that leave nothing behind: a fall after one of them is a fall before it. */
const isReading = ({ name }: Call): boolean => name.startsWith("read") || name === "check";

/**
 * The ticket 41, and the stand-ins of the other modules, which do not know one another: what happens here in one of them is seen in the others, as the
 * contracts promise. The process may fall at any write, or after any call, and another one goes on.
 */
export async function linked() {
  const place = installation({ "acme/a": label });
  const { world, kept, clock, writes, tracker, resources, execution, engineering } = place;
  const { slots } = resources;
  const { workRuns, runControl, runReserve, runSituation, stopActs } = execution;
  const { workUnits, changeSituation, readinessSituation, pullRequestIntegration } = engineering;
  const { preservationRisk } = engineering;
  const issue = world.open(world.create("acme/a", 1), 41);
  const id = idOf(issue);
  let process = place.create();

  /** In order, for each one who tells. The first one goes out before the others. */
  const events = new Map<string, Event[]>();
  const tell = (from: string, ...added: readonly Event[]) =>
    void events.set(from, [...(events.get(from) ?? []), ...added]);
  /** What was asked of the others, in order. */
  const calls: Call[] = [];
  const during = { after: async (_call: Call): Promise<void> => {} };
  /** What Engineering finds out of the pull request of a unit that ended, when somebody asks for it. */
  const unseen = new Map<string, () => void>();
  /** The units whose pull request was merged, and whether somebody heard it. */
  const merged = new Map<string, { isTold: boolean }>();
  const judged = { mergedBeforeEnd: new Set<string>() };

  const works = () => [...kept.works].map(([unit, work]) => ({ unit, work }));
  const openRun = () => [...workRuns.runs].find(([run]) => !workRuns.final.has(run))?.[0];
  const isStopped = (run: string) => runControl.levels.get(run)?.level === "interrupted";
  /** The allocation that each run uses. Without one, its agent does nothing. */
  const inUse = new Map<string, string>();
  /** How many events each run had. */
  const told = new Map<string, number>();
  function headOf(run: string) {
    const number = (told.get(run) ?? 0) + 1;
    told.set(run, number);
    return { unit: workRuns.runs.get(run)!.request.unit, run, at: at("10:00:00"), number };
  }

  /** By the run: the episode of what its agent did, and nobody could save. */
  const atRisk = new Map<string, { readonly episode: string; readonly allocation: string }>();
  /** The agent stopped, and what it did is kept: the sandbox goes away. */
  function release(run: string) {
    const allocation = inUse.get(run);
    if (allocation === undefined || atRisk.has(run)) return;
    inUse.delete(run);
    slots.held.delete(allocation);
    const head = headOf(run);
    tell(run, ({ runEvents }) => runEvents.environmentReleased({ ...head, allocation }));
  }
  /** What a run does with an environment: nothing, while somebody stopped it. */
  function use(run: string, allocation: string) {
    slots.held.add(allocation);
    inUse.set(run, allocation);
    if (isStopped(run)) release(run);
  }
  function askForEnvironment(run: string) {
    if (inUse.has(run) || runControl.needs.get(run) !== null) return;
    const head = headOf(run);
    const need = `need ${head.number} of ${run}`;
    runControl.needs.set(run, need);
    tell(run, ({ runEvents }) => runEvents.environmentNeeded({ ...head, need }));
  }

  /** What stops the run that is open. */
  const stopsIn = (run: string): readonly Stop[] => {
    const known = runSituation.kept.get(run);
    return known && known !== "unreadable" ? known.stops : [];
  };
  function keepStops(run: string, stops: readonly Stop[]) {
    runSituation.kept.set(run, { ...sampleSituation, occurrences: [], stops, native: [] });
  }
  function openStop(run: string, stop: Stop) {
    keepStops(run, [...stopsIn(run).filter((each) => each.stop !== stop.stop), stop]);
    knowStops(run);
    const head = headOf(run);
    tell(run, ({ runEvents }) => runEvents.stopOpened({ ...head, stop }));
  }
  function resolveStop(run: string, stop: string) {
    keepStops(
      run,
      stopsIn(run).filter((each) => each.stop !== stop),
    );
    knowStops(run);
    const head = headOf(run);
    tell(run, ({ runEvents }) => runEvents.stopResolved({ ...head, stop }));
  }
  /** What the acts count with. The limits of an activity are in its stop. */
  function knowStops(run: string) {
    const known = stopActs.runs.get(run);
    const of = stopsIn(run)
      .flatMap(({ causes }) => causes)
      .findLast(({ spent }) => spent);
    const most = { minutes: Number.POSITIVE_INFINITY, costMicroUsd: Number.POSITIVE_INFINITY };
    const { seconds, costMicroUsd } = of?.spent ?? nothingSpent;
    stopActs.runs.set(run, {
      limits: { attempts: known?.limits.attempts ?? 3, ...most, ...of?.limits } as typeof most & {
        attempts: number;
      },
      // Whoever changes it does not say so to the stops.
      get reserve() {
        return runReserve.reserves.get(run)!;
      },
      spent: { minutes: seconds / 60, costMicroUsd },
      // One without causes is over.
      stops: new Map<string, readonly StopCode[]>([
        ...[...(known?.stops.keys() ?? [])].map((stop) => [stop, []] as const),
        ...stopsIn(run).map(({ stop, causes }) => [stop, causes.map(({ code }) => code)] as const),
      ]),
    });
  }
  /** An act took causes away, or changed a limit. */
  function followAct({ run, stop, limit, value }: Call["request"]) {
    const before = stopsIn(run as string).find((each) => each.stop === stop);
    if (!before) return;
    const left = stopActs.runs.get(run as string)!.stops.get(before.stop) ?? [];
    const key = limit === "cost" ? "costMicroUsd" : limit;
    const causes = before.causes
      .filter(({ code }) => left.includes(code))
      .map(({ limits, ...cause }) => ({
        ...cause,
        limits: limits && (limit ? { ...limits, [key as string]: value } : limits),
      }));
    const after = { ...before, causes } as Stop;
    if (causes.length === 0) resolveStop(run as string, before.stop);
    else if (limit || causes.length < before.causes.length) openStop(run as string, after);
  }

  const changeOf = (unit: string) =>
    changeSituation.kept.get(unit) as ReturnType<typeof sampleChange>;
  /** What the agent of the open run did cannot be saved. It stops, and Engineering opens an episode. */
  function fail(risk: Parameters<typeof sampleRisk>[0] = {}) {
    const run = openRun()!;
    const { unit } = workRuns.runs.get(run)!.request;
    const episode = `e${preservationRisk.episodes.size + 1}`;
    const known = sampleRisk(risk);
    const openedAt = textOf(clock.now());
    preservationRisk.episodes.set(episode, { unit, risk: known, isOpen: true });
    engineering.changeActs.episodes.set(episode, { unit, state: "run-still-open" });
    atRisk.set(run, { episode, allocation: inUse.get(run)! });
    const { cause } = known;
    const change = changeOf(unit);
    const episodes = [...change.episodes, { episode, openedAt, cause, lastTriedAt: openedAt }];
    changeSituation.kept.set(unit, { ...change, episodes });
    const stop = sampleStop("not-preserved");
    const causes = stop.causes.map((each) => ({
      ...each,
      details: { kind: "risk" as const, risk: { ...known, atRisk: [], episode } },
    }));
    openStop(run, { ...stop, stop: `stop ${episode}`, causes });
    return episode;
  }
  /** It was saved, or the team gave it up: nothing keeps the sandbox any more. */
  function closeEpisode(episode: string, isLost: boolean) {
    const known = preservationRisk.episodes.get(episode)!;
    const { unit, risk } = known;
    const change = changeOf(unit);
    if (change.episodes.every((each) => each.episode !== episode)) return;
    known.isOpen = false;
    engineering.changeActs.episodes.set(episode, { unit, state: "closed" });
    const { atRisk: lost, dataMissing } = risk;
    const cause = { code: "discarded", text: "o time aceitou a perda" };
    const loss = { at: textOf(clock.now()), cause, lost, dataMissing };
    changeSituation.kept.set(unit, {
      ...change,
      episodes: change.episodes.filter((each) => each.episode !== episode),
      losses: isLost ? [...change.losses, loss] : change.losses,
    });
    const left = [...atRisk].find(([, each]) => each.episode === episode);
    if (left === undefined) return;
    const [run, { allocation }] = left;
    atRisk.delete(run);
    if (!workRuns.final.has(run)) return;
    slots.held.delete(allocation);
    process.slotMayBeFree();
  }

  /** The run is over: its sandbox goes away, and then it says so. `retained`: what could not be saved stays in one. */
  function endRun(
    run: string,
    outcome: "concluded" | "ended",
    retained: Retained | null = retainedIn(run),
  ) {
    workRuns.final.add(run);
    runControl.finals.set(run, { kind: "final", ...over, outcome });
    stopActs.finals.set(run, { kind: "final", ...over, outcome });
    release(run);
    const head = headOf(run);
    const end = { outcome: "complete", show: [] } as const;
    tell(run, ({ runEndings }) =>
      outcome === "concluded"
        ? runEndings.concluded({ ...head, end, spent })
        : runEndings.ended({ ...head, retained, spent }),
    );
  }

  let isMended = false;
  /** Engineering tried to save it once more. */
  function tryToSave(episode: string) {
    if (isMended) return closeEpisode(episode, false);
    if (![...atRisk.values()].some((each) => each.episode === episode)) return;
    const { unit } = preservationRisk.episodes.get(episode)!;
    const change = changeOf(unit);
    const lastTriedAt = textOf(clock.now().add({ seconds: 1 }));
    const episodes = change.episodes.map((each) =>
      each.episode === episode ? { ...each, lastTriedAt } : each,
    );
    changeSituation.kept.set(unit, { ...change, episodes });
  }

  function retainedIn(run: string): Retained | null {
    const left = atRisk.get(run);
    if (left === undefined) return null;
    engineering.changeActs.episodes.set(left.episode, {
      unit: workRuns.runs.get(run)!.request.unit,
      state: "open",
    });
    return { ...left, cause: preservationRisk.episodes.get(left.episode)!.risk.cause };
  }

  function tellMerge(unit: string) {
    const fact = { unit, pullRequest: 7 };
    const into = pullRequestIntegration.kept.get(unit)!;
    merged.get(unit)!.isTold = true;
    tell("engineering", ({ observedIntegration }) =>
      into.kind === "integrated-elsewhere"
        ? observedIntegration.integratedElsewhere({ ...fact, branch: into.branch })
        : observedIntegration.integrated(fact),
    );
  }

  const provided = new Set<string>();
  /** What follows from a call in the other modules, by its name and answer. */
  const following: Readonly<Record<string, (request: Call["request"]) => void>> = {
    "slots.end ended": () => process.slotMayBeFree(),
    "runControl.setLevel set": ({ run, level }) => {
      if (openRun() !== run) return;
      if (level === "ended") endRun(run as string, "ended");
      if (level === "interrupted") release(run as string);
      if (level === "free") askForEnvironment(run as string);
    },
    "runControl.provideEnvironment taken": ({ run, allocation }) => {
      // The same answer again, after it gave the environment back.
      if (openRun() === run && !provided.has(allocation as string)) {
        provided.add(allocation as string);
        use(run as string, allocation as string);
      }
    },
    "workRuns.implement accepted": (request) => {
      const run = request["run"] as string;
      if (openRun() !== run || runControl.needs.has(run)) return;
      runControl.needs.set(run, null);
      use(run, workRuns.runs.get(run)!.request.allocation!);
      runSituation.kept.set(run, { ...sampleSituation, occurrences: [], stops: [], native: [] });
    },
    ...Object.fromEntries(
      ["grantAttempt", "restartQueue", "checkAgain", "proceed", "setLimit"].map((act) => [
        `stopActs.${act} done`,
        followAct,
      ]),
    ),
    "stopActs.continueFromSafePoint done": (request) => {
      followAct(request);
      const run = request["run"] as string;
      release(run);
      askForEnvironment(run);
    },
    "changeActs.preserveAgain accepted": ({ episode }) => tryToSave(episode as string),
    "preservationRisk.discarded recorded": ({ episode }) => closeEpisode(episode as string, true),
    "pullRequestIntegration.read read": ({ units }) => {
      for (const unit of units as string[]) {
        unseen.get(unit)?.();
        unseen.delete(unit);
        if (merged.get(unit)?.isTold === false) tellMerge(unit);
      }
    },
  };
  const subjects = {
    ...resources,
    ...execution,
    ...engineering,
    tracker,
    operatingCondition: place.operatingCondition,
  };
  for (const [subject, functions] of Object.entries(subjects))
    for (const [name, member] of Object.entries(functions)) {
      const isCall =
        /^(read\w*|(request|end|register|implement|set(Level|Limit)?|check\w*|grant\w+|restart\w+|proceed|continue\w+|discarded|provide\w+|preserve\w+|inform\w+|send)$)/.test(
          name,
        );
      if (typeof member !== "function" || !isCall) continue;
      const real = member as (request: object) => Promise<{ kind: string }>;
      const called = async (request: Call["request"]) => {
        const answer = await real.call(functions, request);
        const isOfSubject = name === "read" && subject.endsWith("Situation");
        const call = { name: isOfSubject ? `read ${subject}` : `${subject}.${name}`, request };
        calls.push(call);
        following[`${call.name} ${answer.kind}`]?.(request);
        await during.after(call);
        return answer;
      };
      Object.assign(functions, { [name]: called });
    }

  /** The objects with an operation going on, and the operations that asked to wait. */
  const busy = new Set<string>();
  const waiting = new Set<string>();
  /** With `place` busy until it ends. */
  async function alone<T>(place: string, work: () => Promise<T>): Promise<T> {
    busy.add(place);
    return await work().finally(() => busy.delete(place));
  }
  /** Who has something to tell does, until it was heard. */
  async function hear(mine: Process): Promise<boolean> {
    let isOver = true;
    for (const [from, told] of events)
      while (told.length > 0 && !busy.has(from)) {
        isOver = false;
        await alone(from, () => told[0]!(mine));
        told.shift();
      }
    return isOver;
  }
  /** The first operation of an object that did not ask to wait. false: none. */
  async function advance(mine: Process, object: string): Promise<boolean> {
    const operation = mine.plan(object).due.find(({ name }) => !waiting.has(`${object} ${name}`));
    if (operation === undefined) return false;
    const wait = await alone(object, async () => operation.run(mine.stopping.signal));
    if (wait) waiting.add(`${object} ${operation.name}`);
    return true;
  }
  /** What the loop does until nothing is due, in what is not busy. */
  async function rest(): Promise<void> {
    const mine = process;
    for (let round = 0; round < 50; round += 1) {
      let isOver = await hear(mine);
      const isFree = (object: string) => object !== "github-cycle" && !busy.has(object);
      for (const object of mine.objects().filter(isFree))
        // One before it may have ended this one.
        if ((isOver || mine.objects().includes(object)) && (await advance(mine, object)))
          isOver = false;
      if (isOver) return;
    }
    throw new Error("something is always due");
  }
  /** Nobody sleeps between two operations: there is nobody to wake up. */
  const later = (ms: number) => clock.set(textOf(clock.now().add({ milliseconds: ms })));
  /** The cycle that is almost due. */
  async function look() {
    later(1);
    waiting.clear();
    await process.look();
  }
  async function pass() {
    await look();
    // All that the loop does is right before the next cycle: whoever acts in the middle of it may have it at once, and no answer is late.
    later(minute - 1);
    await rest();
  }

  /** The commands of the team. */
  const asked: { command: { id: string; author: string }; ticket: string; text: string }[] = [];
  /** Another Controller, after the one that fell. */
  function revive(error: unknown) {
    if (!String(error).includes("the process fell")) throw error;
    writes.last = Number.POSITIVE_INFINITY;
    during.after = async () => {};
    busy.clear();
    world41.restart();
  }

  const unitOpen = () => place.ticketOf(issue)?.open?.unit;
  const world41 = {
    ...place,
    issue,
    id,
    calls,
    during,
    inUse,
    asked,
    isReading,
    merged,
    rest,
    look,
    works,
    openRun,
    ticket: () => place.ticketOf(issue)!,
    /** The loop of a new Controller, over the same records. */
    restart: () => void (process = place.create()),
    process: () => process,
    endRun,
    stops: () => stopsIn(openRun() ?? ""),
    fail,
    isAtRisk: () => atRisk.size > 0,
    /** From now on, what could not be saved can. */
    mend: () => void (isMended = true),
    /** Everything that could not be saved now is. */
    save: () => {
      for (const { episode } of atRisk.values()) closeEpisode(episode, false);
    },
    /** Execution opens a stop in the run that is open, or says another thing of one that it opened. */
    stop: (stop: Stop) => openStop(openRun()!, stop),
    /** It is resolved. */
    resolve: (stop: string) => resolveStop(openRun()!, stop),
    /** `again`: the place of the one that is given once more. By the CLI, which never heard an answer if the process fell, and then asks the same again. */
    give: async (text: string, again?: number) => {
      const command = { id: `1-c${asked.length + 1}`, author: "ana" };
      const request = asked[again ?? asked.length] ?? { command, ticket: "acme/a#41", text };
      if (again === undefined) asked.push(request);
      try {
        return await process.give(request);
      } catch (error) {
        revive(error);
        return await process.give(request);
      }
    },
    cancel: () => world41.give("cancel"),
    /** What the loop does in the next minutes, with the Controllers that fall in the meantime. `hasFallen`: what somebody does before the next one. */
    go: async (minutes: number, hasFallen: () => unknown = () => {}) => {
      for (let passed = 0; passed < minutes;)
        try {
          await pass();
          passed += 1;
        } catch (error) {
          revive(error);
          await hasFallen();
        }
    },
    label: () => world.label(issue, label, textOf(clock.now())),
    /** The agent of the run that is open publishes, and the run concludes. Without one, nothing happens. */
    publish: (isConcluded = true) => {
      const run = openRun();
      if (run === undefined || !inUse.has(run)) return;
      const { unit } = workRuns.runs.get(run)!.request;
      const native = [{ operation: "publish", answer: "done" }] as const;
      runSituation.kept.set(run, { ...sampleSituation, occurrences: [], stops: [], native });
      const { episodes, losses } = changeOf(unit);
      changeSituation.kept.set(unit, { ...sampleChange(), episodes, losses });
      readinessSituation.kept.set(unit, sampleReadiness());
      pullRequestIntegration.kept.set(unit, { kind: "open" });
      if (isConcluded) endRun(run, "concluded");
    },
    /** What becomes of the pull request of the Work `w1`, in GitHub. Engineering reads it by itself only while the unit goes on, or nobody knows where it went. */
    show: (cycle: number, integration: Integration) => {
      const { unit } = works().find(({ work }) => work.cycle === cycle)!;
      const before = pullRequestIntegration.kept.get(unit)!;
      const isMerged = !["open", "closed", "inconclusive"].includes(integration.kind);
      const isGoing = workUnits.endOf(unit) === null;
      const isWatched = isGoing || before.kind === "undetermined";
      pullRequestIntegration.kept.set(unit, integration);
      if (integration.kind !== "inconclusive") {
        const state = isMerged ? "integrated" : (integration.kind as "open" | "closed");
        const see = () =>
          void readinessSituation.kept.set(unit, sampleReadiness({ state, integration }));
        if (isWatched) see();
        else unseen.set(unit, see);
      }
      const pending = { effect: "one", type: "integration", nextAt: null, lastCheckedAt: null };
      const since = textOf(clock.now());
      const effects = integration.kind === "undetermined" ? [{ ...pending, since } as const] : [];
      const change = changeSituation.kept.get(unit) as ReturnType<typeof sampleChange>;
      changeSituation.kept.set(unit, { ...change, effects } as typeof change);
      if (!integration.kind.startsWith("integrated")) return;
      engineering.pullRequestActs.last.add(unit);
      merged.set(unit, { isTold: false });
      if (isGoing && integration.kind === "integrated") judged.mergedBeforeEnd.add(unit);
      if (isWatched) tellMerge(unit);
    },
    /** A person merges the pull request of the last Work, if it has one. */
    merge() {
      const last = works().at(-1);
      const isOpen = last && pullRequestIntegration.kept.get(last.unit)?.kind === "open";
      if (isOpen) world41.show(last.work.cycle, { kind: "integrated" });
    },

    /** What is true at any moment, by what the others saw, and not by what the module says. */
    expectSound() {
      const units = [...workRuns.runs].map(([run, { request }]) => ({ run, unit: request.unit }));
      const open = units.filter(({ run }) => !workRuns.final.has(run));
      expect(new Set(open.map(({ unit }) => unit)).size).toBe(open.length);
      for (const { unit, work } of works())
        if (work.status === "ended") expect(open.map((each) => each.unit)).not.toContain(unit);
      const ids = issue.comments.map(({ body }) => body.split("\n", 1)[0]);
      expect(new Set(ids).size).toBe(ids.length);
      for (const { author } of issue.comments) expect(author).toEqual(factory);
    },

    /** Something is still to be done, or to be confirmed. */
    isWaiting: () =>
      (place.ticketOf(issue)?.effects ?? []).length > 0 ||
      works().some(({ work }) => work.status !== "ended" || work.debts.queue.length > 0),

    /**
     * Nobody closes the records over something that is still to be done, by what the others saw too, and nothing that goes on by itself is called a
     * problem.
     */
    async expectTold() {
      const { kind } = await process.recordsClosure.check();
      const { open = null, commands = [] } = place.ticketOf(issue) ?? {};
      const isHeld = calls.some(
        ({ name, request }) =>
          name === "workUnits.register" && workUnits.endOf(String(request["unit"])) === null,
      );
      const isOwed = works().some(({ work }) => work.status !== "ended" || work.debts.queue[0]);
      if (open !== null || commands.length > 0 || openRun() !== undefined || isHeld || isOwed)
        expect(kind).toBe("pending");
      const stopped = { steps: [], effects: [], unreadable: [] };
      expect(await process.steeringFailures.list()).toMatchObject(stopped);
    },

    /** The whole end: nobody waits for anybody any more. */
    async expectOver() {
      world41.expectSound();
      expect(await process.recordsClosure.check()).toMatchObject({ kind: "nothing-pending" });
      expect(unitOpen()).toBeUndefined();
      expect(openRun()).toBeUndefined();
      expect([...events.values()].flat()).toEqual([]);
      expect(place.ticketOf(issue)?.effects ?? []).toEqual([]);
      for (const { unit, work } of works()) {
        expect(work).toMatchObject({ status: "ended", debts: { queue: [] }, slot: null });
        const isRegistered = calls.some(
          ({ name, request }) => name === "workUnits.register" && request["unit"] === unit,
        );
        const ends = calls
          .filter(({ name, request }) => name.endsWith("Units.end") && request["unit"] === unit)
          .map(({ name }) => name);
        // Told again after a fall, but never the other way around.
        expect([...new Set(ends)]).toEqual(isRegistered ? ["workUnits.end", "runUnits.end"] : []);
        expect(ends.toSorted().toReversed()).toEqual(ends);
        expectOutcome(unit, work);
      }
      const asked = calls.filter(({ name }) => name === "slots.request");
      for (const { request } of asked) {
        const { kind } = await slots.read({ id: String(request["id"]) });
        expect(["ended", "unknown"]).toContain(kind);
      }
    },
  };

  /** What the team reads of a Work that ended is what happened. */
  function expectOutcome(unit: string, { cycle, outcome }: Work) {
    const isDelivered = outcome!.kind === "delivered";
    if (judged.mergedBeforeEnd.has(unit)) expect(isDelivered).toBe(true);
    if (isDelivered) {
      expect(merged.has(unit)).toBe(true);
      expect(world41.ticket().delivered).toMatchObject({ cycle });
      expect(issue.isOpen).toBe(false);
    }
    const said = issue.comments.filter(({ body }) =>
      body.includes(`**Trabalho w${cycle} cancelado**`),
    );
    // Of one that was delivered after it ended, the comment may have been there.
    if (judged.mergedBeforeEnd.has(unit)) expect(said).toEqual([]);
    if (!isDelivered) expect(said).toHaveLength(1);
  }
  return world41;
}
export type Linked = Awaited<ReturnType<typeof linked>>;

/** The Work `w1` has its pull request open. Its run concluded, or still goes on. */
export async function published(isConcluded = true) {
  const place = await linked();
  place.label();
  await place.go(2);
  place.publish(isConcluded);
  await place.go(2);
  const { issue, works, calls, tracker } = place;
  return {
    ...place,
    w: (cycle: number) => works().find(({ work }) => work.cycle === cycle)!.work,
    /** What the team reads in the ticket, without the claims and the markers. */
    said: () =>
      issue.comments
        .map(({ body }) => body.split("\n").slice(1).join("\n"))
        .filter((body) => body.includes("cancelado**")),
    /** Somebody takes the label away, and the Factory does all that it can. */
    unlabel: async (minutes = 2) => {
      issue.labels = [];
      await place.go(minutes);
    },
    /** How many readings of the pull requests, and of the whole ticket, go out in `minutes`. */
    async readingsIn(minutes: number) {
      const from = calls.length;
      tracker.asked.length = 0;
      await place.go(minutes);
      const reads = calls.slice(from).filter(({ name }) => name === "pullRequestIntegration.read");
      return {
        ofPullRequests: reads.map(({ request }) => (request["units"] as string[]).length),
        ofTicket: tracker.asked.filter(({ what }) => what.startsWith("whole")).length,
      };
    },
  };
}
export type Place = Awaited<ReturnType<typeof published>>;

/** What GitHub says of a pull request. */
export const merged = { kind: "integrated" } as const;
export const undetermined = { kind: "undetermined" } as const;
export const inconclusive = { kind: "inconclusive" } as const;
export const elsewhere = { kind: "integrated-elsewhere", branch: "release/2.x" } as const;
