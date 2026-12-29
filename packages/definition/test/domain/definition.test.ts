import { assert, expect, test } from "vitest";
import { definitionOf, offerOf } from "../../src/domain/definition.ts";
import { read } from "./diagnostics.ts";
import { changed, example } from "./example.ts";

const standard = "processes/standard.yaml";
const publish = "publish: pull-request, title: build.result.title, body: build.result.body";

test("a step takes from the process only the limits it does not have, at any depth", () => {
  const files = [
    ["modifiesChange: true", "modifiesChange: true\n      limits: { minutes: 30 }"],
    ["- end: nothing-to-change", `- { ${publish} }\n            - end: nothing-to-change`],
    ["{ steps: [] }", `{ steps: [{ ${publish}, limits: { attempts: 1 } }, { ${publish} }] }`],
  ].reduce((all, [from, to]) => changed(standard, from!, to!, all), example);
  const { content } = read(files);
  assert(content);
  const { implement } = definitionOf("r@c", content).processes["standard"]!.entries;

  expect(implement).toMatchObject([
    { kind: "agent", limits: { attempts: 3, minutes: 30, costMicroUsd: 12_500_000 } },
    {
      cases: [{ steps: [{ limits: { attempts: 3 } }, { kind: "end" }] }],
      otherwise: { steps: [{ limits: { attempts: 1 } }, { limits: { attempts: 3 } }] },
    },
    { kind: "publish", limits: { attempts: 3 } },
    { kind: "end" },
  ]);
});

test("the queue of an agent has its profiles, and not every profile of the version", () => {
  const spare = "{ harness: pi, provider: other, model: other, reasoning: low, credential: other }";
  const { content } = read(
    changed("factory.yaml", "profiles:\n", `profiles:\n  spare: ${spare}\n`),
  );
  assert(content);
  const { profiles, queues } = offerOf(content);

  expect(Object.keys(profiles)).toEqual(["spare", "sonnet"]);
  expect(queues["builder"]).toEqual([profiles["sonnet"]]);
});
