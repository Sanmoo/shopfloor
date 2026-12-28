import type { InstallationView } from "@factory/administration/api/installation-view";
import type { TimeZone } from "@factory/administration/api/time-zone";
import { showInstant } from "@factory/shared/display-time";
import type { Log } from "@factory/shared/log";
import type { Block, Listed } from "./api/types.ts";
import { note } from "./blocks.ts";

/** null: what would be here did not answer. */
export type Part = Block | null;

/** What every view knows, besides what it reads. */
export type Common = {
  /** null: it did not answer. */
  readonly installation: Awaited<ReturnType<InstallationView["view"]>> | null;
  /** An instant, in the time zone of the team. */
  readonly show: (instant: string) => string;
};

/** Makes each view. All of them read who the Installation is and its time zone, at the same time as what is their own. */
export function screensOver(deps: {
  readonly log: Log;
  readonly installationView: InstallationView;
  readonly timeZone: TimeZone;
}) {
  const { log, installationView, timeZone } = deps;

  async function read<Answer>(name: string, ask: () => Promise<Answer>): Promise<Answer | null> {
    try {
      return await ask();
    } catch (error) {
      log({ code: "reading-failed", function: name, error });
      return null;
    }
  }

  /** `name`: '<subject>.<function>' of `ask`. `partsOf` receives null if it did not answer. */
  return <Answer>(
    name: string,
    ask: () => Promise<Answer>,
    partsOf: (answer: Answer | null, common: Common) => readonly Part[],
  ) =>
    async (): Promise<Listed> => {
      const [installation, zone, answer] = await Promise.all([
        read("installation-view.view", () => installationView.view()),
        read("time-zone.current", () => timeZone.current()),
        read(name, ask),
      ]);
      const show = (instant: string) =>
        showInstant(instant, zone?.kind === "configured" ? zone.timeZone : "UTC");
      const isStopped = installation?.controller.state === "stopped";
      const parts = [
        ...(isStopped ? [note("O Controlador está parado. Isto é o que estava gravado.")] : []),
        ...(installation && zone ? [] : [null]),
        ...partsOf(answer, { installation, show }),
      ];

      // All of them are of the same context, and one warning tells it.
      const first = parts.indexOf(null);
      const warning: Block = {
        kind: "note",
        tone: "warn",
        text: "Administração: indisponível agora. A causa está no registro do Controlador ou, com ele parado, na saída de erro.",
      };
      const blocks = parts.flatMap((part, index) => part ?? (index === first ? [warning] : []));
      return { kind: "read", view: { complete: first < 0, blocks } };
    };
}
