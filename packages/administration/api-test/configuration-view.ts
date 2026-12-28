import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ConfigurationView } from "../src/api/configuration-view.ts";

type Viewed = Awaited<ReturnType<ConfigurationView["view"]>>;
type Revisions = Awaited<ReturnType<ConfigurationView["revisions"]>>["revisions"];

export type ConfigurationViewSetup = {
  view: ConfigurationView;
  /** At 10:00 of 2026-12-24, `ops` applies the first Configuration, in the branch `main`, without `piRetries`. */
  applyFirst: () => Promise<void>;
  /** At 11:00, `ana` applies `piRetries: 7`. */
  applySecond: () => Promise<void>;
  /** The file has only one more comment, has `piRetries: 7`, is not YAML or is not there. */
  edit: (how: "comment" | "piRetries" | "not-yaml" | "missing") => Promise<void>;
};

const first = { number: 1, at: "2026-12-24T10:00:00.000Z", author: "ops" };
const second = { number: 2, at: "2026-12-24T11:00:00.000Z", author: "ana" };
const change = { path: "piRetries", before: null, after: "7" };

async function edited(
  setup: ConfigurationViewSetup,
  how: Parameters<ConfigurationViewSetup["edit"]>[0],
  declared: Viewed["declared"],
): Promise<Viewed> {
  await setup.applyFirst();
  await setup.edit(how);
  const answer = await setup.view.view();
  assert.deepEqual(answer.revision, first);
  assert.deepEqual(answer.declared, declared);
  return answer;
}

export const configurationViewContractTests = contractTests<
  ConfigurationView,
  ConfigurationViewSetup
>("configuration-view", "provided", {
  view: {
    read: {
      "nobody applied yet": async ({ view }) => {
        const answer = await view.view();
        assert.isNull(answer.revision);
        assert.isEmpty(answer.items);
        assert.equal(answer.declared.state, "not-applied");
        return answer;
      },
      "a revision, with what is a default": async ({ view, applyFirst }) => {
        await applyFirst();
        const answer = await view.view();
        assert.deepEqual(answer.revision, first);
        assert.deepInclude(answer.items, {
          path: "definition.branch",
          value: "main",
          isDefault: false,
        });
        assert.deepInclude(answer.items, { path: "piRetries", value: "5", isDefault: true });
        assert.deepEqual(answer.declared, { state: "applied" });
        return answer;
      },
      "only a comment changed": (setup) => edited(setup, "comment", { state: "applied" }),
      "the file says something else": (setup) =>
        edited(setup, "piRetries", { state: "not-applied", changes: [change] }),
      "the file is not YAML": (setup) =>
        edited(setup, "not-yaml", { state: "not-applied", changes: [] }),
      "the file is not there": (setup) =>
        edited(setup, "missing", { state: "unreadable", reason: "o arquivo não existe" }),
    },
  },
  revisions: {
    read: {
      "nobody applied yet": async ({ view }) => {
        const answer = await view.revisions();
        assert.isEmpty(answer.revisions);
        return answer;
      },
      "from the newest, each with what changed": async (setup) => {
        await setup.applyFirst();
        await setup.applySecond();
        const answer = await setup.view.revisions();
        const [newest, oldest] = answer.revisions;
        assert.lengthOf(answer.revisions, 2);
        assert.deepEqual(newest, { ...second, changes: [change] });
        assert(oldest);
        assert.deepInclude(oldest, first);
        assert.deepInclude(oldest.changes, {
          path: "definition.branch",
          before: null,
          after: "main",
        });
        return answer;
      },
    },
  },
});

/** What each read answers from now on. */
export function configurationViewStandIn(): ConfigurationView & {
  viewed: Viewed;
  kept: Revisions;
} {
  return {
    viewed: {
      kind: "read",
      revision: null,
      items: [],
      declared: { state: "not-applied", changes: [] },
    },
    kept: [],
    async view() {
      return this.viewed;
    },
    async revisions() {
      return { kind: "read", revisions: this.kept };
    },
  };
}
