import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { TicketCommands } from "../src/api/ticket-commands.ts";

type Answer = Awaited<ReturnType<TicketCommands["give"]>>;

/** The ticket `acme/a#41` has the Work `w1`, whose agent is at work. It may spend 240 minutes and US$ 30. */
export type TicketCommandsSetup = {
  /** Again over the same records, as after a restart. `cli`: without a Controller. */
  open: (mode?: "controller" | "cli") => Promise<TicketCommands>;
  /** The time goes on until somebody answers. */
  late: (answer: Promise<Answer>) => Promise<Answer>;
  /** The agent stops. */
  rest: () => Promise<void>;
  /** Before `open`: the agent stopped, because its activity spent 90 of its 90 minutes. The ticket has the notice `a1`, which says so. */
  exhaust: () => Promise<void>;
  /** Before `open`: the Work was canceled, and a commit of its agent could not be saved. Later: there is another one. */
  retain: () => Promise<void>;
  /** Somebody merges the pull request of the Work, and nobody told the Factory yet. */
  merge: () => void;
  /** The record of the ticket cannot be read. */
  damage: () => void;
  /** The Installation is stopping. */
  stop: () => void;
  /** The Installation is restored from a copy: the commands of before do not count any more. */
  restore: () => void;
};

const ticket = "acme/a#41";
const request = (text: string, id = "1-c1") => ({ command: { id, author: "ana" }, ticket, text });
const textOf = (answer: Answer) => ("text" in answer ? answer.text : undefined);

/** One that changes nothing: the act is still to be given, and the same identity serves. */
async function giveNothing(
  setup: TicketCommandsSetup,
  wrong: Parameters<TicketCommands["give"]>[0],
) {
  const commands = await setup.open();
  const answer = await commands.give(wrong);
  assert.equal((await commands.give(request("interrupt"))).kind, "accepted");
  return answer;
}

export const ticketCommandsContractTests = contractTests<TicketCommands, TicketCommandsSetup>(
  "ticket-commands",
  "provided",
  {
    give: {
      accepted: {
        "interrupted once: the same identity hears the same, and another one hears that it was":
          async ({ open }) => {
            const first = await (await open()).give(request("interrupt"));
            const commands = await open();
            assert.deepEqual(await commands.give(request("interrupt")), first);
            const second = await commands.give(request("interrupt", "1-c2"));
            assert.deepInclude(second, { kind: "refused", code: "already-interrupted" });
            return first;
          },
        "resumed: the same identity of before does not interrupt it again": async ({ open }) => {
          const commands = await open();
          await commands.give(request("interrupt"));
          const answer = await commands.give(request("resume", "1-c2"));
          assert.equal((await commands.give(request("interrupt"))).kind, "accepted");
          const again = await commands.give(request("resume", "1-c3"));
          assert.deepInclude(again, { kind: "refused", code: "not-interrupted" });
          return answer;
        },
        "a greater limit, and then a smaller one": async ({ open }) => {
          const commands = await open();
          const greater = await commands.give(request("limit cost 50"));
          assert.match(textOf(greater)!, /de US\$ 30,00 para US\$ 50,00\./);
          await commands.give(request("limit cost 50"));
          const smaller = await commands.give(request("limit cost 12,5", "1-c2"));
          assert.match(textOf(smaller)!, /de US\$ 50,00 para US\$ 12,50\./);
          return greater;
        },
        "canceled, with nothing going on": async ({ open, late, rest }) => {
          await rest();
          return await late((await open()).give(request("cancel")));
        },
        "canceled, and merged at the same time: it is a delivery": async (setup) => {
          const { open, late, rest, merge } = setup;
          await rest();
          merge();
          const answer = await late((await open()).give(request("cancel")));
          assert.match(textOf(answer)!, /conta como entregue/);
          return answer;
        },
        "the limit that a notice speaks of: the same identity hears the same, and the notice takes no other":
          async ({ open, late, exhaust }) => {
            await exhaust();
            const commands = await open();
            const answer = await late(commands.give(request("a1 resume minutes 120")));
            assert.match(
              textOf(answer)!,
              /^a1 resolvido: limite de tempo de 90 para 120 minutos\./,
            );
            assert.deepEqual(await commands.give(request("a1 resume minutes 120")), answer);
            const again = await late(commands.give(request("a1 resume minutes 300", "1-c2")));
            assert.deepInclude(again, { kind: "refused", code: "ref-closed" });
            return answer;
          },
        "by the address of the ticket, and in any case": async ({ open }) => {
          const commands = await open();
          const url = "https://github.com/acme/a/issues/41";
          await commands.give({ ...request("interrupt"), ticket: url });
          const answer = await commands.give({ ...request("RESUME", "1-c2"), ticket: "ACME/A#41" });
          // They are the same ticket.
          assert.equal((await commands.give(request("resume", "1-c2"))).kind, "accepted");
          return answer;
        },
        "all that stopped is tried again, and nothing did": async ({ open, late }) => {
          const answer = await late((await open()).give(request("check")));
          assert.equal(textOf(answer), "Nada parado neste Ticket.");
          return answer;
        },
        "what saves the work of an agent, or gives it up, while the Installation is stopping":
          async ({ open, late, retain, stop }) => {
            await retain();
            const commands = await open();
            stop();
            const answer = await late(commands.give(request("check")));
            const shown = await late(commands.give(request("w1 discard", "1-c2")));
            assert.deepInclude(shown, { kind: "refused", code: "discard-to-confirm" });
            return answer;
          },
        "without a Controller, and the same after it starts": async ({ open }) => {
          const answer = await (await open("cli")).give(request("interrupt"));
          assert.deepEqual(await (await open()).give(request("interrupt")), answer);
          return answer;
        },
        "twice at the same time: one effect": async ({ open }) => {
          const commands = await open();
          const [one, other] = await Promise.all([
            commands.give(request("limit minutes 300")),
            commands.give(request("limit minutes 300")),
          ]);
          assert.deepEqual(one, other);
          assert.match(textOf(one)!, /de 240 para 300 minutos\./);
          return one;
        },
      },
      refused: {
        "a value out of its range, with the line to fill in, also when it is repeated": async ({
          open,
        }) => {
          const commands = await open();
          const answer = await commands.give(request("limit minutes 0"));
          assert.deepEqual(await commands.give(request("limit minutes 0")), answer);
          assert.deepInclude(answer, {
            code: "value-out-of-range",
            next: "factory ticket 'acme/a#41' limit minutes <n>",
          });
          return answer;
        },
        "what a Work that is over could not save: only what was shown is given up": async (
          setup,
        ) => {
          const { open, late, retain } = setup;
          await retain();
          const commands = await open();
          const give = async (text: string, id: string) =>
            (await late(commands.give(request(text, id)))) as Extract<Answer, { kind: "refused" }>;
          const first = await give("w1 discard", "1-c1");
          assert.deepInclude(first, { kind: "refused", code: "discard-to-confirm" });
          const textOfNext = ({ next }: typeof first) =>
            next!.replace(`factory ticket '${ticket}' `, "");
          assert.match(textOfNext(first), /^w1 discard [0-9a-f]{6}$/);
          await retain();
          const second = await give(textOfNext(first), "1-c2");
          assert.equal(second.code, "discard-to-confirm");
          assert.notEqual(second.next, first.next);
          // Repeated, it still does not accept anything.
          assert.deepEqual(await give(textOfNext(first), "1-c2"), second);
          const over = await give(textOfNext(second), "1-c3");
          assert.equal<string>(over.kind, "accepted");
          const again = await give(textOfNext(second), "1-c4");
          assert.deepInclude(again, { kind: "refused", code: "ref-closed" });
          return first;
        },
        "a notice that does not exist": async ({ open }) => {
          const answer = await (await open()).give(request("a9 resume"));
          assert.deepInclude(answer, { kind: "refused", code: "unknown-ref", next: null });
          return answer;
        },
        "one value of two is not enough: the other one does not count either": async ({
          open,
          late,
          exhaust,
        }) => {
          await exhaust();
          const commands = await open();
          const answer = await commands.give(request("a1 resume minutes 120 cost 1"));
          assert.deepInclude(answer, {
            code: "no-balance",
            next: "factory ticket 'acme/a#41' a1 resume minutes <n> cost <n>",
          });
          const other = await late(commands.give(request("a1 limit minutes 100", "1-c2")));
          assert.match(textOf(other)!, /de 90 para 100 minutos\./);
          return answer;
        },
      },
      pending: {
        "the agent does not stop in 20 seconds: when it does, the same identity hears the result":
          async ({ open, late, rest }) => {
            const commands = await open();
            const answer = await late(commands.give(request("cancel")));
            await rest();
            const over = await late(commands.give(request("cancel")));
            assert.equal(over.kind, "accepted");
            assert.deepEqual(await commands.give(request("cancel")), over);
            return answer;
          },
        "what the run has to hear, without a Controller: it hears it in the next start": async ({
          open,
          late,
          exhaust,
        }) => {
          await exhaust();
          const answer = await (await open("cli")).give(request("a1 resume minutes 120"));
          const over = await late((await open()).give(request("a1 resume minutes 120")));
          assert.equal(over.kind, "accepted");
          return answer;
        },
        "canceled without a Controller: it goes on in the next start": async (setup) => {
          const { open, late, rest } = setup;
          await rest();
          const answer = await (await open("cli")).give(request("cancel"));
          const over = await late((await open()).give(request("cancel")));
          assert.equal(over.kind, "accepted");
          return answer;
        },
      },
      malformed: {
        "a word more": async (setup) => {
          const answer = await giveNothing(setup, request("cancel por favor"));
          const { forms } = answer as Extract<Answer, { kind: "malformed" }>;
          assert.isTrue(
            forms.some((form) => form.startsWith(`factory ticket '${ticket}' cancel — `)),
          );
          return answer;
        },
        "a word that this Release does not have": (setup) => giveNothing(setup, request("reopen")),
      },
      "unknown-ticket": {
        "nobody saw it": (setup) =>
          giveNothing(setup, { ...request("interrupt"), ticket: "acme/a#42" }),
        "it is no reference": (setup) =>
          giveNothing(setup, { ...request("interrupt"), ticket: "#41" }),
      },
      unreadable: {
        "the record of the ticket is damaged": async ({ open, damage }) => {
          damage();
          return await (await open()).give(request("cancel"));
        },
      },
      "not-now": {
        "the four acts, while the Installation is stopping": async (setup) => {
          const commands = await setup.open();
          const before = await commands.give(request("interrupt", "1-c0"));
          setup.stop();
          // One that was given before the stop has its answer.
          assert.deepEqual(await commands.give(request("interrupt", "1-c0")), before);
          for (const text of ["resume", "cancel", "limit minutes 300"])
            assert.deepEqual(await commands.give(request(text)), { kind: "not-now" });
          const answer = await commands.give(request("interrupt"));
          // Nothing was recorded: the same identity serves for another act.
          assert.equal((await (await setup.open()).give(request("resume"))).kind, "accepted");
          return answer;
        },
      },
      conflict: {
        "the identity was of another text": async ({ open }) => {
          const commands = await open();
          await commands.give(request("limit minutes 300"));
          const answer = await commands.give(request("limit minutes 500"));
          assert.match(
            textOf(await commands.give(request("limit minutes 400", "1-c2")))!,
            /de 300 para 400/,
          );
          return answer;
        },
      },
      "stale-epoch": {
        "a command of before the restoration, also again": async ({ open, restore }) => {
          const commands = await open();
          restore();
          await commands.give(request("interrupt"));
          const answer = await commands.give(request("interrupt"));
          assert.equal((await commands.give(request("interrupt", "2-c1"))).kind, "accepted");
          return answer;
        },
      },
    },
  },
);

/** `tickets`: by the reference, in lower case. `answerTo`: what each text hears, and again for as long as it is `pending`. */
export type TicketCommandsControls = {
  readonly tickets: Map<string, "known" | "unreadable">;
  answerTo: (
    text: string,
  ) => Extract<Answer, { readonly kind: "accepted" | "refused" | "pending" | "malformed" }>;
  isStopping: boolean;
  epoch: number;
};

export function ticketCommandsStandIn(): TicketCommands & TicketCommandsControls {
  const kept = new Map<string, { readonly what: string; readonly answer: Answer }>();
  /** undefined: it is for the Work to answer, now. */
  function answerBefore(
    { isStopping, epoch }: Pick<TicketCommandsControls, "isStopping" | "epoch">,
    id: string,
    what: string,
  ): Answer | undefined {
    const known = kept.get(id);
    if (known === undefined) {
      // What saves the work of an agent, or gives it up, goes on.
      if (isStopping && !/"(check|w\d+ discard[^"]*)"\]$/.test(what)) return { kind: "not-now" };
      return Number.parseInt(id, 10) < epoch ? { kind: "stale-epoch" } : undefined;
    }
    if (known.what !== what) return { kind: "conflict" };
    return known.answer.kind === "pending" ? undefined : known.answer;
  }
  const referenceOf = (written: string) =>
    written.toLowerCase().replace(/^https:\/\/github\.com\/(.+)\/issues\/(\d+)$/, "$1#$2");
  return {
    tickets: new Map(),
    answerTo(text) {
      throw new Error(`nobody said what to answer to ${text}`);
    },
    isStopping: false,
    epoch: 1,
    async give({ command: { id }, ticket: written, text }) {
      const reference = referenceOf(written);
      const state = this.tickets.get(reference);
      if (state !== "known") return { kind: state ?? "unknown-ticket" };
      const what = JSON.stringify([reference, text.toLowerCase()]);
      const before = answerBefore(this, id, what);
      const answer = before ?? this.answerTo(text);
      if (!["not-now", "conflict", "malformed"].includes(answer.kind))
        kept.set(id, { what, answer });
      return answer;
    },
  };
}
