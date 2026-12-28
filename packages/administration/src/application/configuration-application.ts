import type { ConfigurationApplication } from "../api/configuration-application.ts";
import type { ConfigurationValidation } from "../api/configuration-validation.ts";
import type { Epoch } from "../api/epoch.ts";
import type { Problem } from "../api/types.ts";
import { inOrder, type Checked } from "../domain/check.ts";
import { validatedOf } from "../domain/configuration.ts";
import { changesBetween } from "../domain/document.ts";
import type { Configurations, InstallationFolder, TechnicalRecords } from "./ports.ts";

type Answer = Awaited<ReturnType<ConfigurationApplication["apply"]>>;

function problemsIn(answer: Awaited<ReturnType<ConfigurationValidation["validate"]>>) {
  switch (answer.kind) {
    case "compatible":
      return [];
    case "incompatible":
      return answer.problems;
    case "inconclusive":
      return [
        {
          code: "validation-inconclusive",
          path: null,
          line: null,
          message: `Não foi possível confirmar a mudança: ${answer.reason}.`,
          fix: "Resolva a causa e aplique de novo.",
          affected: [],
        },
      ];
  }
}

export function createConfigurationApplication(deps: {
  /** The path of `config.yaml`. */
  readonly file: string;
  readonly folder: InstallationFolder;
  readonly check: (content: Uint8Array) => Checked;
  readonly validators: readonly ConfigurationValidation[];
  readonly configurations: Configurations;
  readonly records: TechnicalRecords;
  readonly epoch: Epoch;
  /** The mutex of the Configuration. */
  readonly whileUnchanged: <T>(work: () => Promise<T>) => Promise<T>;
  readonly now: () => string;
  /** The loop has something new to do. */
  readonly wake: () => void;
}): ConfigurationApplication {
  const { file, folder, validators, configurations, records, epoch, whileUnchanged, now } = deps;

  /** What the file would do now to the Configuration in force. */
  async function judge({ document, problems: own, refused }: Checked) {
    const current = configurations.find();
    if (document === current?.document) return { kind: "nothing-to-apply" } as const;

    // What a problem is about is shown nowhere: it may be a credential.
    const changesWithout = (paths: readonly string[]) =>
      changesBetween(current?.document ?? null, document, paths);
    if (document === null || own.length > 0) {
      return { kind: "refused", problems: own, changes: changesWithout(refused) } as const;
    }

    const request = {
      candidate: validatedOf(document),
      current: current ? validatedOf(current.document) : null,
    };
    const problems: Problem[] = [];
    for (const validator of validators) {
      problems.push(...problemsIn(await validator.validate(request)));
    }
    const changes = changesWithout(problems.flatMap(({ path }) => path ?? []));
    return problems.length > 0
      ? ({ kind: "refused", problems: inOrder(problems), changes } as const)
      : ({ kind: "acceptable", changes } as const);
  }

  return {
    async check() {
      const found = await folder.read(file);
      return found.kind === "unreadable" ? found : await judge(deps.check(found.content));
    },

    async apply({ command: { id, author } }) {
      const receipt = { id, at: now(), author, act: "apply", input: {} };
      const known = records.received<Answer>(receipt);
      if (known) return known;
      if (Number.parseInt(id, 10) < (await epoch.current()).epoch) {
        return records.keep<Answer>(receipt, { kind: "stale-epoch" });
      }

      const found = await folder.read(file);
      // The same command may have been answered while this one was reading.
      if (found.kind === "unreadable") return records.received<Answer>(receipt) ?? found;
      const checked = deps.check(found.content);

      const answer = await whileUnchanged(async () => {
        const judged = await judge(checked);
        if (judged.kind !== "acceptable") return records.keep<Answer>(receipt, judged);

        const { at } = receipt;
        const number = (configurations.find()?.number ?? 0) + 1;
        // What is acceptable has a document.
        const aggregate = { number, at, author, document: checked.document! };
        const applied: Answer = { kind: "applied", revision: number, changes: judged.changes };
        return configurations.create(
          { aggregate, answer: applied, records: [{ kind: "change" }] },
          receipt,
        );
      });
      deps.wake();
      return answer;
    },
  };
}
