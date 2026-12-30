import type { Effect } from "./effect.ts";
import {
  authorizationOf,
  type Fact,
  type ForeignPullRequest,
  hasLabel,
  latest,
  type Observation,
} from "./observation.ts";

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

export type OpenUnit = {
  readonly unit: string;
  /** `label`: the one that admitted it. Another Definition does not change it. */
  readonly binding: { readonly definition: string; readonly label: string };
  /** Why the ticket no longer authorizes it. Once recorded, it stays until the unit ends, also if the label comes back. */
  readonly withdrawal: Fact | null;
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
  readonly open: OpenUnit | null;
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

function judged(ticket: Ticket): Ticket {
  const { open, observation } = ticket;
  if (open === null || open.withdrawal !== null) return ticket;
  const { fact: withdrawal } = authorizationOf(observation, open.binding.label);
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
  open: null,
  followed: 0,
  effects: [],
  publications: [],
  hadToClose: false,
  commentsReadTo: null,
});

/** `ticket` itself when there is nothing to record: the reading is not newer, or it shows what is already there. */
export function observed(
  ticket: Ticket,
  { observation, page: seen }: Sighting,
  { label, now }: { readonly label: string | null; readonly now: string },
): Ticket {
  const { observation: kept, page } = ticket;
  // One from the future was kept before the clock went back. It would refuse every reading until then.
  if (kept.sentAt <= now && latest(kept, observation) === kept) return ticket;
  const next = {
    ...ticket,
    observation,
    page: seen ?? page,
    asksToEnter: asks(observation, label),
  };
  const isSame =
    next.asksToEnter === ticket.asksToEnter &&
    contentOf(observation, next.page) === contentOf(kept, page);
  return isSame ? ticket : judged({ ...next, observations: ticket.observations + 1 });
}

/** Its source left the Definition. */
export const leftOut = (ticket: Ticket): Ticket => ({ ...ticket, asksToEnter: false });

/** The work loop took on the last observation. */
export const followed = (ticket: Ticket): Ticket => ({
  ...judged(ticket),
  followed: ticket.observations,
});
