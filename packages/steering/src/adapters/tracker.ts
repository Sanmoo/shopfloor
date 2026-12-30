import type { Answered, GitHub, Reply } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import type { Batch, Tracker } from "../application/ports.ts";
import { type Refusal, worst } from "../domain/trouble.ts";
import { answerShape, isGone, readItems, readSource } from "./answers.ts";
import { batchQuery, type SourcePage } from "./queries.ts";

const ticketsInOne = 100;
/** Of the quota. With less than this, the discovery stops. */
const reserve = 0.2;

type Asked = { readonly sources: readonly SourcePage[]; readonly nodes: readonly string[] };
type Read = {
  readonly kind: "read";
  readonly sources: readonly ReturnType<typeof readSource>[];
  readonly items: Batch["items"];
  readonly isQuotaLow: boolean | null;
};

const isLow = ({ quota }: Answered) => quota && quota.remaining < quota.limit * reserve;

const inParts = (nodes: readonly string[]) =>
  Array.from({ length: Math.ceil(nodes.length / ticketsInOne) }, (_, index) =>
    nodes.slice(index * ticketsInOne, (index + 1) * ticketsInOne),
  );

export function createTracker({ github, log }: { github: GitHub; log: Log }): Tracker {
  /** The repositories that did not come in their last reading, as the team writes them. */
  const refused = new Set<string>();

  function refusalOf(reply: Exclude<Reply, { kind: "answered" }>): Refusal {
    if (reply.kind === "not-done" && reply.reason === "limited")
      return { kind: "limited", until: reply.retryAt };
    log({ code: "github-not-read", reason: reply.reason });
    return { kind: "failed", notBefore: reply.kind === "inconclusive" ? reply.retryAt : null };
  }

  async function ask(
    { sources, nodes }: Asked,
    slug: string,
    signal: AbortSignal,
  ): Promise<Read | Refusal> {
    const query = batchQuery(sources, nodes);
    const reply = await github.graphql({ purpose: "periodic", ...query, signal });
    if (reply.kind !== "answered") return refusalOf(reply);
    const { status, body, sentAt } = reply;
    const { data: answer, error } = answerShape.safeParse(body);
    const rows = answer?.data["tickets"] ?? [];
    if (error || !Array.isArray(rows) || rows.length !== nodes.length) {
      if (status === 403) for (const { repository } of sources) refused.add(repository);
      log({ code: "github-not-read", status, problems: Object(body).errors, error });
      return { kind: "failed", notBefore: null };
    }
    return {
      kind: "read",
      sources: sources.map(({ repository, node }, index) => {
        const read = readSource(answer, { alias: `s${index}`, repository, node }, log);
        if (read.came === null) refused.add(repository);
        return read;
      }),
      items: readItems(answer, rows, { nodes, sentAt, slug }, log),
      isQuotaLow: isLow(reply),
    };
  }

  /** All that was asked for. `answers`: also the refusals. */
  async function askAll({ sources, nodes }: Asked, slug: string, signal: AbortSignal) {
    const answers: (Read | Refusal)[] = [];
    const came: Batch["sources"][number][] = sources.map(() => null);
    const [head = [], ...others] = inParts(nodes);

    /** Each page of issues of the sources. The first tickets go with the first page. */
    async function askPages() {
      let pending = sources.map((page, index) => ({ page, index }));
      let tickets = head;
      do {
        const asked = pending;
        const answer = await ask(
          { sources: asked.map(({ page }) => page), nodes: tickets },
          slug,
          signal,
        );
        answers.push(answer);
        if (answer.kind !== "read") return;
        pending = answer.sources.flatMap(({ came: read, next }, position) => {
          if (read === null) return [];
          const { index, page } = asked[position]!;
          const issues = [...(came[index]?.issues ?? []), ...read.issues];
          came[index] = { ...read, issues };
          const { node } = read.repository;
          return next === null ? [] : [{ index, page: { ...page, node, after: next } }];
        });
        tickets = [];
      } while (pending.length > 0);
    }

    const askOthers = others.map(async (some) =>
      answers.push(await ask({ sources: [], nodes: some }, slug, signal)),
    );
    await Promise.all([askPages(), ...askOthers]);
    return { came, answers };
  }

  return {
    async readBatch({ sources, nodes, signal }) {
      // The token in memory may be older than the access that the team has just given.
      const again = sources.filter(({ repository }) => refused.delete(repository));
      if (again.length > 0) await github.permissions();
      // Without tickets, nobody needs to know which pull requests are of the Factory.
      const self = nodes.length > 0 ? await github.self() : { kind: "known" as const, slug: "" };
      if (self.kind !== "known")
        return {
          refusal: refusalOf(self),
          sources: sources.map(() => null),
          items: [],
          isQuotaLow: null,
        };
      const first = sources.map((source) => ({ ...source, after: null }));
      const { came, answers } = await askAll({ sources: first, nodes }, self.slug, signal);
      const read = answers.filter((answer) => answer.kind === "read");
      const refusals = answers.filter((answer) => answer.kind !== "read");
      const quotas = read.map(({ isQuotaLow }) => isQuotaLow);
      return {
        refusal: refusals.length > 0 ? worst(refusals) : null,
        sources: came,
        items: read.flatMap(({ items }) => items),
        isQuotaLow: quotas.includes(true) || (quotas.includes(false) ? false : null),
      };
    },

    async readMissing({ name, number, signal }) {
      const path = `/repos/${name}/issues/${number}`;
      const reply = await github.rest({ purpose: "on-demand", method: "GET", path, signal });
      if (reply.kind !== "answered") return refusalOf(reply);
      const { status, body, sentAt } = reply;
      if (isGone(status, body)) return { kind: "gone", sentAt };
      log({ code: "ticket-not-found", ticket: `${name}#${number}`, status });
      return { kind: "failed", notBefore: null };
    },

    cycleEnded: (cycle) => github.cycleEnded(cycle),
  };
}
