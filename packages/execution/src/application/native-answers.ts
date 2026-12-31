import type { NativeAnswers } from "../api/native-answers.ts";
import type { Run } from "../domain/run.ts";
import { noteAnswer } from "../domain/publication.ts";
import { operationNames } from "./defects.ts";
import type { RunRepository } from "./ports.ts";
import { objectOfOccurrence } from "./work.ts";

/** An answer is a fact: it is recorded at once, whatever holds the run. The loop does what follows from it, when it may. */
export const createNativeAnswers = ({
  runs,
  wake,
}: {
  readonly runs: RunRepository;
  /** The loop has something new to do. */
  readonly wake: () => void;
}): NativeAnswers => ({
  async published({ run: id, position, attempt, answer }) {
    const note = (run: Run) => noteAnswer(run, { position, attempt }, answer);
    const run = runs.find(id);
    if (!run) throw new Error(`the run ${id} does not exist`);
    if (note(run) !== run) {
      // Whatever broke while nobody had it does not hold what follows from it.
      const operation = operationNames["native-activity"];
      runs.update(id, note, [
        { kind: "renew", object: objectOfOccurrence(id, position), operation },
      ]);
      wake();
    }
    return { kind: "noted" };
  },
});
