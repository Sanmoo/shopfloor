import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { InstallationControl } from "../src/api/installation-control.ts";
import type { Command, NotApplied, Waiting } from "../src/api/types.ts";

export type InstallationControlSetup = {
  /** Again over the same records, as after a restart in this mode. */
  open: (mode: "controller" | "cli") => Promise<InstallationControl>;
  /** Since when the Installation withholds what a stop withholds, by a read. null: it does not. */
  stoppingSince: () => Promise<string | null>;
  /** Time goes by. */
  later: () => void;
  /** Uses the identity in another act. */
  useElsewhere: (command: Command) => Promise<void>;
  /** Since when the records are closed, by a read. null: they are open. */
  closedAt: () => Promise<string | null>;
  /** What a fall between the mark and the receipt leaves: the records closed, or open again, and no command that did it. */
  leaveMark: (closedAt: string | null) => Promise<void>;
  /** What the other modules have from now on. At first, nothing.
   *  `pending`: E1, of `execution`, has not ended, and `resources` cannot tell. `unpublished`: W2 ended with commits that were never published. */
  leave: (what: "pending" | "unpublished") => void;
};

const command = { id: "1-6a3f0c52-0d3b-4d0e-9f57-3c1f2f0a7b11", author: "ops" };
const another = { id: "1-b1c7de90-58a4-4c39-8a55-91d0c7c5e222", author: "ana" };
const old = { id: "0-c92e4f1a-7b06-4a7e-b8a3-20d6e1f4a333", author: "ops" };
const since = "2026-12-24T09:00:00.000Z";
const waiting: readonly Waiting[] = [
  {
    participant: "execution",
    answer: "pending",
    items: [{ subject: "Execução do processo E1", cause: "não terminou", action: "espere" }],
    reason: null,
  },
  {
    participant: "resources",
    answer: "inconclusive",
    items: [],
    reason: "o registro não pode ser lido",
  },
];

/** One of the two acts on the records. */
type Act<T> = (control: InstallationControl, command: Command) => Promise<T>;
const close: Act<Awaited<ReturnType<InstallationControl["closeRecords"]>>> = (control, request) =>
  control.closeRecords({ command: request });
const reopen: Act<Awaited<ReturnType<InstallationControl["reopenRecords"]>>> = (control, request) =>
  control.reopenRecords({ command: request });

/** Neither the act nor its repetition, by the CLI after a restart, changes the mark. */
async function marksNothing<T>(
  { open, closedAt, leaveMark }: InstallationControlSetup,
  act: Act<T>,
  mark: string | null,
  mode: "controller" | "cli" = "cli",
  request: Command = command,
): Promise<T> {
  await leaveMark(mark);
  const answer = await act(await open(mode), request);
  assert.deepEqual(await act(await open("cli"), request), answer);
  assert.equal(await closedAt(), mark);
  return answer;
}

/** Another command undoes the act, and its repetition does not do it again. */
async function onlyOnce<T>(
  { open, closedAt, leaveMark }: InstallationControlSetup,
  act: Act<T>,
  mark: string | null,
  undo: Act<unknown>,
): Promise<T> {
  await leaveMark(mark);
  const answer = await act(await open("cli"), command);
  await undo(await open("cli"), another);
  const undone = await closedAt();
  assert.deepEqual(await act(await open("cli"), command), answer);
  assert.equal(await closedAt(), undone);
  return answer;
}

async function twiceAtOnce<T>({ open }: InstallationControlSetup, act: Act<T>): Promise<T> {
  const control = await open("cli");
  const [answer, repeated] = await Promise.all([act(control, command), act(control, command)]);
  assert.deepEqual(repeated, answer);
  return answer;
}

export const installationControlContractTests = contractTests<
  InstallationControl,
  InstallationControlSetup
>("installation-control", "provided", {
  stop: {
    stopping: {
      "it holds at once": async ({ open, stoppingSince }) => {
        const control = await open("controller");
        assert.isNull(await stoppingSince());
        const answer = await control.stop({ command });
        assert.isNotNull(await stoppingSince());
        return answer;
      },
      "another identity finds the same stop": async ({ open, stoppingSince, later }) => {
        const control = await open("controller");
        await control.stop({ command });
        const since = await stoppingSince();
        later();
        const answer = await control.stop({ command: another });
        assert.equal(await stoppingSince(), since);
        return answer;
      },
      "the same identity, after a restart, stops nothing": async ({ open, stoppingSince }) => {
        const answer = await (await open("controller")).stop({ command });
        const control = await open("controller");
        assert.deepEqual(await control.stop({ command }), answer);
        assert.isNull(await stoppingSince());
        return answer;
      },
      "the same identity, twice at the same time": async ({ open, stoppingSince }) => {
        const control = await open("controller");
        const [answer, repeated] = await Promise.all([
          control.stop({ command }),
          control.stop({ command }),
        ]);
        assert.deepEqual(repeated, answer);
        assert.isNotNull(await stoppingSince());
        return answer;
      },
    },
    "not-running": {
      "with the CLI, also when it is repeated to a Controller": async (setup) => {
        const answer = await (await setup.open("cli")).stop({ command });
        const control = await setup.open("controller");
        assert.deepEqual(await control.stop({ command }), answer);
        assert.isNull(await setup.stoppingSince());
        return answer;
      },
    },
    conflict: {
      "the identity was used by another act": async ({ open, stoppingSince, useElsewhere }) => {
        const control = await open("controller");
        await useElsewhere(command);
        const answer = await control.stop({ command });
        assert.isNull(await stoppingSince());
        return answer;
      },
    },
    "stale-epoch": {
      "an identity of the Epoch 0, also when it is repeated": async ({ open, stoppingSince }) => {
        const control = await open("controller");
        const answer = await control.stop({ command: old });
        assert.deepEqual(await control.stop({ command: old }), answer);
        assert.isNull(await stoppingSince());
        return answer;
      },
    },
  },
  closeRecords: {
    closed: {
      "the mark is there, and it says which units were never published": async (setup) => {
        setup.leave("unpublished");
        const control = await setup.open("cli");
        assert.isNull(await setup.closedAt());
        const answer = await close(control, command);
        assert.deepEqual(answer, { kind: "closed", unpublished: ["W2"] });
        assert.isNotNull(await setup.closedAt());
        return answer;
      },
      "already closed, since the first time": async ({ open, closedAt, later }) => {
        const control = await open("cli");
        await close(control, another);
        const first = await closedAt();
        later();
        const answer = await close(control, command);
        assert.equal(await closedAt(), first);
        return answer;
      },
      "after a fall between the mark and the receipt": (setup) => marksNothing(setup, close, since),
      "the same identity, after they were opened again, closes nothing": (setup) =>
        onlyOnce(setup, close, null, reopen),
      "the same identity, twice at the same time": async (setup) => {
        const answer = await twiceAtOnce(setup, close);
        assert.isNotNull(await setup.closedAt());
        return answer;
      },
    },
    pending: {
      "who is missing, each one with its answer, and nothing changes": async (setup) => {
        setup.leave("pending");
        const answer = await marksNothing(setup, close, null);
        assert.deepEqual(answer, { kind: "pending", waiting });
        // It was answered: another command has to ask again.
        setup.leave("unpublished");
        assert.deepEqual(await marksNothing(setup, close, null), answer);
        assert.equal((await close(await setup.open("cli"), another)).kind, "closed");
        return answer;
      },
    },
    "controller-running": {
      "with a Controller, also when it is repeated without one": (setup) =>
        marksNothing(setup, close, null, "controller"),
    },
    conflict: {
      "the identity was used by another act, also by the one that undoes it": async (setup) => {
        await reopen(await setup.open("cli"), another);
        const answer = await marksNothing(setup, close, null, "cli", another);
        await setup.useElsewhere(command);
        assert.deepEqual(await marksNothing(setup, close, null), answer);
        return answer;
      },
    },
    "stale-epoch": {
      "an identity of the Epoch 0, also when it is repeated": (setup) =>
        marksNothing(setup, close, null, "cli", old),
    },
  },
  reopenRecords: {
    reopened: {
      "the mark is gone": async (setup) => {
        const control = await setup.open("cli");
        await close(control, another);
        const answer = await reopen(control, command);
        assert.isNull(await setup.closedAt());
        return answer;
      },
      "already open, as after a fall between the mark and the receipt": (setup) =>
        marksNothing(setup, reopen, null),
      "the same identity, after they were closed again, opens nothing": (setup) =>
        onlyOnce(setup, reopen, since, close),
      "the same identity, twice at the same time": async (setup) => {
        await setup.leaveMark(since);
        const answer = await twiceAtOnce(setup, reopen);
        assert.isNull(await setup.closedAt());
        return answer;
      },
    },
    "controller-running": {
      "with a Controller, also when it is repeated without one": (setup) =>
        marksNothing(setup, reopen, since, "controller"),
    },
    conflict: {
      "the identity was used by another act, also by the one that undoes it": async (setup) => {
        await close(await setup.open("cli"), another);
        const answer = await marksNothing(setup, reopen, since, "cli", another);
        await setup.useElsewhere(command);
        assert.deepEqual(await marksNothing(setup, reopen, since), answer);
        return answer;
      },
    },
    "stale-epoch": {
      "an identity of the Epoch 0, also when it is repeated": (setup) =>
        marksNothing(setup, reopen, since, "cli", old),
    },
  },
});

/** `mode`: whether there is a Controller. `closedAt`: the mark. `waiting`, `unpublished`: what the other modules have.
 *  `elsewhere`: the identities that another act used. */
export function installationControlStandIn(): InstallationControl & {
  mode: "controller" | "cli";
  isStopping: boolean;
  closedAt: string | null;
  waiting: readonly Waiting[];
  unpublished: readonly string[];
  readonly elsewhere: Set<string>;
} {
  const kept = new Map<string, { act: string; answer: { kind: string } }>();
  const elsewhere = new Set<string>();
  function once<A extends { kind: string }>(
    act: string,
    { id }: Command,
    work: () => A,
  ): A | NotApplied {
    const known = kept.get(id);
    if (elsewhere.has(id) || (known && known.act !== act)) return { kind: "conflict" };
    if (known) return known.answer as A;
    const answer = id.startsWith("0-") ? ({ kind: "stale-epoch" } as const) : work();
    kept.set(id, { act, answer });
    return answer;
  }
  return {
    mode: "controller",
    isStopping: false,
    closedAt: null,
    waiting: [],
    unpublished: [],
    elsewhere,
    async stop({ command: request }) {
      return once("stop", request, () => {
        if (this.mode === "cli") return { kind: "not-running" };
        this.isStopping = true;
        return { kind: "stopping" };
      });
    },
    async closeRecords({ command: request }) {
      return once("close-records", request, () => {
        if (this.mode === "controller") return { kind: "controller-running" };
        if (this.waiting.length > 0) return { kind: "pending", waiting: this.waiting };
        this.closedAt ??= "2026-12-24T23:00:00.000Z";
        return { kind: "closed", unpublished: this.unpublished };
      });
    },
    async reopenRecords({ command: request }) {
      return once("reopen-records", request, () => {
        if (this.mode === "controller") return { kind: "controller-running" };
        this.closedAt = null;
        return { kind: "reopened" };
      });
    },
  };
}
