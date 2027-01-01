import type { RecordsClosure } from "@factory/administration/api/records-closure";
import type { Item } from "@factory/administration/api/types";
import type { Change } from "../domain/change.ts";
import { type Comment, noComment } from "../domain/comment.ts";
import { heldIn } from "../domain/ending.ts";
import { sandboxesOwing } from "../domain/episode.ts";
import { rolesIn } from "../domain/exported.ts";
import { plain, quoted } from "../domain/fact.ts";
import { noPullRequest, type OwnPullRequest, settledWith } from "../domain/own-pull-request.ts";
import { confirmedTip, pendingIn, type Publication } from "../domain/publication.ts";
import type {
  ChangeRepository,
  CommentRepository,
  OwnPullRequestRepository,
  PublicationRepository,
} from "./ports.ts";

type Missing = Omit<Item, "subject">;

// The records are closed with the Controller stopped, and then nothing goes on by itself.
const wait = "Inicie o Controlador e espere.";
const waitOrCheck = `${wait} Se demorar, mande conferir com \`check\`.`;
const howToRepair = "Siga «Registro estragado», no guia de instalação.";
const notRead: Missing = {
  cause: "Um registro de Engenharia não pode ser lido.",
  action: howToRepair,
};

function missingInChange(change: Change): readonly Missing[] {
  const open = change.episodes.filter(({ isOpen }) => isOpen);
  const sandboxes = new Set([
    ...heldIn(change).map(({ sandbox }) => sandbox),
    ...sandboxesOwing(change),
  ]);
  // What holds it is the episode.
  for (const { sandbox } of open) sandboxes.delete(sandbox);
  return [
    ...(change.endedAt === null
      ? [
          {
            cause: "O Trabalho não terminou.",
            action: "Inicie o Controlador e espere o fim dele, ou cancele-o.",
          },
        ]
      : []),
    ...open.map(({ cause }) => ({
      cause: `Há progresso em risco: ${cause.text}.`,
      action: "Inicie o Controlador e, pelo Aviso, tente guardar de novo ou aceite a perda.",
    })),
    ...[...sandboxes].map((sandbox) => ({
      cause: `A Sandbox ${quoted(sandbox)} ainda não foi liberada.`,
      action: wait,
    })),
  ];
}

/**
 * A comment that the Factory no longer writes by itself does not count: it may stay so for good, and it is not work. Nor does what the Factory no
 * longer looks for, after the end of the unit: nobody may ever read that repository again, and the commits that may not be there are unpublished.
 */
function missingOnGitHub(
  publications: readonly Publication[],
  comment: Comment,
  hasEnded: boolean,
) {
  const isWriting = comment.sending !== null && comment.blocked === null;
  const sendings = publications
    .flatMap((each) => pendingIn(each) ?? [])
    .filter(({ nextAt }) => !hasEnded || nextAt !== null).length;
  const missing = { cause: "Um envio ao GitHub ainda não tem resposta.", action: waitOrCheck };
  return Array<Missing>(sendings + Number(isWriting)).fill(missing);
}

/** Nobody may ever find out where one was merged. After the end of the unit, only an outcome that Steering does not know yet counts. */
function missingInMerge({ linked }: OwnPullRequest, hasEnded: boolean): readonly Missing[] {
  const merge = linked?.merge;
  if (!merge || merge.isTold || (merge.outcome === null && hasEnded)) return [];
  const cause = `A integração do PR #${linked.number} ainda não foi confirmada.`;
  // Nobody has to find out what is only to be told.
  return [{ cause, action: merge.outcome === null ? waitOrCheck : wait }];
}

/** Whether the Installation has the only copy of some commit of the unit. */
function isUnpublished(change: Change, publications: readonly Publication[]): boolean {
  const published = confirmedTip(publications, change);
  return [...rolesIn(change).keys()].some((commit) => commit !== published);
}

/** What Administration asks before the records are closed. Reads only them. */
export function createRecordsClosure({
  changes,
  publications,
  pullRequests,
  comments,
}: {
  readonly changes: Pick<ChangeRepository, "all">;
  readonly publications: Pick<PublicationRepository, "readOfUnit">;
  readonly pullRequests: Pick<OwnPullRequestRepository, "read">;
  readonly comments: Pick<CommentRepository, "read">;
}): RecordsClosure {
  /** What can be read counts, whatever is damaged beside it. */
  function read({ unit, branch, change }: ReturnType<ChangeRepository["all"]>[number]) {
    const damaged: string[] = [];
    function readable<Kept>(kept: Kept | "damaged", empty: Kept): Kept {
      if (kept !== "damaged") return kept as Kept;
      damaged.push(unit);
      return empty;
    }
    const known = readable<Change | null>(change, null);
    const ofUnit = readable<readonly Publication[]>(publications.readOfUnit(unit), []);
    const comment = readable(comments.read(unit) ?? noComment, noComment);
    const kept = readable(pullRequests.read(unit) ?? noPullRequest, noPullRequest);
    // A fall may have left there what is not here yet.
    const own = known ? settledWith(kept, ofUnit, known) : kept;
    const hasEnded = known?.endedAt !== null;
    const missing = [
      ...(known ? missingInChange(known) : []),
      ...missingOnGitHub(ofUnit, comment, hasEnded),
      ...missingInMerge(own, hasEnded),
    ];
    const subject = `Trabalho ${plain(branch)}`;
    return {
      unit,
      subject,
      isDamaged: damaged.length > 0,
      items: missing.map((each) => ({ subject, ...each })),
      isUnpublished: known !== null && isUnpublished(known, ofUnit),
    };
  }

  return {
    async check() {
      const all = changes.all().map(read);
      const broken = all.filter(({ isDamaged }) => isDamaged);
      const items = all.flatMap((each) => each.items);
      if (items.length > 0) {
        const more = broken.map(({ subject }) => ({ subject, ...notRead }));
        return { kind: "pending", items: [...items, ...more] };
      }
      if (broken.length > 0) {
        const which = broken.map(({ subject }) => `${subject}: um registro não pode ser lido.`);
        return { kind: "inconclusive", reason: [...which, howToRepair].join(" ") };
      }
      return {
        kind: "nothing-pending",
        unpublished: all.filter((each) => each.isUnpublished).map(({ unit }) => unit),
      };
    },
  };
}
