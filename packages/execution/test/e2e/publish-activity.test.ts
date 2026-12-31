import {
  publishActivityContractTests,
  publishActivityStandIn,
  sampleOutcomes,
} from "../../api-test/publish-activity.ts";

publishActivityContractTests("stand-in", async () => {
  const publishing = publishActivityStandIn();
  const sent: string[] = [];
  return {
    open: async () => publishing,
    first: {
      unit: "u1",
      run: "r1",
      position: "2",
      attempt: 1,
      request: 1,
      version: "c2",
      title: "A title",
      body: "A body",
      show: [],
    },
    async become(kind) {
      const { attempt, position, run, unit } = publishing.requests.at(-1)!;
      const { kind: before } = publishing.answers.at(-1)!;
      publishing.change({ unit, run, position, attempt }, sampleOutcomes[kind]);
      if (before === "under-way" && kind !== "held") sent.push("publication");
    },
    sent: async () => [...sent],
  };
});
