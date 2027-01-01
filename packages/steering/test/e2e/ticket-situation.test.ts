import {
  sampleTicket,
  sampleTicketList,
  ticketMoments,
  ticketSituationContractTests,
  ticketSituationStandIn,
} from "../../api-test/ticket-situation.ts";
import { ticketsFor } from "./ticket-moments.ts";

ticketSituationContractTests("stand-in", async () => {
  const situation = ticketSituationStandIn();
  const { sources, tickets } = sampleTicketList();
  const [before, , after] = tickets.map(({ ticket, refusals }) =>
    sampleTicket({ ticket, refusals, openUnit: null }),
  );
  let change = {};
  const keep = (other: Partial<ReturnType<typeof sampleTicket>> = {}) => {
    change = { ...change, ...other };
    situation.tickets = [before!, sampleTicket(change), { ...after!, source: "site" }];
  };
  situation.sources = sources;
  keep();
  return {
    open: async () => situation,
    reach: async (moment) => keep(ticketMoments[moment]),
    async rename() {
      const { ticket, notices } = sampleTicket();
      const url = "https://github.com/acme/shop/issues/41";
      const acts = ["resume", "limit"].map(
        (act) => `factory ticket 'acme/shop#41' a1 ${act} minutes <n>`,
      );
      keep({
        ticket: { ...ticket, reference: "acme/shop#41", url },
        notices: notices.map((notice) => ({ ...notice, acts })),
      });
    },
    async damage() {
      const { id, reference } = sampleTicket().ticket;
      const damaged = { id, reference, source: "app", unreadable: true } as const;
      situation.tickets = situation.tickets.with(1, damaged);
    },
  };
});

ticketSituationContractTests("real", async (t) => {
  const { restart, facts, change, damage, id } = await ticketsFor(t);
  return {
    open: async () => (await restart()).ticketSituation,
    reach: async (moment) => facts[moment](),
    rename: async () =>
      change((ticket) => ({
        ...ticket,
        page: {
          ...ticket.page,
          reference: "acme/shop#41",
          url: "https://github.com/acme/shop/issues/41",
        },
      })),
    damage: async () => damage("tickets", id),
  };
});
