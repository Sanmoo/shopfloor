import {
  recordsClosureContractTests,
  recordsClosureStandIn,
} from "../../api-test/records-closure.ts";

recordsClosureContractTests("stand-in", async () => {
  const closure = recordsClosureStandIn();
  const items = [{ subject: "Trabalho W1", cause: "não terminou", action: "conclua ou cancele" }];
  return {
    open: async () => closure,
    begin: async () => void (closure.answer = { kind: "pending", items }),
    end: async () => void (closure.answer = { kind: "nothing-pending", unpublished: [] }),
    async leaveUnpublished() {
      closure.answer = { kind: "nothing-pending", unpublished: ["W2"] };
      return "W2";
    },
    cannotRead: async () =>
      void (closure.answer = { kind: "inconclusive", reason: "o registro não pode ser lido" }),
  };
});
