import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext } from "vitest";
import { example } from "../domain/example.ts";
import { administrationFor } from "./administration.ts";

async function begin(t: TestContext) {
  // `notices`: how many Execution should have received so far.
  return { ...(await administrationFor(t)), notices: 0, branch: "main" };
}
type World = Awaited<ReturnType<typeof begin>>;

async function apply(world: World, branch: string) {
  world.branch = branch;
  await world.write(example.replace("main", branch));
  expect(await world.apply("ops")).toMatchObject({ kind: "applied" });
}

scenarios(import.meta.filename, begin, {
  "que o Controlador está parado": async ({ restart }) => {
    await restart("cli");
  },

  "o time aplica uma Configuração": (world) => apply(world, "main"),
  "o time aplica uma Configuração diferente": (world) => apply(world, `${world.branch}-2`),
  "o Controlador parte": async ({ restart }) => (await restart()).start(),
  "o Controlador é parado": ({ module }) => module().stop(),

  "Execução é avisada na hora": async (world) => {
    await world.clock.advance(0);
    world.notices += 1;
    expect(world.changes.execution.told).toBe(world.notices);
  },
  "um minuto depois Execução não recebeu nenhum aviso novo": async ({
    clock,
    changes,
    notices,
  }) => {
    await clock.advance(60_000);
    expect(changes.execution.told).toBe(notices);
  },
});
