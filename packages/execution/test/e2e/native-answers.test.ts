import { nativeAnswersContractTests, nativeAnswersStandIn } from "../../api-test/native-answers.ts";
import { occurrence, publication, resultWith } from "../invocation.ts";
import { startedExecutionFor } from "./execution.ts";

const activity = { unit: "u1", run: "r1", position: "2", attempt: 1 };

nativeAnswersContractTests("stand-in", async () => {
  const answers = nativeAnswersStandIn();
  return {
    open: async () => answers,
    activity,
    // It never asks.
    interrupt: async () => undefined,
    stop: async () => undefined,
    finish: async () => void answers.final.add("r1"),
    recorded: async () => answers.noted.at(-1)?.answer ?? null,
  };
});

nativeAnswersContractTests("real", async (t) => {
  const { runs, module, restart, stop } = await startedExecutionFor(t);
  const asked = publication({ request: 1, phase: "asked" });
  runs.update("r1", (run) => ({
    ...run,
    occurrences: [
      occurrence({ result: resultWith(true) }),
      occurrence({ position: "2", step: "publish", attempt: 1, publication: asked }),
    ],
    decisions: [{ position: "1", case: "otherwise" }],
  }));
  return {
    open: async () => (await restart()).nativeAnswers,
    activity,
    async interrupt() {
      await module().runControl.setLevel({ run: "r1", version: 1, level: "interrupted" });
    },
    async stop() {
      await stop();
      await module().installationChanges.changed();
    },
    finish: async () => runs.update("r1", (run) => ({ ...run, outcome: "ended" })),
    recorded: async () => runs.find("r1")!.occurrences[1]!.publication!.answer,
  };
});
