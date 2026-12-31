import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext } from "vitest";
import type { Level } from "../../src/api/types.ts";
import { flush } from "../application/ceasing.ts";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

async function begin(t: TestContext) {
  const place = await executionFor(t);
  const { change, sandboxes, sandboxSituation, module } = place;
  place.giveSlots();
  place.definitionContent.keep(sampleDefinition());
  place.definitionContent.apply(sampleDefinition().version);
  const preparing = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const prepare = change.prepare.bind(change);
  /** What was asked of who prepares the sandbox. */
  const asked: string[] = [];
  change.prepare = async (request) => {
    asked.push("prepare");
    preparing.resolve();
    await answer.promise;
    return await prepare(request);
  };
  const create = sandboxes.request.bind(sandboxes);
  sandboxes.request = async (request) => {
    asked.push("create");
    return await create(request);
  };
  return {
    ...place,
    preparing,
    answer,
    asked,
    e1: () => place.runs.find("r1")!,
    setLevel: async (version: number, level: Level) => {
      const order = { run: "r1", version, level };
      expect(await module().runControl.setLevel(order)).toEqual({ kind: "set" });
    },
    tell: async (kind: "alive" | "verifying" | "ceased") => {
      sandboxSituation.situations.set(place.runs.find("r1")!.sandbox!.resource!, { kind });
      await module().resourceChanges.changed({ owner: { type: "work", unit: "u1" } });
    },
  };
}

scenarios(import.meta.filename, begin, {
  "que a Engenharia está pondo o código na Sandbox da Execução do processo E1": async ({
    module,
    asked,
    preparing,
  }) => {
    module().start();
    await module().workRuns.implement({ ...requestOf("r1", "u1"), allocation: "a1" });
    await preparing.promise;
    expect(asked).toEqual(["create", "prepare"]);
  },
  "o time suspende E1": ({ setLevel }) => setLevel(1, "suspended"),
  "o time interrompe E1": ({ setLevel }) => setLevel(1, "interrupted"),
  "o time retoma E1": ({ setLevel }) => setLevel(2, "free"),
  "a Instalação começa a parar": async ({ stop, module }) => {
    await stop();
    await module().installationChanges.changed();
  },
  "a Instalação parte de novo": async ({ restart }) => {
    const module = await restart();
    module.start();
    // The loop looks once, and what the last stop recorded still holds.
    await flush();
    await module.installationChanges.changed();
  },
  "Recursos avisa que a Sandbox não responde": ({ tell }) => tell("verifying"),
  "Recursos avisa que a Sandbox voltou": ({ tell }) => tell("alive"),
  "Recursos avisa que a Sandbox sumiu": ({ tell }) => tell("ceased"),
  "a Engenharia termina": async ({ answer, clock }) => {
    answer.resolve();
    await flush();
    // Who ordered woke it while it worked: it looks again, and only then sleeps.
    await clock.advance(1000);
    await flush();
  },
  "nada mais vai para a Sandbox": async ({ e1, recorded }) => {
    // It waits, instead of going on.
    await recorded(() => expect(e1().occurrences[0]!.delay).not.toBeNull());
    expect(e1().occurrences[0]).toMatchObject({ attempt: 1, inputs: null });
  },
  "nada mais vai para a Sandbox, e E1 devolve a Vaga": async ({
    e1,
    recorded,
    asked,
    sandboxes,
  }) => {
    await recorded(() => expect(e1().allocation).toBeNull());
    expect(e1()).toMatchObject({
      sandbox: null,
      occurrences: [{ attempt: 1, inputs: null }],
      environmentEvents: [{ kind: "environment-released", allocation: "a1" }],
    });
    expect(sandboxes.released.size).toBe(1);
    expect(asked).toEqual(["create", "prepare"]);
  },
  "a preparação termina noutra Sandbox, na mesma Tentativa": async ({ e1, asked, recorded }) => {
    await recorded(() => expect(e1().occurrences[0]!.inputs).not.toBeNull());
    expect(e1()).toMatchObject({
      allocation: "slot-1",
      occurrences: [{ attempt: 1, isAttemptOpen: true, declarations: 2, delay: null }],
      stops: [],
    });
    expect(asked).toEqual(["create", "prepare", "create", "prepare"]);
  },
  // Without the clock: who takes the order back wakes the loop.
  "a preparação termina na mesma hora, na mesma Sandbox e na mesma Tentativa": async ({
    e1,
    asked,
    recorded,
  }) => {
    await recorded(() => expect(e1().occurrences[0]!.inputs).not.toBeNull());
    expect(e1()).toMatchObject({
      occurrences: [{ attempt: 1, isAttemptOpen: true, declarations: 1, delay: null }],
      stops: [],
    });
    expect(asked).toEqual(["create", "prepare"]);
  },
  "a Tentativa falhou, e só ela": async ({ e1, recorded, asked }) => {
    // The next one goes on in another sandbox.
    await recorded(() => expect(e1().occurrences[0]).toMatchObject({ attempt: 2 }));
    await recorded(() => expect(e1().occurrences[0]!.inputs).not.toBeNull());
    expect(e1()).toMatchObject({ occurrences: [{ attempt: 2, isAttemptOpen: true }], stops: [] });
    expect(asked).toEqual(["create", "prepare", "create", "prepare"]);
  },
});
