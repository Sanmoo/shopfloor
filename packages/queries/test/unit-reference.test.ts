import {
  sampleUnits,
  unitReferenceContractTests,
  unitReferenceStandIn,
} from "../api-test/unit-reference.ts";

unitReferenceContractTests("stand-in", async () => {
  const reference = unitReferenceStandIn();
  reference.tickets = { ...sampleUnits, "acme/app#44": "unreadable" };
  return {
    whole: () => reference,
    silent: () => Object.assign(reference, { isSilent: true }),
  };
});
