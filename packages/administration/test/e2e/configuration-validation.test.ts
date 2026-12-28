import { configurationHoldStandIn } from "../../api-test/configuration-hold.ts";
import {
  configurationValidationContractTests,
  configurationValidationStandIn,
} from "../../api-test/configuration-validation.ts";

const configuration = {
  references: ["github-app.pem", "lizard-key"],
  sandboxProviders: [
    {
      name: "main",
      type: "lizard",
      capacity: 1,
      key: "lizard-key",
      project: "prj_123",
      region: "us-east-1",
      size: "small",
    },
  ],
} as const;

configurationValidationContractTests("stand-in", async () => {
  const validation = configurationValidationStandIn();
  const hold = configurationHoldStandIn();
  const request = { candidate: configuration, current: configuration };
  return {
    validation,
    whileUnchanged: (work) => hold.whileUnchanged(work),
    fits: async () => request,
    async breaks() {
      const problem = {
        code: "reserved-credential",
        path: "sandboxProviders[0].key",
        line: null,
        message: "A Definição D1 cita `lizard-key`.",
        fix: "Use outra credencial.",
        affected: ["D1", "W1"],
      };
      validation.answer = { kind: "incompatible", problems: [problem] };
      return request;
    },
    async cannotRead() {
      validation.answer = { kind: "inconclusive", reason: "a cópia de D1 não pode ser lida" };
      return request;
    },
  };
});
