import { sampleTicket } from "@factory/steering/api-test/ticket-situation";
import {
  sampleUnits,
  unitReferenceContractTests,
  unitReferenceStandIn,
} from "../api-test/unit-reference.ts";
import { failing, installation } from "./queries.ts";

unitReferenceContractTests("stand-in", async () => {
  const reference = unitReferenceStandIn();
  reference.tickets = { ...sampleUnits, "acme/app#44": "unreadable" };
  return {
    whole: () => reference,
    silent: () => Object.assign(reference, { isSilent: true }),
  };
});

unitReferenceContractTests("real", async () => {
  const { ticketSituation, queries } = installation();
  ticketSituation.tickets = [
    ...Object.entries(sampleUnits).map(([reference, units]) => {
      const url = `https://github.com/${reference.replace("#", "/issues/")}`;
      const ticket = { id: reference, reference, title: "", url };
      const isOpen = (index: number) => reference === "acme/app#41" && index === units.length - 1;
      const cycles = units.map((unit, index) => ({
        cycle: index + 1,
        unit,
        outcome: isOpen(index) ? null : ("canceled" as const),
        endedAt: isOpen(index) ? null : "2026-12-26T10:00:00.000Z",
      }));
      const openUnit = cycles.find(({ outcome }) => outcome === null)?.unit ?? null;
      return sampleTicket({ ticket, cycles, openUnit });
    }),
    { id: "github:1:44", reference: "acme/app#44", source: "app", unreadable: true },
  ];
  return {
    whole: () => queries().unitReference,
    silent: () => queries(failing["ticket-situation.read"]).unitReference,
  };
});
