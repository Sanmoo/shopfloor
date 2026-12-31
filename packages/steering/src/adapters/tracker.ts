import type { Answered, GitHub } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import type { Batch, Purpose, Tracker } from "../application/ports.ts";
import { type Refusal, worst } from "../domain/trouble.ts";
import { answerShape, isGone, readContent, readItems, readSource } from "./answers.ts";
import { issueAccess } from "./issue.ts";
import { numberedAccess } from "./numbered.ts";
import { batchQuery, issueQuery, type SourcePage } from "./queries.ts";
import { refusalOf } from "./refusal.ts";

const ticketsInOne = 100;
/** Of the quota. With less than this, the discovery stops. */
const reserve = 0.2;

type Asked = { readonly sources: readonly SourcePage[]; readonly nodes: readonly string[] };
type How = { readonly slug: string; readonly purpose: Purpose; readonly signal: AbortSignal };
type Read = {
  readonly kind: "read";
  readonly sources: readonly ReturnType<typeof readSource>[];
  readonly items: Batch["items"];
  /** What came in the place of each ticket. */
  readonly rows: readonly unknown[];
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

  async function ask(
    { sources, nodes }: Asked,
    { slug, purpose, signal }: How,
    query = batchQuery(sources, nodes),
  ): Promise<Read | Refusal> {
    const reply = await github.graphql({ purpose, ...query, signal });
    if (reply.kind !== "answered") return refusalOf(reply, log);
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
      rows,
      isQuotaLow: isLow(reply),
    };
  }

  /** All that was asked for. `answers`: also the refusals. */
  async function askAll({ sources, nodes }: Asked, how: How) {
    const answers: (Read | Refusal)[] = [];
    const came: Batch["sources"][number][] = sources.map(() => null);
    const [head = [], ...others] = inParts(nodes);

    /** Each page of issues of the sources. The first tickets go with the first page. */
    async function askPages() {
      let pending = sources.map((page, index) => ({ page, index }));
      let tickets = head;
      do {
        const asked = pending;
        const answer = await ask({ sources: asked.map(({ page }) => page), nodes: tickets }, how);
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
      answers.push(await ask({ sources: [], nodes: some }, how)),
    );
    await Promise.all([askPages(), ...askOthers]);
    return { came, answers };
  }

  return {
    async readBatch({ purpose, sources, nodes, signal }) {
      // The token in memory may be older than the access that the team has just given.
      const again = sources.filter(({ repository }) => refused.delete(repository));
      if (again.length > 0) await github.permissions();
      // Without tickets, nobody needs to know which pull requests are of the Factory.
      const self = nodes.length > 0 ? await github.self() : { kind: "known" as const, slug: "" };
      if (self.kind !== "known")
        return {
          refusal: refusalOf(self, log),
          sources: sources.map(() => null),
          items: [],
          isQuotaLow: null,
        };
      const first = sources.map((source) => ({ ...source, after: null }));
      const { came, answers } = await askAll(
        { sources: first, nodes },
        { slug: self.slug, purpose, signal },
      );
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
      if (reply.kind !== "answered") return refusalOf(reply, log);
      const { status, body, sentAt } = reply;
      if (isGone(status, body)) return { kind: "gone", sentAt };
      log({ code: "ticket-not-found", ticket: `${name}#${number}`, status });
      return { kind: "failed", notBefore: null };
    },

    async readIssue({ node, signal }) {
      const self = await github.self();
      if (self.kind !== "known") return refusalOf(self, log);
      const answer = await ask(
        { sources: [], nodes: [node] },
        { slug: self.slug, purpose: "on-demand", signal },
        issueQuery(node),
      );
      if (answer.kind !== "read") return answer;
      const [item] = answer.items;
      const content = item?.kind === "found" && readContent(answer.rows[0], node, log);
      return content ? { kind: "read", item, ...content } : { kind: "failed", notBefore: null };
    },

    ...issueAccess({ github, log }),
    ...numberedAccess({ github, log }),

    cycleEnded: (cycle) => github.cycleEnded(cycle),
  };
}
