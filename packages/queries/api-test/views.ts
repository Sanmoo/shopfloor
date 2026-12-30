import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { Listed, View } from "../src/api/types.ts";
import type { Views } from "../src/api/views.ts";

export type ViewsSetup = {
  /** Every context answers, and has something to show. */
  whole: () => Views;
  /** One of them throws. */
  broken: () => Views;
};

/** The same of every view: what does not answer is told, and never left out in silence. */
const casesOf = (ask: (views: Views) => Promise<Listed>) => ({
  read: {
    whole: async ({ whole }: ViewsSetup): Promise<Listed> => {
      const answer = await ask(whole());
      assert.isTrue(answer.view.complete);
      assert.isNotEmpty(answer.view.blocks);
      return answer;
    },
    "a context that does not answer": async ({ broken }: ViewsSetup): Promise<Listed> => {
      const answer = await ask(broken());
      assert.isFalse(answer.view.complete);
      const warnings = answer.view.blocks.filter(
        (block) => block.kind === "note" && block.tone === "warn",
      );
      assert.lengthOf(warnings, 1);
      return answer;
    },
  },
});

export const viewsContractTests = contractTests<Views, ViewsSetup>("views", "provided", {
  status: casesOf((views) => views.status()),
  problems: casesOf((views) => views.problems()),
  images: casesOf((views) => views.images()),
  definition: casesOf((views) => views.definition()),
  definitionHistory: casesOf((views) => views.definitionHistory({ limit: 50 })),
  configuration: casesOf((views) => views.configuration()),
  configurationHistory: casesOf((views) => views.configurationHistory()),
  quota: casesOf((views) => views.quota()),
});

/** `shown`: what each view answers from now on. One that the test did not give throws. */
export function viewsStandIn(): Views & { shown: Partial<Record<keyof Views, View>> } {
  const shown: Partial<Record<keyof Views, View>> = {};
  const read = (name: keyof Views) => async (): Promise<Listed> => {
    const view = shown[name];
    if (!view) throw new Error(`the test gave nothing to show in ${name}`);
    return { kind: "read", view };
  };
  return {
    shown,
    status: read("status"),
    problems: read("problems"),
    images: read("images"),
    definition: read("definition"),
    definitionHistory: read("definitionHistory"),
    configuration: read("configuration"),
    configurationHistory: read("configurationHistory"),
    quota: read("quota"),
  };
}
