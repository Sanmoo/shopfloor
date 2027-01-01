import { expect, test } from "vitest";
import type { Opened } from "../src/module.ts";
import { installation } from "./cli.ts";

const lines = [
  { line: "factory status", name: "status" },
  { line: "factory problem", name: "problems" },
  { line: "factory ticket", name: "tickets" },
  { line: "factory ticket acme/app#41", name: "ticket" },
  { line: "factory work", name: "works" },
  { line: "factory work 7c2e1b90-0000-4000-8000-000000000002", name: "work" },
  {
    line: "factory work 7c2e1b90-0000-4000-8000-000000000002 --history",
    name: "workHistory",
  },
  { line: "factory image", name: "images" },
  { line: "factory config", name: "configuration" },
  { line: "factory config --history", name: "configurationHistory" },
  { line: "factory quota", name: "quota" },
  { line: "factory definition", name: "definition" },
  { line: "factory definition --history", name: "definitionHistory" },
] as const;

test.for(lines)("`$line` shows its view", async ({ line, name }) => {
  const { views, state, run } = installation();
  views.shown[name] = {
    complete: true,
    blocks: [{ kind: "note", tone: "plain", text: "Nada parou." }],
  };
  expect(await run(line)).toEqual({ kind: "done", code: 0, out: "Nada parou.\n", err: "" });
  expect(state.stillOpen).toBe(0);
});

test("a view that lacks a part ends with 3", async () => {
  const { views, run } = installation();
  views.shown.status = {
    complete: false,
    blocks: [{ kind: "note", tone: "warn", text: "Administração: indisponível agora." }],
  };
  const out = "Atenção: Administração: indisponível agora.\n";
  expect(await run("factory status")).toEqual({ kind: "done", code: 3, out, err: "" });
});

test("what is read goes as wide as the window of the output, and what is of the CLI, as the other one", async () => {
  const { views, run } = installation();
  views.shown.status = {
    complete: true,
    blocks: [{ kind: "note", tone: "plain", text: "Nada parou." }],
  };
  const narrow = { out: 8, err: null };
  expect(await run("factory status", { widths: narrow })).toMatchObject({ out: "Nada\nparou.\n" });
  const { err } = await run("factory nope", { widths: narrow });
  expect(err).toContain("Não existe `factory nope`.\n");
});

test("without records, only `factory status` has an answer", async () => {
  const { run } = installation();
  const opened: Opened = { kind: "no-records", hasConfiguration: true };
  const text =
    "Esta Instalação ainda não tem registros. Rode `factory config apply` para criá-los.\n";
  for (const { line, name } of lines) {
    const said =
      name === "status" ? { code: 0, out: text, err: "" } : { code: 2, out: "", err: text };
    expect(await run(line, { opened })).toEqual({ kind: "done", ...said });
  }
});

test("the history of the Definition goes with the limit that was typed, or with 50", async () => {
  const { views, run } = installation();
  const limits: number[] = [];
  const contracts = {
    views: {
      ...views,
      async definitionHistory({ limit }: { limit: number }) {
        limits.push(limit);
        return { kind: "read", view: { complete: true, blocks: [] } } as const;
      },
    },
  };
  for (const option of ["", " --limit 1", " --limit=1000"]) {
    const line = `factory definition --history${option}`;
    expect(await run(line, { contracts })).toMatchObject({ code: 0, err: "" });
  }
  expect(limits).toEqual([50, 1, 1000]);
});

test("the tickets of the source that was typed, or of all of them", async () => {
  const { views, run } = installation();
  const sources: (string | null)[] = [];
  const contracts = {
    views: {
      ...views,
      async tickets({ source }: { source: string | null }) {
        sources.push(source);
        return { kind: "read", view: { complete: true, blocks: [] } } as const;
      },
    },
  };
  for (const option of ["", " --source app", " --source=-x"]) {
    expect(await run(`factory ticket${option}`, { contracts })).toMatchObject({ code: 0, err: "" });
  }
  expect(sources).toEqual([null, "app", "-x"]);
});

test("the ticket goes as it was typed, by the reference or by the address", async () => {
  const { views, run } = installation();
  const typed: string[] = [];
  const contracts = {
    views: {
      ...views,
      async ticket({ ticket }: { ticket: string }) {
        typed.push(ticket);
        return { kind: "unknown", text: `Nada de ${ticket}.` } as const;
      },
    },
  };
  for (const ticket of ["ACME/my.app_1#41", "https://github.com/acme/app/issues/41"]) {
    const out = `Nada de ${ticket}.\n`;
    const answer = await run(`factory ticket ${ticket}`, { contracts });
    expect(answer).toEqual({ kind: "done", code: 2, out, err: "" });
  }
  expect(typed).toEqual(["ACME/my.app_1#41", "https://github.com/acme/app/issues/41"]);
});
