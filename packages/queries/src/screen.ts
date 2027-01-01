import type { InstallationView } from "@factory/administration/api/installation-view";
import type { TimeZone } from "@factory/administration/api/time-zone";
import { showInstant } from "@factory/shared/display-time";
import type { Log } from "@factory/shared/log";
import type { Block, Listed } from "./api/types.ts";
import { note } from "./blocks.ts";

/** A name: what would be here is of this context, which did not answer. */
export type Part =
  | Block
  | "Administração"
  | "Definição"
  | "Recursos"
  | "Execução"
  | "Condução"
  | "Engenharia";

/** What every view knows, besides what it reads. */
export type Common = {
  /** null: it did not answer. */
  readonly installation: Awaited<ReturnType<InstallationView["view"]>> | null;
  /** Whether who the Installation is and its time zone answered. */
  readonly isKnown: boolean;
  /** An instant, in the time zone of the team. */
  readonly show: (instant: string) => string;
};

/** Asks another part. null: it did not answer. `name`: '<subject>.<function>' of `ask`. */
export const readingWith =
  (log: Log) =>
  async <Answer>(name: string, ask: () => Promise<Answer>): Promise<Answer | null> => {
    try {
      return await ask();
    } catch (error) {
      log({ code: "reading-failed", function: name, error });
      return null;
    }
  };

type Read = ReturnType<typeof readingWith>;

export const stopped = note("O Controlador está parado. Isto é o que estava gravado.");

const unavailable = (context: Extract<Part, string>): Block => ({
  kind: "note",
  tone: "warn",
  text: `${context}: indisponível agora. A causa está no registro do Controlador ou, com ele parado, na saída de erro.`,
});

/** Makes each view. All of them read who the Installation is and its time zone, at the same time as what is their own. */
export function screensOver({
  read,
  installationView,
  timeZone,
}: {
  readonly read: Read;
  readonly installationView: InstallationView;
  readonly timeZone: TimeZone;
}) {
  /** `ask`: only by `read`. */
  return <Answer>(
    ask: () => Promise<Answer>,
    partsOf: (answer: Answer, common: Common) => readonly Part[],
  ) =>
    async (): Promise<Listed> => {
      const [installation, zone, answer] = await Promise.all([
        read("installation-view.view", () => installationView.view()),
        read("time-zone.current", () => timeZone.current()),
        ask(),
      ]);
      const show = (instant: string) =>
        showInstant(instant, zone?.kind === "configured" ? zone.timeZone : "UTC");
      const isKnown = installation !== null && zone !== null;
      const isStopped = installation?.controller.state === "stopped";
      const own = partsOf(answer, { installation, isKnown, show });
      const first = [
        ...(isStopped ? [stopped] : []),
        ...(isKnown ? [] : ["Administração" as const]),
      ];
      const parts = [
        // A view that says one of them has its own place for it.
        ...first.filter((part) => !own.includes(part)),
        ...own,
      ];

      const blocks = parts.flatMap((part, index) => {
        if (typeof part !== "string") {
          const isLeftOut = part.kind === "table" && part.rows.length === 0 && part.empty === null;
          return isLeftOut ? [] : part;
        }
        // One warning tells everything that lacks of the same context.
        return parts.indexOf(part) === index ? unavailable(part) : [];
      });
      const complete = parts.every(
        (part) => typeof part !== "string" && !(part.kind === "note" && part.tone === "bad"),
      );
      return { kind: "read", view: { complete, blocks } };
    };
}
