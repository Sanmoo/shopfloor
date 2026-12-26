import type { Slots } from "../resources/api/slots.ts";
import type { Database } from "../shared/sqlite/index.ts";
import { admitTicket, type Ticket } from "./application/admit-ticket.ts";

export function createSteering(database: Database, slots: Slots) {
  database.exec("CREATE TABLE tickets (id TEXT NOT NULL, outcome TEXT NOT NULL) STRICT");
  return {
    async admit(ticket: Ticket) {
      const outcome = await admitTicket(slots, ticket);
      database.prepare("INSERT INTO tickets VALUES (?, ?)").run(ticket.id, outcome);
      return outcome;
    },
  };
}
