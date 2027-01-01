import type { Given } from "../commands/given.ts";
import type { Effect } from "./effect.ts";
import type { Reason } from "../texts/entry.ts";
import type { Place } from "../texts/notice.ts";
import type { Trouble } from "../trouble.ts";
import { allOver, noNotices, type Notices } from "./notice.ts";
import {
  type Authorization,
  authorizationOf,
  type Fact,
  type ForeignPullRequest,
  hasLabel,
  latest,
  type Observation,
  type Reading,
} from "./observation.ts";
import type { Captured } from "./request.ts";

/** What the team sees of it. `reference`: `owner/name#41`, with the name that the repository has now. */
export type Page = {
  readonly reference: string;
  readonly title: string;
  readonly url: string;
  readonly editedAt: string | null;
  /** One of somebody else, open or merged, that says that it closes the ticket. */
  readonly foreignPullRequest: ForeignPullRequest | null;
};

/** One reading that proved something. `page`: null when the item is gone. */
export type Sighting = { readonly observation: Observation; readonly page: Page | null };

/** What the entry fixes. Another Definition, or whatever is written in the ticket later, does not change it. */
export type Binding = {
  /** The version of the Definition, and its commit: 40 digits. */
  readonly definition: string;
  readonly commit: string;
  /** The name in that version, the repository and the branch that the pull request goes to. */
  readonly target: string;
  readonly repository: string;
  readonly base: string;
  readonly environment:
    | { readonly from: "target" }
    | { readonly from: "definition"; readonly name: string };
  readonly process: string;
  /** Of the whole Work. */
  readonly limits: { readonly minutes: number; readonly costMicroUsd: number };
  /** null: nothing is forbidden. */
  readonly allowedDestinations: readonly string[] | null;
  /** The one that admitted it. */
  readonly label: string;
  /** For the name of the branch. */
  readonly ticketSlug: string;
  /** The last line of the description of the pull request. */
  readonly footer: string;
};

/** The content is in a file, by its `digest`: the SHA-256. */
export type Request = Pick<Captured, "length" | "cuts"> & {
  readonly digest: string;
  readonly readAt: string;
};

export type OpenUnit = {
  readonly unit: string;
  /** 1, of `w1`. */
  readonly cycle: number;
  /** Smaller in the ones that were admitted before, in the whole Installation. */
  readonly sequence: number;
  readonly binding: Binding;
  /** `title`: as it was then. Whoever opened the ticket may change the one of now. */
  readonly request: Request & { readonly title: string };
  /** Why the ticket no longer authorizes it. Once recorded, it stays until the unit ends, also if the label comes back. */
  readonly withdrawal: Fact | null;
};

/** The last evaluation of the entry. `observation`, `definition` and `cycle`: only a change in one of them asks for another. */
export type Evaluation = {
  readonly observation: number;
  readonly definition: string | null;
  /** null: the cycles do not matter to what it says. */
  readonly cycle: string | null;
  readonly at: string;
  readonly refusals: readonly (Reason & { readonly since: string })[];
  readonly waits: Fact | null;
  /** The reading did not conclude, and nothing asks for another before `retryAt`. */
  readonly trouble: Trouble | null;
};

export type Ticket = {
  /** The number of its repository. An issue that is transferred becomes another one, with another identity. */
  readonly source: number;
  readonly node: string;
  readonly number: number;
  readonly createdAt: string;
  /** As in the last reading that found it. */
  readonly page: Page;
  readonly observation: Observation;
  /** How many were recorded: the number of the last one. */
  readonly observations: number;
  /** Open, in the source, and with the admission label of the applied Definition. */
  readonly asksToEnter: boolean;
  /** null: none, or the ticket stopped asking to enter after it. */
  readonly evaluation: Evaluation | null;
  readonly open: OpenUnit | null;
  /** How many were opened: the number of the last one. */
  readonly cycles: number;
  /** The first cycle whose pull request was merged, with its address. It never enters again. */
  readonly delivered: { readonly cycle: number; readonly url: string } | null;
  /** The number of the last observation that the work loop took on. */
  readonly followed: number;
  /** The ones that are not over. */
  readonly effects: readonly Effect[];
  /** The identity of every comment that the Factory ever had to write here. */
  readonly publications: readonly string[];
  /** Whether the Factory ever had to close it. */
  readonly hadToClose: boolean;
  /** When the newest comment that the Factory read was written, by the clock of GitHub. null: it read none. */
  readonly commentsReadTo: string | null;
  /** The ones of the team that are not over, in the order in which they came. */
  readonly commands: readonly Given[];
  readonly notices: Notices;
};

/** Neither part ever changes. `issue`: digits, which may not fit in 32 bits. */
export const ticketId = (source: number, issue: string): string => `github:${source}:${issue}`;

export const isObserved = ({ open, asksToEnter }: Ticket): boolean => open !== null || asksToEnter;

export const owesFollow = ({ open, observations, followed: last }: Ticket): boolean =>
  open !== null && last < observations;

/** `label`: null when the source is not in the applied Definition. */
const asks = ({ item }: Observation, label: string | null): boolean =>
  item.kind === "found" &&
  item.isOpen &&
  item.isInSource &&
  label !== null &&
  hasLabel(item.labels, label);

/** What makes two readings different. The order of the labels says nothing. */
const contentOf = ({ item }: Observation, page: Page): string =>
  JSON.stringify([
    item.kind === "found" ? { ...item, labels: item.labels.toSorted() } : item,
    page,
  ]);

/** Nobody else compares the label of the binding with the ones of the ticket. */
export const authorizationFor = ({ binding }: OpenUnit, reading: Reading): Authorization =>
  authorizationOf(reading, binding.label);

function judged(ticket: Ticket): Ticket {
  const { open, observation } = ticket;
  if (open === null || open.withdrawal !== null) return ticket;
  const { fact: withdrawal } = authorizationFor(open, observation);
  return { ...ticket, open: { ...open, withdrawal } };
}

export type Identity = Pick<Ticket, "source" | "node" | "number" | "createdAt">;

/** A ticket that was discovered. */
export const newTicket = (
  identity: Identity,
  { observation, page }: { readonly observation: Observation; readonly page: Page },
  label: string | null,
): Ticket => ({
  ...identity,
  page,
  observation,
  observations: 1,
  asksToEnter: asks(observation, label),
  evaluation: null,
  open: null,
  cycles: 0,
  delivered: null,
  followed: 0,
  effects: [],
  publications: [],
  hadToClose: false,
  commentsReadTo: null,
  commands: [],
  notices: noNotices,
});

/** What the reading shows is what is recorded. */
export const isRecorded = (ticket: Ticket, { observation, page }: Sighting): boolean =>
  contentOf(observation, page ?? ticket.page) === contentOf(ticket.observation, ticket.page);

/** `ticket` itself when there is nothing to record: the reading is not newer, or it shows what is already there. */
export function observed(
  ticket: Ticket,
  sighting: Sighting,
  { label, now }: { readonly label: string | null; readonly now: string },
): Ticket {
  const { observation, page } = sighting;
  const { observation: kept, evaluation } = ticket;
  // One from the future was kept before the clock went back. It would refuse every reading until then.
  if (kept.sentAt <= now && latest(kept, observation) === kept) return ticket;
  const asksToEnter = asks(observation, label);
  const next = {
    ...ticket,
    observation,
    page: page ?? ticket.page,
    asksToEnter,
    evaluation: asksToEnter ? evaluation : null,
  };
  const isSame = next.asksToEnter === ticket.asksToEnter && isRecorded(ticket, sighting);
  return isSame ? ticket : judged({ ...next, observations: ticket.observations + 1 });
}

/** Its source left the Definition. */
export const leftOut = (ticket: Ticket): Ticket => ({
  ...ticket,
  asksToEnter: false,
  evaluation: null,
});

/** The unit ended: from then on, nothing of the ticket is bound. */
export const unitEnded = (ticket: Ticket): Ticket => ({
  ...ticket,
  open: null,
  notices: allOver(ticket.notices),
});

/** What the notices of the open unit say of it. */
export function placeIn({ page, open }: Ticket): Omit<Place, "number"> {
  const { cycle, binding } = open!;
  const { label, base, commit, environment } = binding;
  return { ticket: page.reference, cycle, label, base, commit, environment };
}

/** The work loop took on the last observation. */
export const followed = (ticket: Ticket): Ticket => ({
  ...judged(ticket),
  followed: ticket.observations,
});
