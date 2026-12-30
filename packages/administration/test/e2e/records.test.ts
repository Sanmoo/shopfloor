import { randomUUID } from "node:crypto";
import { scenarios } from "@factory/shared/scenarios";
import { expect } from "vitest";
import { administrationFor } from "./administration.ts";

const at = (time: string) => `2026-12-26T${time}.000Z`;
const act = () => ({ command: { id: `1-${randomUUID()}`, author: "ops" } });

scenarios(import.meta.filename, administrationFor, {
  "que o Controlador está parado": async ({ restart }) => {
    await restart("cli");
  },
  "que nenhum módulo tem algo pendente": ({ closures }) => {
    for (const closure of Object.values(closures))
      closure.answer = { kind: "nothing-pending", unpublished: [] };
  },

  "às {time} o time encerra os registros": async ({ clock, module }, time) => {
    clock.set(at(time));
    const answer = await module().installationControl.closeRecords(act());
    expect(answer).toMatchObject({ kind: "closed" });
  },
  "o time reabre os registros": async ({ module }) => {
    expect(await module().installationControl.reopenRecords(act())).toEqual({ kind: "reopened" });
  },

  "os registros estão encerrados desde as {time}": async ({ installation }, time) => {
    expect(await installation.situation()).toEqual({ kind: "own-closed", closedAt: at(time) });
  },
  "os registros estão abertos": async ({ installation }) => {
    expect(await installation.situation()).toEqual({ kind: "own" });
  },
});
