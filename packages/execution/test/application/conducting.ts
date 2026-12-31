import { textOf } from "@factory/shared/clock";
import { sampleOutcomes } from "../../api-test/publish-activity.ts";
import type { ChangeAroundActivity } from "../../src/api/change-around-activity.ts";
import type { ActOn, StopActs } from "../../src/api/stop-acts.ts";
import type { Stop, StopCause, StopCode, Value } from "../../src/api/types.ts";
import { queuesObject } from "../../src/application/compare-queues.ts";
import { isCeasing } from "../../src/domain/invocation.ts";
import type { Inspection } from "../../src/domain/judgement.ts";
import type { Occurrence, Result, Run } from "../../src/domain/run.ts";
import { delayOf, stateOf } from "../../src/domain/situation.ts";
import type { AgentScript } from "../doubles/agent-script.ts";
import { modelKey, nothing } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";
import { verify } from "../domain/verify.ts";
import { flush } from "./ceasing.ts";
import { definition, preparing } from "./preparing.ts";

/** With this one, nothing is ever wrong with the form of the result. */
export const right: Value = { alerts: [], title: "A title", body: "A body", justification: "Why." };
const isRight = (output: Value | undefined) => JSON.stringify(output) === JSON.stringify(right);
type PreserveRequest = Parameters<ChangeAroundActivity["preserve"]>[0];
/** What has to become of a delivery, after its inspection. `waits`: nobody could look at it yet. */
type Fate = "is right" | "comes back" | "is refused" | "waits";
/** The orders after which what an agent delivered does not count. */
const forbidding = ["interrupted", "ended", "the Installation stops"];

/** What nothing but an act of the team takes away. */
const heldByTheTeam: readonly StopCode[] = [
  "attempts-exhausted",
  "failed",
  "output-invalid",
  "preparation-blocked",
  "process-unreadable",
  "time-exhausted",
  "cost-exhausted",
  "reserve-exhausted",
  "native-refused",
];
/** After the first failure, and five more. */
const isGivenUp = (failed?: { readonly times: number }) => failed !== undefined && failed.times > 5;

/** `r1` with the real use cases, conducted by hand, and who accuses what may never happen, from what is outside of the record. */
export function conducting(script: AgentScript, change: Partial<Run> = {}) {
  const place = preparing(change, nothing(), (turn) => {
    const { message, order: asked } = turn;
    const told = message.kind === "correct" ? message.text : message.context.returned;
    // What a Controller that fell had sent to a process that is over is heard by nobody.
    const isHeard = machine.processes.get(asked.invocation)?.isAlive === true;
    if (isHeard && last?.fate === "comes back" && !gone.has(last.sandbox) && !told)
      accusations.push("an agent does not hear why its result came back");
    return script(turn);
  });
  const { clock, machine, files, kept, commands, grants, situation, operation, engineering } =
    place;
  const { steering, ofEngineering } = place;
  const accusations: string[] = [];
  /** The orders that were answered, and nobody took back. */
  const orders = new Set<string>();
  /** The sandboxes that Resources already said to be gone. */
  const gone = new Set<string>();
  /** The ones that were asked to be left, and the ones whose work the team gave up. */
  const left = new Set<string>();
  const discarded = new Set<string>();
  /** What an agent did there is nowhere else, and it may still be saved. */
  const isOnlyThere = (resource: string) =>
    engineering.isAtRisk(resource) && !gone.has(resource) && !discarded.has(resource);

  /** What the last agent that finished delivered. */
  let delivered: Value | undefined;
  /** The sandbox of the agent that delivered last. */
  let deliveredIn = "";
  /** The last delivery that was inspected. */
  let last: { sandbox: string; number: number; answer: Inspection; fate: Fate } | undefined;
  /** The sandboxes whose code was refused. */
  const refused = new Set<string>();
  /** The activities with a result. */
  const accepted = new Set<string>();
  /** The stops that somebody asked something about. */
  const named = new Set<string>();
  /** How many attempts there may be, by the process and by the acts; and the sandbox of the one refused for good, until somebody gives another. */
  let attempts = place.occurrence().limits.attempts;
  let refusedLast: string | undefined;
  place.witness.turns = (end) => {
    delivered = end.kind === "delivered" ? end.output : undefined;
  };
  place.witness.inspects = ({ sandbox, delivery: number }, answer) => {
    const fates: Record<Inspection["kind"], Fate> = {
      acceptable: isRight(delivered) ? "is right" : "comes back",
      correctable: "comes back",
      "not-preserved": "waits",
      "integrity-lost": "is refused",
      "not-inspectable": "is refused",
    };
    const fate = fates[answer.kind];
    last = { sandbox, number, answer, fate };
    if (answer.kind !== "integrity-lost") return;
    refused.add(sandbox);
    refusedLast = sandbox;
  };
  function noteDelivery(before: Run | undefined, next: Run): void {
    const numberIn = (run?: Run) => run?.occurrences[0]?.delivery?.number;
    const number = numberIn(next);
    if (number !== undefined && number !== numberIn(before))
      deliveredIn = next.invocations.at(-1)!.sandbox;
  }
  function noteStops(before: Run | undefined, next: Run): void {
    const open = new Set(next.stops.map(({ stop }) => stop));
    const isOnlyOfTheTeam = ({ code }: StopCause) => heldByTheTeam.includes(code);
    for (const { stop, causes } of before?.stops ?? [])
      if (!open.has(stop) && !named.has(stop) && causes.some(isOnlyOfTheTeam))
        accusations.push("a stop is over, and nobody resolved it");
  }
  // How many times a defect repeated is no news.
  const said = (each: readonly Stop[]) =>
    JSON.stringify(each, (key, value: unknown) => (key === "times" ? undefined : value));
  /** Once everything was heard, what the requester knows of the stops is what is recorded. */
  function noteHeard(before: Run, next: Run): void {
    if (next.owed.length > 0 || (next.owed === before.owed && next.stops === before.stops)) return;
    if (said(steering.events.known("r1").stops) !== said(next.stops))
      accusations.push("a stop is not what the requester heard");
  }
  type Facts = readonly (readonly [boolean, string])[];
  /** The slots that somebody hears of between the two: that they are free, or that they stay with the work that is at risk. */
  function saidBetween(before: Run, next: Run): readonly string[] {
    const released = next.owed
      .filter(({ number }) => number > before.lastEvent)
      .flatMap((event) => (event.kind === "environment-released" ? [event.allocation] : []));
    const { retained } = next;
    return retained && !before.retained ? [...released, retained.allocation] : released;
  }
  const resourceOf = ({ sandbox }: Run) => sandbox?.resource ?? "";
  function noteEnvironment(before: Run, next: Run): void {
    const { allocation } = before;
    if (allocation === next.allocation && before.sandbox === next.sandbox) return;
    const resource = resourceOf(before);
    const isInUse = resource !== "" && !place.sandboxes.released.has(resource);
    const gone = allocation === null || allocation === next.allocation ? [] : [allocation];
    const facts: Facts = [
      [isInUse && resourceOf(next) !== resource, "a sandbox is forgotten, and it is still in use"],
      [
        JSON.stringify(saidBetween(before, next)) !== JSON.stringify(gone),
        "a slot is let go of, and nobody hears of it, or hears of another one",
      ],
      [
        gone.length > 0 && next.retained === null && isOnlyThere(resource),
        "a slot is let go of with work that nobody saved",
      ],
    ];
    accusations.push(...facts.flatMap(([isWrong, text]) => (isWrong ? [text] : [])));
  }
  function noteAttempt(before: Run, next: Run): void {
    const isOpen = ({ occurrences }: Run) => occurrences[0]?.isAttemptOpen === true;
    const isFailed = isOpen(before) && !isOpen(next) && !next.occurrences[0]!.result;
    if (isFailed && left.has(resourceOf(before)))
      accusations.push("an attempt fails because of a sandbox where nobody works any more");
  }
  /** How many times Engineering was asked again about the work of each stop that nobody asked anything about, and the last number that it got. */
  const askedAlone = new Map<string, number>();
  let lastQuestion = 0;
  function noteQuestion({ sandbox, cessation }: PreserveRequest): void {
    const { stops, level } = place.run();
    const isAtRisk = ({ causes }: Stop) => causes.some(({ code }) => code === "not-preserved");
    const stop = stops.find(isAtRisk)?.stop;
    const isRepeated = cessation === lastQuestion;
    lastQuestion = cessation;
    if (!stop || isRepeated || named.has(stop) || gone.has(sandbox) || level.level === "ended")
      return;
    askedAlone.set(stop, (askedAlone.get(stop) ?? 0) + 1);
    if (askedAlone.get(stop)! > 1)
      accusations.push("Engineering is asked again and again, and the team did not ask");
  }
  place.witness.preserves = (request) => {
    noteQuestion(request);
    const { sandbox, final, nothingRan } = request;
    const isGivenUpOn = place.run().invocations.some((each) => each.commands === "abandoned");
    const isBusy = [...commands].some(({ resource }) => resource === sandbox);
    const facts: Facts = [
      [
        isAnyAlive() || (isBusy && !isGivenUpOn),
        "work is saved while something may still change it",
      ],
      [nothingRan && isOnlyThere(sandbox), "nobody says that an agent worked there"],
    ];
    accusations.push(...facts.flatMap(([isWrong, text]) => (isWrong ? [text] : [])));
    if (final) left.add(sandbox);
  };
  place.witness.releases = (resource) => {
    const facts: Facts = [
      [isAnyAlive(), "a sandbox is let go of with an agent alive"],
      [
        isOnlyThere(resource) && place.run().level.level !== "ended",
        "a sandbox is let go of with work that nobody saved",
      ],
    ];
    accusations.push(...facts.flatMap(([isWrong, text]) => (isWrong ? [text] : [])));
  };
  const factsOfDelivery = ({ output }: Result, known?: Occurrence): Facts => [
    [isAnyAlive(), "a result is accepted with an agent alive"],
    [
      last?.answer.kind !== "acceptable" || last.number !== known?.delivery?.number,
      "a result is accepted, and what it left was not",
    ],
    [!isRight(output), "a result with a wrong form is accepted"],
  ];
  const factsOfEnd = (): Facts => [
    [place.publishing.answers.at(-1)?.kind !== "done", "it ends as published, and it was not"],
  ];
  function noteFinish(before: Run, next: Run): void {
    if (next.outcome === before.outcome) return;
    const facts: Facts = [
      [before.outcome !== null, "it is over twice"],
      [isAnyAlive(), "it is over with an agent alive"],
      [grants.granted.size > 0, "it is over with an access open"],
      [
        next.retained === null && [...engineering.sandboxes.keys()].some(isOnlyThere),
        "it is over with work that nobody saved, and nobody hears of it",
      ],
      [
        next.outcome !==
          (orders.has("ended") || next.level.level === "ended" ? "ended" : "concluded"),
        "it is over as something else",
      ],
    ];
    accusations.push(...facts.flatMap(([isWrong, text]) => (isWrong ? [text] : [])));
  }
  /** How the activity reads now, for anyone who looks at it. */
  const reads = (run: Run, each: Occurrence) => ({
    state: stateOf(run, each, kept.restriction),
    reason: delayOf(run, each, kept.restriction),
  });
  function noteStates(next: Run): void {
    const isAtWork = ({ position }: Occurrence) =>
      next.invocations.some(
        (each) => each.position === position && machine.processes.get(each.id)?.isAlive,
      );
    for (const each of next.occurrences)
      if (isAtWork(each) && reads(next, each).state !== "in-progress")
        accusations.push("an agent is alive, and its activity does not say it");
  }
  /** Nothing else happens until some time passes. */
  function noteSilence(): void {
    const run = place.run();
    const isSoon = (until: number) => Math.abs(until - clock.elapsed()) <= 1000;
    if (running.size > 0 || kept.failed.size > 0 || waits.values().some(isSoon)) return;
    if (run.invocations.some(isCeasing)) return;
    for (const each of run.occurrences) {
      const { state, reason } = reads(run, each);
      const isPublished = each.publication?.answer?.kind === "under-way";
      const facts: Facts = [
        [state === "in-progress" && !isPublished, "an activity seems to go on, and nothing does"],
        [state === "due" && reason === null, "an activity does not go on, and nobody says why"],
      ];
      accusations.push(...facts.flatMap(([isWrong, text]) => (isWrong ? [text] : [])));
    }
  }
  const keep = kept.runs.set.bind(kept.runs);
  kept.runs.set = (id, next) => {
    const before = kept.runs.get(id);
    noteStates(next);
    noteDelivery(before, next);
    noteStops(before, next);
    if (before) {
      noteEnvironment(before, next);
      noteAttempt(before, next);
      noteFinish(before, next);
      noteHeard(before, next);
    }
    for (const { position, result, publication } of next.occurrences) {
      const known = before?.occurrences.find((each) => each.position === position);
      if (result === null || known?.result) continue;
      const facts: Facts = [
        [accepted.has(position), "a result is accepted twice"],
        ...[...orders].map(
          (order) => [forbidding.includes(order), `a result is accepted after: ${order}`] as const,
        ),
        ...(publication ? factsOfEnd() : factsOfDelivery(result, known)),
      ];
      accusations.push(...facts.flatMap(([isWrong, text]) => (isWrong ? [text] : [])));
      accepted.add(position);
    }
    return keep(id, next);
  };

  const isAnyAlive = () => [...machine.processes.values()].some(({ isAlive }) => isAlive);
  place.witness.creates = ({ invocation: id }, supervisors) => {
    const known = place.run().invocations.find((each) => each.id === id);
    const resource = place.run().sandbox!.resource!;
    // What the agents of a run share outlives each one of them.
    files.write("records/harness/r1/pi/state", id);
    const facts: Facts = [
      [isAnyAlive(), "two agents are alive"],
      ...[...orders].map((order) => [true, `an agent is born after: ${order}`] as const),
      [gone.has(resource), "an agent is born in a sandbox that is gone"],
      [left.has(resource), "an agent is born in a sandbox that is being left"],
      [refused.has(resource), "an agent is born in a sandbox whose code was refused"],
      [isUnjudged(), "an agent is born over a delivery that waits"],
      [known!.attempt > attempts, "an agent is born in an attempt that nobody gave"],
      // One that was lost before anybody heard the answer is a failure like any other.
      [
        refusedLast !== undefined && !gone.has(refusedLast),
        "an agent is born after its code was refused, and nobody gave another attempt",
      ],
      [
        [...commands].some((command) => command.resource === resource),
        "an agent is born beside a command of another one",
      ],
      [known?.end !== null || !supervisors.has(id), "an agent that the records do not know"],
      [
        (kept.quotas.get(modelKey(known!.profile))?.until ?? "") > textOf(clock.now()),
        "an agent is born with a model that has no quota",
      ],
      [
        !known?.grants.length || known.grants.some((grant) => !grants.granted.has(grant)),
        "an agent without its access",
      ],
    ];
    accusations.push(...facts.flatMap(([isWrong, text]) => (isWrong ? [text] : [])));
  };
  place.witness.publishes = ({ version }) => {
    const { answer } = place.authorization.units.get("u1")!;
    const facts: Facts = [
      ...[...orders].map((order) => [true, `it is published after: ${order}`] as const),
      [answer.kind !== "yes", "it is published, and nobody authorizes it"],
      [version !== place.occurrence().result!.version, "a version that nobody accepted"],
    ];
    accusations.push(...facts.flatMap(([isWrong, text]) => (isWrong ? [text] : [])));
  };
  place.witness.ends = (grant) => {
    const { id } = place.run().invocations.find(({ grants: own }) => own.includes(grant))!;
    if (machine.processes.get(id)?.isAlive)
      accusations.push("the access ends with the agent alive");
  };

  /** The sandbox of the last delivery is still there, and nobody said what is wrong with it. */
  function isUnjudged(): boolean {
    const { delivery } = place.occurrence();
    if (delivery?.output === undefined || gone.has(deliveredIn)) return false;
    // Its work was saved, or given up, and nobody will ever look at it.
    if (last?.fate === "waits" && left.has(deliveredIn)) return false;
    return last?.number !== delivery.number || ["is right", "waits"].includes(last.fate);
  }

  let writes = endless();
  let controller = place.controller(writes);
  /** The objects with an operation in progress. */
  let running = new Map<string, { wasWoken: boolean }>();
  /** Until when each operation waits, by object. */
  let waits = new Map<string, number>();
  const failures: unknown[] = [];
  /** The slot that the requester gives for each need, the ones that the run took, and until when it does not ask again about the last need. */
  const slots = new Map<string, string>();
  const taken = new Set(["a1"]);
  const settled = new Set<string>();
  let asking = { need: "", until: 0 };
  /** What the last Controller had given up, and this one tries once. */
  let tried = new Set<string>();
  const hasFallen = () => writes.done >= writes.last;
  function wake(object?: string): void {
    const isMeant = (key: string) => object === undefined || key.startsWith(`${object} `);
    for (const key of waits.keys()) if (isMeant(key)) waits.delete(key);
    for (const [other, turn] of running) if (isMeant(`${other} `)) turn.wasWoken = true;
  }
  place.bell.wake = wake;

  /** Another Controller, over what the last one left. */
  async function restart() {
    writes = endless();
    controller = place.controller(writes);
    running = new Map();
    waits = new Map();
    asking = { need: "", until: 0 };
    tried = new Set([...kept.failed].flatMap(([key, failed]) => (isGivenUp(failed) ? [key] : [])));
    accusations.push(...verify(definition.processes["standard"]!, place.run()));
    await controller.recover();
  }

  /** Tells the module what the loop gave up. */
  function tell(): void {
    for (const [key, failed] of kept.failed) {
      if (!isGivenUp(failed) || failed.isTold) continue;
      kept.failed.set(key, { ...failed, isTold: true });
      const [object, operation] = key.split(" ") as [string, string];
      controller.giveUp({ object, operation, times: failed.times }).catch(() => {
        kept.failed.set(key, failed);
      });
    }
  }

  /** The requester gives a slot for each need that it hears of. */
  function provide(): void {
    const { need } = steering.events.known("r1");
    if (need === null || settled.has(need)) return;
    if (asking.need === need && clock.elapsed() < asking.until) return;
    const allocation = slots.get(need) ?? `slot-${slots.size + 2}`;
    slots.set(need, allocation);
    asking = { need, until: clock.elapsed() + 1000 };
    // Who asked asks again, if the Controller fell or could not record it.
    controller.provideEnvironment({ run: "r1", need, allocation }).then(
      ({ kind }) => {
        if (kind === "withheld") return;
        settled.add(need);
        if (kind === "taken") taken.add(allocation);
      },
      () => undefined,
    );
  }

  /** Begins everything that is due, as the loop does. */
  function look(): void {
    tell();
    if (hasFallen()) return;
    provide();
    const { cease, accept, publish, compare, leave, deliver, ...work } = controller;
    const comparing = {
      objects: compare.objects,
      plan: (object: string) => (object === queuesObject ? compare.plan(clock.now()) : { due: [] }),
    };
    const parts = [cease, accept, work, publish, comparing, leave, deliver];
    const mine = running;
    const dueIn = (object: string) => parts.flatMap(({ plan }) => plan(object).due);
    for (const object of new Set(parts.flatMap(({ objects }) => objects()))) {
      // To finish is one write, made at once.
      if (hasFallen()) return;
      if (mine.has(object)) continue;
      const operation = dueIn(object).find(({ name, stopsWhenExhausted }) => {
        const key = `${object} ${name}`;
        if (stopsWhenExhausted && isGivenUp(kept.failed.get(key)) && !tried.has(key)) return false;
        return (waits.get(key) ?? 0) <= clock.elapsed();
      });
      if (!operation) continue;
      const { name, mark } = operation;
      const turn = { wasWoken: false };
      mine.set(object, turn);
      const key = `${object} ${name}`;
      const wait = (seconds: number) => waits.set(key, clock.elapsed() + seconds * 1000);
      function fail(error: unknown): void {
        failures.push(error);
        tried.delete(key);
        kept.failed.set(key, { times: (kept.failed.get(key)?.times ?? 0) + 1, isTold: false });
      }
      operation
        .run(new AbortController().signal)
        .then(
          (again) => {
            if (mine !== running || hasFallen()) return;
            if (again) wait(turn.wasWoken ? 1 : again.waitSeconds);
            // The loop looks at once.
            else if (dueIn(object).some((each) => each.name === name && each.mark === mark))
              fail(new Error(`${object}: ${name} ended, and ${mark} is still due`));
            else kept.failed.delete(key);
          },
          (error: unknown) => {
            // The next Controller does it again.
            if (mine !== running || hasFallen()) return;
            fail(error);
            wait(1);
          },
        )
        .finally(() => mine.delete(object));
    }
  }

  /** What stays without an answer, from the point with that number on. */
  let isHeld: () => boolean = () => false;
  let happens: (() => Promise<void>) | undefined;

  /** Whether the last look changed nothing. */
  let isSilent = false;
  /** Whether something happened. */
  async function step(): Promise<boolean> {
    if (hasFallen()) await restart();
    const before = place.points.length;
    const known = place.run();
    look();
    do await flush();
    while (place.disk.reads > 0);
    if (isHeld() && happens) {
      const act = happens;
      happens = undefined;
      await act();
    }
    isSilent = place.run() === known;
    return place.points.length > before;
  }
  /** Whether it came to be so before everything waits for the time to pass. */
  async function settles(isSo: () => boolean): Promise<boolean> {
    // Without anything new twice, all of them wait.
    for (let quiet = 0; quiet < 2; quiet++) {
      if (await step()) quiet = 0;
      if (isSo()) return true;
    }
    if (isSilent) noteSilence();
    return false;
  }
  /** The time passes, some seconds after others, until it is so. */
  async function until(isSo: () => boolean, { most = 1800, every = 1 } = {}): Promise<void> {
    for (let left = most; left > 0; left -= every) {
      if (await settles(isSo)) return;
      // Nothing else happens while it waits for quota.
      await clock.advance((place.occurrence().waiting && isLeft() ? 15 : every) * 1000);
    }
    const found = [failures.map(String), place.run()];
    throw new Error(`it is not so after ${most} s: ${JSON.stringify(found)}`);
  }
  const pass = (seconds: number) => {
    const end = clock.elapsed() + seconds * 1000;
    return until(() => clock.elapsed() >= end, { every: 15 });
  };

  /** Repeated by who gives it, if the Controller falls before it answers, or cannot record it. */
  async function order(give: () => Promise<unknown>): Promise<void> {
    try {
      await give();
    } catch (error) {
      if (hasFallen()) await restart();
      else if (!writes.full) throw error;
      await order(give);
    }
  }
  let version = 0;
  const setLevel = (level: Run["level"]["level"]) =>
    order(() => controller.runControl.setLevel({ run: "r1", version: ++version, level }));
  /** The Installation did not take it, and the requester asks again after the next start. */
  let isFreeOwed = false;
  async function free(): Promise<void> {
    if (orders.has("ended")) return;
    isFreeOwed = place.condition.isStopping;
    if (isFreeOwed) return;
    orders.delete("interrupted");
    orders.delete("suspended");
    await setLevel("free");
  }
  const tellInstallation = () => order(() => controller.installationChanges.changed());
  const setMinutes = (minutes: number) =>
    order(() =>
      controller.runReserve.set({
        run: "r1",
        version: ++version + 1,
        minutes,
        costMicroUsd: 20_000_000,
      }),
    );

  type Asked = { readonly ask: () => Promise<{ readonly kind: string }>; readonly answer: string };
  /** The acts that got an answer. */
  const answered: Asked[] = [];
  let acts = 0;
  /** Two people ask for the same thing at the same time. Only one of them gets it, and each act asked again gets the same answer. */
  async function act(
    stop: string,
    ask: (acts: StopActs, on: ActOn) => Promise<{ readonly kind: string }>,
  ): Promise<readonly { readonly kind: string; readonly remaining?: readonly StopCode[] }[]> {
    named.add(stop);
    const asks = [++acts, ++acts].map((id) => async () => {
      return await ask(controller.stopActs, { run: "r1", stop, act: `act-${id}` });
    });
    let answers: Awaited<ReturnType<typeof act>> = [];
    await order(async () => void (answers = await Promise.all(asks.map((each) => each()))));
    if (answers.filter(({ remaining }) => remaining?.length === 0).length > 1)
      accusations.push("two acts resolved the same stop");
    for (const [index, answer] of answers.entries())
      if (answer.kind !== "withheld")
        answered.push({ ask: asks[index]!, answer: JSON.stringify(answer) });
    for (const known of answered) {
      let again = "";
      await order(async () => void (again = JSON.stringify(await known.ask())));
      if (again !== known.answer) accusations.push(`an act got ${known.answer}, and then ${again}`);
    }
    return answers;
  }
  /** What the test broke is well again. */
  const team = { fixes: (): void => undefined };
  /** What the team does about each cause: first it fixes what is wrong, and then it asks. */
  async function resolveStops(): Promise<void> {
    async function grant(stop: string) {
      const answers = await act(stop, (acts, on) => acts.grantAttempt(on));
      if (answers.every(({ kind }) => kind !== "done")) return;
      attempts += 1;
      refusedLast = undefined;
    }
    const check = (stop: string) => act(stop, (acts, on) => acts.checkAgain(on));
    const proceed = (stop: string) => act(stop, (acts, on) => acts.proceed(on));
    async function raise(stop: string, limit: "minutes" | "cost", value: number) {
      await act(stop, (acts, on) => acts.setLimit({ ...on, limit, value }));
      await proceed(stop);
    }
    const answers: Readonly<Record<StopCode, (stop: string) => Promise<unknown>>> = {
      "attempts-exhausted": grant,
      failed: grant,
      "output-invalid": grant,
      "queue-exhausted": (stop) => act(stop, (acts, on) => acts.restartQueue(on)),
      "time-exhausted": (stop) => raise(stop, "minutes", 180),
      "cost-exhausted": (stop) => raise(stop, "cost", 20_000_000),
      async "reserve-exhausted"(stop) {
        await setMinutes(180);
        await proceed(stop);
      },
      "preparation-blocked": check,
      "process-unreadable": check,
      "access-blocked": check,
      "not-preserved": check,
      "native-held": check,
      "native-refused": grant,
      // Only who publishes finds out.
      "native-unresolved": () => pass(15),
      "internal-failure": check,
      "condition-without-value": async () => undefined,
    };
    team.fixes();
    for (const { stop, causes } of place.run().stops)
      for (const { code } of causes) await answers[code](stop);
  }

  const isOver = () => place.run().invocations.every(({ endedAt }) => endedAt !== null);
  const isLeft = () => place.run().allocation === null && place.run().sandbox === null;

  /** Who publishes is at it, and the environment stays until it says something. */
  const isPublishing = () =>
    place.run().occurrences.at(-1)!.publication?.answer?.kind === "under-way";
  /** No agent has anything else to do. */
  const isAccepted = () => place.occurrence().result !== null || (orders.has("ended") && isOver());
  const shared = () => [...files.texts.keys()].filter((path) => !path.startsWith("contents/"));

  /** What is wrong with what each consumer heard until the end. */
  function misheard(): readonly (readonly [unknown, unknown, string])[] {
    const { outcome, retained, occurrences, stops } = place.run();
    if (outcome === null) return [];
    const known = steering.events.known("r1");
    const [end] = steering.endings.received;
    const spent = occurrences.reduce(
      (total, each) => total + each.spent.costMicroUsd / 10_000 + each.spent.unknownMessages,
      0,
    );
    return [
      [ofEngineering.received, steering.endings.received, "the end, for Engineering"],
      [end?.kind, outcome, "the end, for the requester"],
      [end?.number, steering.events.received.length + 1, "the number of the end"],
      [end?.kind === "ended" ? end.retained : null, retained, "the work that stays"],
      [
        end && end.spent.costMicroUsd / 10_000 + end.spent.unknownMessages,
        spent,
        "what it spent, for the requester",
      ],
      [said(known.stops), said(stops), "the stops, for the requester"],
      [
        [...known.released, ...(retained ? [retained.allocation] : [])].toSorted(),
        [...taken].toSorted(),
        "the slots that come back",
      ],
      [[...kept.failed.keys()], [], "the failures of a run that is over"],
      [shared(), [], "the files of the agents"],
    ];
  }

  const tellOfSandbox = () =>
    order(() => controller.resourceChanges.changed({ owner: { type: "work", unit: "u1" } }));

  return {
    ...place,
    /** It is over, everybody knows it, and nothing is left. */
    isDone: () =>
      place.run().outcome !== null && place.run().owed.length === 0 && shared().length === 0,
    isAccepted,
    /** Only who publishes makes something else happen. */
    isWaitingForPublisher: () => isPublishing() && isAccepted(),
    accusations,
    orders,
    failures,
    controller: () => controller,
    until,
    pass,
    restart,
    /** After that number of writes, the Controller falls. */
    fallAfter: (last: number) => void (writes.last = last),
    writes: () => writes.done,
    fillDisk: (full: { after: number; times: number }) => void (writes.full = full),
    /** That point does not go on until `act` ends: the question did not get there yet, or the answer did not come back. */
    meanwhile(
      point: number,
      moment: "asked" | "answered",
      act: (release: () => void) => Promise<void>,
    ) {
      const held = Promise.withResolvers<void>();
      let isReached = false;
      isHeld = () => isReached;
      happens = async () => {
        await act(() => held.resolve());
        held.resolve();
      };
      place.course.reached = async (...reached) => {
        if (reached[0] !== point || reached[1] !== moment) return;
        isReached = true;
        await held.promise;
      };
    },
    interrupt: async () => {
      await setLevel("interrupted");
      orders.add("interrupted");
    },
    end: async () => {
      await setLevel("ended");
      orders.add("ended");
    },
    suspend: async () => {
      orders.delete("interrupted");
      await setLevel("suspended");
      orders.add("suspended");
    },
    free,
    stopInstallation: async () => {
      place.condition.isStopping = true;
      await tellInstallation();
      orders.add("the Installation stops");
    },
    startInstallation: async () => {
      // The stop is over only when nothing is in use, or the team knows what holds it.
      const isAtRisk = () =>
        place.run().stops.some(({ causes }) => causes.some(({ code }) => code === "not-preserved"));
      await until(() => isLeft() || isAtRisk());
      orders.delete("the Installation stops");
      place.condition.isStopping = false;
      await tellInstallation();
      if (isFreeOwed) await free();
    },
    endTime: async () => {
      await setMinutes(0);
      orders.add("no time is left");
    },
    giveTime: async () => {
      orders.delete("no time is left");
      await setMinutes(180);
      await resolveStops();
    },
    team,
    /** What happens to a run that stopped, and that nothing else takes forward. */
    whenStopped: resolveStops,
    resolveStops,
    /** The team does not wait for the quota. */
    retryQuota: () => order(() => controller.retryQuota({ run: "r1" })),
    loseSandbox: async () => {
      const resource = place.run().sandbox?.resource;
      if (!resource) return;
      situation.situations.set(resource, { kind: "ceased" });
      operation.end(resource);
      engineering.gone.add(resource);
      await tellOfSandbox();
      gone.add(resource);
    },
    /** Engineering cannot look at what is in the sandbox. */
    silence: async () => {
      const resource = place.run().sandbox?.resource;
      if (resource) engineering.silent.add(resource);
    },
    /** Resources finds out that it runs, goes on losing it and finding it, and tells it each time. `isWell`: Engineering can look again too. */
    comeBack: async ({ isWell = true } = {}) => {
      if (isWell) engineering.silent.clear();
      for (let times = 0; times < 3; times++) {
        await tellOfSandbox();
        await pass(15);
      }
    },
    answerAgain: async () => {
      engineering.silent.clear();
      await resolveStops();
    },
    /** The team gives up the work that is at risk, and Engineering knows it. */
    discard: async () => {
      const { stops, sandbox } = place.run();
      const [atRisk] = stops.filter(({ causes }) =>
        causes.some(({ code }) => code === "not-preserved"),
      );
      if (!atRisk) return;
      if (sandbox?.resource) {
        discarded.add(sandbox.resource);
        left.add(sandbox.resource);
      }
      await act(atRisk.stop, (acts, on) => acts.continueFromSafePoint(on));
    },
    isOver,
    /** Nothing is in use any more. */
    isLeft,
    isPublishing,
    /** Who publishes got to the end. */
    publish: async () => {
      const { unit, run: id, position, attempt } = place.publishing.requests.at(-1)!;
      const activity = { unit, run: id, position, attempt };
      const answer = place.publishing.change(activity, sampleOutcomes.done);
      await order(() => controller.nativeAnswers.published({ ...activity, answer }));
    },
    /** What is wrong with what is left, also in the record. */
    problems(): readonly string[] {
      const run = place.run();
      const working = run.invocations.filter(({ endedAt }) => endedAt === null);
      const alive = [...machine.processes].filter(([, { isAlive }]) => isAlive).map(([id]) => id);
      const { costMicroUsd, unknownMessages } = run.occurrences[0]!.spent;
      const facts: readonly (readonly [unknown, unknown, string])[] = [
        [alive, working.map(({ id }) => id), "the agents that are alive"],
        [
          [...grants.granted].toSorted(),
          working.flatMap((each) => each.grants).toSorted(),
          "the accesses that are open",
        ],
        // Each message of the scripts costs the same.
        [costMicroUsd / 10_000 + unknownMessages, kept.counted.size, "the messages that count"],
        [
          [...engineering.sandboxes.keys()].filter(
            (each) => each !== "sb0" && !gone.has(each) && !place.sandboxes.released.has(each),
          ),
          run.sandbox?.resource ? [run.sandbox.resource] : [],
          "the sandboxes that are in use",
        ],
        [[...controller.supervisors.keys()], working.map(({ id }) => id), "who attends them"],
        [verify(definition.processes["standard"]!, run), [], "the record"],
        ...misheard(),
      ];
      return [
        ...accusations,
        ...(happens ? ["the test did not get to the point that it chose"] : []),
        ...facts
          .filter(([found, expected]) => JSON.stringify(found) !== JSON.stringify(expected))
          .map(([found, expected, what]) => `${what}: ${JSON.stringify([found, expected])}`),
      ];
    },
  };
}
export type Conducted = ReturnType<typeof conducting>;
