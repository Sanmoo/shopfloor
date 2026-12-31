import {
  workAuthorizationContractTests,
  workAuthorizationStandIn,
} from "../../api-test/work-authorization.ts";

workAuthorizationContractTests("stand-in", async () => {
  const authorization = workAuthorizationStandIn();
  const current = { unit: "u1", run: "r1" };
  type Answer = Awaited<ReturnType<typeof authorization.forRunEffect>>;
  const answers = (answer: Answer, run = "r1") => authorization.units.set("u1", { run, answer });
  answers({ kind: "yes" });
  return {
    open: async () => authorization,
    current,
    foreignTexts: ["Aceitar cartão"],
    cancel: async () => void answers({ kind: "no", reason: "o Trabalho está sendo encerrado" }),
    replace: async () => {
      answers({ kind: "yes" }, "r2");
      return { unit: "u1", run: "r2" };
    },
    doubt: async () => void answers({ kind: "inconclusive" }),
    settle: async () => void answers({ kind: "yes" }),
    isolate: () => undefined,
  };
});
