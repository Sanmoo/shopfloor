import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { Listed, Shown, View } from "../src/api/types.ts";
import type { Views } from "../src/api/views.ts";

export type ViewsSetup = {
  /** Every context answers, and has something to show. */
  whole: () => Views;
  /** One of them throws. */
  broken: () => Views;
  /** What a view is asked for does not exist. */
  unknown: () => Views;
};

/** The same of every view: what does not answer is told, and never left out in silence. */
const casesOf = (ask: (views: Views) => Promise<Shown>) => ({
  read: {
    whole: async ({ whole }: ViewsSetup): Promise<Listed> => {
      const answer = await ask(whole());
      assert(answer.kind === "read");
      assert.isTrue(answer.view.complete);
      assert.isNotEmpty(answer.view.blocks);
      return answer;
    },
    "a context that does not answer": async ({ broken }: ViewsSetup): Promise<Listed> => {
      const answer = await ask(broken());
      assert(answer.kind === "read");
      assert.isFalse(answer.view.complete);
      const warnings = answer.view.blocks.filter(
        (block) => block.kind === "note" && block.tone === "warn",
      );
      assert.lengthOf(warnings, 1);
      return answer;
    },
  },
});

/** And of every view of one object. */
const casesOfObject = (ask: (views: Views) => Promise<Shown>) => ({
  ...casesOf(ask),
  unknown: {
    "what does not exist is told": async ({ unknown }: ViewsSetup) => {
      const answer = await ask(unknown());
      assert(answer.kind === "unknown");
      assert.isNotEmpty(answer.text);
      return answer;
    },
  },
});

export const viewsContractTests = contractTests<Views, ViewsSetup>("views", "provided", {
  status: casesOf((views) => views.status()),
  problems: casesOf((views) => views.problems()),
  tickets: casesOf((views) => views.tickets({ source: null })),
  ticket: casesOfObject((views) => views.ticket({ ticket: "acme/app#41" })),
  works: casesOf((views) => views.works({ ended: false, limit: 50 })),
  work: casesOfObject((views) => views.work({ unit: "7c2e1b90-0000-4000-8000-000000000002" })),
  workHistory: casesOfObject((views) =>
    views.workHistory({ unit: "7c2e1b90-0000-4000-8000-000000000002" }),
  ),
  images: casesOf((views) => views.images()),
  definition: casesOf((views) => views.definition()),
  definitionHistory: casesOf((views) => views.definitionHistory({ limit: 50 })),
  configuration: casesOf((views) => views.configuration()),
  configurationHistory: casesOf((views) => views.configurationHistory()),
  quota: casesOf((views) => views.quota()),
});

/** `shown`: what each view answers from now on. One that the test did not give throws. `unknown`: when it is not null, what the views of
 *  one object say, because it does not exist. */
export type ViewsControls = {
  shown: Partial<Record<keyof Views, View>>;
  unknown: string | null;
};

export function viewsStandIn(): Views & ViewsControls {
  const shown: ViewsControls["shown"] = {};
  const read = (name: keyof Views) => async (): Promise<Listed> => {
    const view = shown[name];
    if (!view) throw new Error(`the test gave nothing to show in ${name}`);
    return { kind: "read", view };
  };
  const readObject = (name: keyof Views) =>
    async function (this: ViewsControls): Promise<Shown> {
      return this.unknown === null ? await read(name)() : { kind: "unknown", text: this.unknown };
    };
  return {
    shown,
    unknown: null,
    status: read("status"),
    problems: read("problems"),
    tickets: read("tickets"),
    ticket: readObject("ticket"),
    works: read("works"),
    work: readObject("work"),
    workHistory: readObject("workHistory"),
    images: read("images"),
    definition: read("definition"),
    definitionHistory: read("definitionHistory"),
    configuration: read("configuration"),
    configurationHistory: read("configurationHistory"),
    quota: read("quota"),
  };
}
