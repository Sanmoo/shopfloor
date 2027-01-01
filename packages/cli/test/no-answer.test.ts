import type { InstallationControl } from "@factory/administration/api/installation-control";
import { describe, expect, test } from "vitest";
import { NoAnswer, type Opened } from "../src/module.ts";
import { installation } from "./cli.ts";

const uuid = "[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const id = "1-6a3f0c52-0d3b-4d0e-9f57-3c1f2f0a7b11";
/** The identity that the CLI made is written as the one that a person types. */
const withSameId = (text: string) => text.replaceAll(new RegExp(`1-${uuid}`, "g"), id);

test.for<{ opened: Exclude<Opened, { kind: "open" | "declared" }>; code?: number; err: string }>([
  {
    opened: { kind: "no-records", hasConfiguration: true },
    err: "Esta Instalação ainda não tem registros. Rode `factory config apply` para criá-los.",
  },
  {
    opened: { kind: "no-records", hasConfiguration: false },
    err: "Esta Instalação ainda não tem registros. Rode `factory setup` primeiro.",
  },
  {
    opened: { kind: "own-closed", closedAt: "2026-12-26T18:00:00.000Z" },
    err: "Os registros estão encerrados desde 2026-12-26 18:00 UTC: só dá para consultar e exportar. Para voltar a trabalhar com eles: `factory records reopen`.",
  },
  {
    opened: { kind: "other-closed", release: "0.0.9", archiveAs: "0.0.9-2026" },
    err: "Os registros são da Release 0.0.9 e estão encerrados. O próximo `factory run` os guarda em `archive/0.0.9-2026/` e começa outros. Para consultá-los: `/srv/factory/releases/0.0.9/factory.mjs status`.",
  },
  {
    opened: { kind: "other-open", release: "0.0.9" },
    err: "Os registros são da Release 0.0.9 e não estão encerrados. Encerre-os com ela: `/srv/factory/releases/0.0.9/factory.mjs records close`.",
  },
  {
    opened: { kind: "unreadable", file: "records/state.json", reason: "ele não existe" },
    err: "O Controlador já está parado. `records/state.json` não pode ser lido: ele não existe. A Factory não toca nos registros. Siga «Registro estragado», no guia de instalação.",
  },
  {
    opened: { kind: "database", file: "records/a/records.db", reason: "ele está vazio" },
    err: "O Controlador já está parado. O banco `records/a/records.db` não abre: ele está vazio. Nada foi feito. Siga «Registro estragado», no guia de instalação. As leituras continuam, sem esta parte.",
  },
  {
    opened: { kind: "machine-refused", reasons: ["Falta `git`.", "Falta `flock`."] },
    err: "Falta `git`.\nFalta `flock`.",
  },
  {
    opened: {
      kind: "storage-failed",
      reason: "ENOSPC: no space left on device",
      hasCreated: false,
    },
    code: 1,
    err: "A CLI não conseguiu ler ou gravar na pasta da Instalação: ENOSPC: no space left on device. Nada foi feito.",
  },
  {
    opened: { kind: "storage-failed", reason: "ENOSPC: no space left on device", hasCreated: true },
    code: 1,
    err: "A CLI não conseguiu ler ou gravar na pasta da Instalação: ENOSPC: no space left on device.",
  },
  {
    opened: { kind: "busy", pid: 42 },
    code: 3,
    err: "Outro comando `factory` está usando a Instalação (processo 42). Nada foi feito. Repita.",
  },
])("nothing is done with $opened", async ({ opened, code = 2, err }) => {
  const { asked, run } = installation();
  const done = { kind: "done", code, out: "", err: `${err}\n` };
  expect(await run("factory stop", { opened })).toEqual(done);
  expect(asked).toEqual([{ needs: "act", seconds: 30 }]);
});

const causes = [
  { error: new NoAnswer("timed-out"), cause: "não houve resposta em 30 s" },
  { error: new NoAnswer("dropped"), cause: "a conexão caiu" },
  {
    error: new NoAnswer("failed"),
    cause: "o Controlador falhou; a causa está no registro dele",
  },
  {
    error: new Error("disk\x1b[2J full"),
    cause: String.raw`o comando falhou nesta máquina: disk\x1b[2J full`,
  },
];
const identity = `Identidade do comando: ${id}\n`;
const otherRelease = (line: string) =>
  `O Controlador roda a Release 0.2.0, e esta CLI é da 0.1.0. Nada foi feito. Para falar com ele:\n\n  /srv/factory/releases/0.2.0/factory.mjs ${line}\n`;
const defect = (message: string) => `Defeito da CLI: ${message}.\n`;
const notExposed = defect("the Controller gave no answer: not-exposed");

test("the line to repeat has what was typed before the act", async () => {
  const { run } = installation();
  const verifyAgain = () => Promise.reject(new NoAnswer("dropped"));
  const said = await run("factory resource 5c1e verify", {
    contracts: { resourceActs: { verifyAgain } },
  });
  expect(said).toMatchObject({ kind: "done", code: 4, out: "" });
  expect(withSameId(said.err)).toContain(`\n\n  factory resource --id ${id} 5c1e verify\n`);
});

describe("an act that has an identity", () => {
  /** `sent`: what a person had already seen each time that the act was called. */
  const failing = (operation: keyof InstallationControl, error: Error) => {
    const { installationControl, state, said, run } = installation();
    const sent: string[] = [];
    const fail = () => {
      sent.push(said.err);
      return Promise.reject(error);
    };
    const contracts = { installationControl: { ...installationControl, [operation]: fail } };
    return { state, sent, run: (line: string) => run(line, { contracts }) };
  };
  const stop = {
    line: "factory stop",
    operation: "stop",
    repeat: `factory stop --id ${id}`,
  } as const;

  test.for([
    ...causes.map((one) => ({ ...stop, ...one })),
    {
      line: "factory records close",
      operation: "closeRecords",
      repeat: `factory records --id ${id} close`,
      ...causes[0]!,
    } as const,
  ])(
    "`$line`, and $cause: nobody knows, and the same line tells",
    async ({ line, operation, repeat, error, cause }) => {
      const { state, sent, run } = failing(operation, error);
      const { err, ...rest } = await run(line);
      expect(rest).toEqual({ kind: "done", code: 4, out: "" });
      const unknown = `A CLI não sabe se o comando valeu: ${cause}. Para repetir sem duplicar o efeito:\n\n  ${repeat}\n`;
      expect(withSameId(err)).toBe(identity + unknown);
      expect(new Set(err.match(new RegExp(`1-${uuid}`, "g"))).size).toBe(1);
      expect(sent.map(withSameId)).toEqual([identity]);
      expect(state.stillOpen).toBe(0);

      // With its identity, the line does not make another.
      expect(await run(repeat)).toEqual({ kind: "done", code: 4, out: "", err: unknown });
    },
  );

  test("the Controller is of another Release: nothing was done, and the line goes as it was typed", async () => {
    const { run } = failing("stop", new NoAnswer("other-release", "0.2.0"));
    const { err, ...rest } = await run("factory stop");
    expect(rest).toEqual({ kind: "done", code: 2, out: "" });
    expect(withSameId(err)).toBe(identity + otherRelease("stop"));
    expect((await run(`factory stop --id ${id}`)).err).toBe(otherRelease(`stop --id ${id}`));
  });

  test("the Controller does not know the function: it is a defect", async () => {
    const { run } = failing("stop", new NoAnswer("not-exposed"));
    const done = { kind: "done", code: 1, out: "", err: notExposed };
    expect(await run(`factory stop --id ${id}`)).toEqual(done);
  });
});

describe("an act over a commit", () => {
  const failing = (error: Error) => {
    const { definitionApplication, run } = installation();
    const fail = () => Promise.reject(error);
    const contracts = {
      definitionApplication: { ...definitionApplication, check: fail, apply: fail },
    };
    return (args: string[]) => run(args, { contracts });
  };
  const late = new NoAnswer("timed-out");
  const unknown = "A CLI não sabe se o comando valeu: não houve resposta em 130 s.";

  test("`check` has no identity: the same line serves", async () => {
    const err = `${unknown} Repita a mesma linha: ela não duplica o efeito.\n`;
    const done = { kind: "done", code: 4, out: "", err };
    expect(await failing(late)(["definition", "check"])).toEqual(done);
  });

  test.for([
    { args: ["1c0e"], shown: "1c0e" },
    { args: ["it's; rm"], shown: String.raw`'it'\''s; rm'` },
    { args: ["--", "-1"], shown: "-- -1" },
  ])("`apply` repeats the commit $shown as it was typed", async ({ args, shown }) => {
    const { err, ...rest } = await failing(late)(["definition", "apply", ...args]);
    expect(rest).toEqual({ kind: "done", code: 4, out: "" });
    const repeat = `factory definition --id ${id} apply ${shown}`;
    const lines = `${unknown} Para repetir sem duplicar o efeito:\n\n  ${repeat}\n`;
    expect(withSameId(err)).toBe(identity + lines);
  });
});

describe("a line that changes nothing", () => {
  const failing = (line: string | readonly string[], error: Error) => {
    const { configurationApplication, views, run } = installation();
    const fail = () => Promise.reject(error);
    const ofViews = { status: fail, configurationHistory: fail, definitionHistory: fail };
    return run(line, {
      contracts: {
        views: { ...views, ...ofViews, tickets: fail, ticket: fail },
        configurationApplication: { ...configurationApplication, check: fail },
        runSessions: { copy: fail },
      },
    });
  };

  test.for([
    ...causes.map((one) => ({ line: "factory status", ...one })),
    { line: "factory config check", ...causes[0]! },
  ])("`$line`: $cause", async ({ line, error, cause }) => {
    const err = `A leitura falhou: ${cause}. Repita.\n`;
    expect(await failing(line, error)).toEqual({ kind: "done", code: 3, out: "", err });
  });

  test.for([
    "config --history",
    "definition --history --limit 5",
    "session 5b0c export a.jsonl",
    "session 5b0c export -- -a.jsonl",
    "session -- -5b0c export -a.jsonl",
  ])("the Controller is of another Release: `%s`", async (line) => {
    const done = { kind: "done", code: 2, out: "", err: otherRelease(line) };
    const error = new NoAnswer("other-release", "0.2.0");
    expect(await failing(`factory ${line}`, error)).toEqual(done);
  });

  test.for([
    { args: ["acme/app#41"], shown: "'acme/app#41'" },
    { args: ["--source", "app"], shown: "--source=app" },
    { args: ["--source=-a b"], shown: "--source='-a b'" },
  ])(
    "with what a shell would read in its own way between quotes: $shown",
    async ({ args, shown }) => {
      const done = { kind: "done", code: 2, out: "", err: otherRelease(`ticket ${shown}`) };
      const error = new NoAnswer("other-release", "0.2.0");
      expect(await failing(["ticket", ...args], error)).toEqual(done);
    },
  );

  test("the Controller does not know the function: it is a defect", async () => {
    const done = { kind: "done", code: 1, out: "", err: notExposed };
    expect(await failing("factory status", new NoAnswer("not-exposed"))).toEqual(done);
  });
});

test("`factory setup` fails, and has no identity: the same line serves", async () => {
  const { run } = installation();
  const prepare = () => Promise.reject(new Error("no space"));
  const err =
    "A CLI não sabe se o comando valeu: o comando falhou nesta máquina: no space. Repita a mesma linha: ela não duplica o efeito.\n";
  const done = { kind: "done", code: 4, out: "", err };
  expect(await run("factory setup", { preparation: { prepare } })).toEqual(done);
});

describe("the Epoch cannot be read, and so nothing was sent", () => {
  const failing = async (error: Error) => {
    const { installationControl, state, run } = installation();
    const contracts = { epoch: { current: () => Promise.reject(error) } };
    const answer = await run("factory stop", { contracts });
    expect(installationControl.isStopping).toBe(false);
    expect(state.stillOpen).toBe(0);
    return answer;
  };

  test("the connection fell", async () => {
    const err = "Nada foi enviado: a conexão caiu. Repita.\n";
    const done = { kind: "done", code: 3, out: "", err };
    expect(await failing(new NoAnswer("dropped"))).toEqual(done);
  });
});

describe("a defect outside of the call", () => {
  test("the Installation does not open", async () => {
    const { run } = installation();
    const open = () => Promise.reject(new Error("broken"));
    const done = { kind: "done", code: 1, out: "", err: defect("broken") };
    expect(await run("factory stop", { open })).toEqual(done);
  });

  test("the Installation does not close: what was answered still holds", async () => {
    const { installationControl, run } = installation();
    const { run: _, ...others } = installation();
    const opened: Opened = {
      kind: "open",
      contracts: {
        ...others,
        epoch: { current: () => Promise.reject(new Error("no epoch")) },
        installationControl,
      },
      close: () => Promise.reject(new Error("no close")),
    };
    expect(await run(`factory stop --id ${id}`, { opened })).toEqual({
      kind: "done",
      code: 0,
      out: expect.stringMatching(/^A parada começou\./) as string,
      err: defect("no close"),
    });
    // Neither failure hides the other.
    expect(await run("factory stop", { opened })).toEqual({
      kind: "done",
      code: 3,
      out: "",
      err: `Nada foi enviado: o comando falhou nesta máquina: no epoch. Repita.\n${defect("no close")}`,
    });
  });
});
