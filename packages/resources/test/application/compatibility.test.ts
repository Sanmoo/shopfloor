import type { SandboxProvider } from "@factory/administration/api/sandbox-providers";
import { describe, expect, test } from "vitest";
import { incompatibilities } from "../../src/application/compatibility.ts";
import { lizard } from "../neighbors.ts";

const main = lizard("main", 1);
const other = lizard("other", 1);
const alive = ["Recurso S1", "Vaga s1"];
const inMain = (provider: string) => (provider === "main" ? alive : []);
const problem = (change: string, path: string | null) => ({
  code: "sandbox-provider-in-use",
  path,
  line: null,
  message: `O Provedor \`main\` ainda tem Sandbox ou Vaga em uso, e não pode ${change}.`,
  fix: "Declare a capacidade 0 nele e mantenha a soma em outro, ou espere, e repita depois do fim da Sandbox.",
  affected: alive,
});

describe("what may change in a provider", () => {
  test.each<{
    change: string;
    candidate: SandboxProvider[];
    whileAlive: ReturnType<typeof problem>[];
  }>([
    { change: "nothing", candidate: [main], whileAlive: [] },
    { change: "the capacity", candidate: [{ ...main, capacity: 0 }, other], whileAlive: [] },
    { change: "the size", candidate: [{ ...main, size: "big" }], whileAlive: [] },
    { change: "the key", candidate: [{ ...main, key: "another-key" }], whileAlive: [] },
    { change: "the order", candidate: [other, main], whileAlive: [] },
    { change: "it goes away", candidate: [other], whileAlive: [problem("sair", null)] },
    {
      change: "its name",
      candidate: [{ ...main, name: "renamed" }],
      whileAlive: [problem("sair", null)],
    },
    {
      change: "its type",
      candidate: [{ ...main, type: "daytona" as "lizard" }],
      whileAlive: [problem("mudar de `type`", "sandboxProviders[0].type")],
    },
    {
      change: "the project and the region, in another place of the file",
      candidate: [other, { ...main, project: "prj_999", region: "eu-west-1" }],
      whileAlive: [
        problem("mudar de `project`", "sandboxProviders[1].project"),
        problem("mudar de `region`", "sandboxProviders[1].region"),
      ],
    },
  ])("$change", ({ candidate, whileAlive }) => {
    expect(incompatibilities(candidate, [main, other], inMain)).toEqual(whileAlive);
    expect(incompatibilities(candidate, [main, other], () => [])).toEqual([]);
  });
});
