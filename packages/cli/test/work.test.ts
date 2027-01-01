import { sampleReference } from "@factory/engineering/api-test/change-export";
import { sampleUnits } from "@factory/queries/api-test/unit-reference";
import type { Views } from "@factory/queries/api/views";
import { describe, expect, test } from "vitest";
import { NoAnswer } from "../src/module.ts";
import { installation } from "./cli.ts";

const [first, , open] = sampleUnits["acme/app#41"];
const [, lastEnded] = sampleUnits["acme/app#42"];

/** It knows the tickets of `sampleUnits`, and `asked` has the unit of each screen. */
function withWorks() {
  const all = installation();
  all.unitReference.tickets = { ...sampleUnits, "acme/app#44": "unreadable" };
  const asked: string[] = [];
  const work: Views["work"] = async ({ unit }) => {
    asked.push(unit);
    return { kind: "unknown", text: "Não existe esse Trabalho." };
  };
  const contracts = { views: { ...all.views, work } };
  const show = (line: string | readonly string[]) => all.run(line, { contracts });
  return { ...all, units: asked, show };
}

test.for([
  { line: "factory work acme/app#41", unit: open },
  { line: "factory work acme/app#41 w1", unit: first },
  { line: ["work", "acme/app#41 w1"], unit: first },
  { line: "factory work https://github.com/acme/app/issues/42", unit: lastEnded },
  { line: `factory work ${first.toUpperCase()}`, unit: first },
])("$line is the Work $unit", async ({ line, unit }) => {
  const { units, show } = withWorks();
  const answer = { kind: "done", code: 2, out: "Não existe esse Trabalho.\n", err: "" };
  expect(await show(line)).toEqual(answer);
  expect(units).toEqual([unit]);
});

test.for([
  { line: "factory work acme/app#41 w3 export /tmp" },
  { line: `factory work ${open} export /tmp` },
])("a line that a screen gives: $line", async ({ line }) => {
  const { changeExport, run } = withWorks();
  changeExport.folders.add("/tmp");
  changeExport.kept.set(open, "unreadable");
  expect((await run(line)).out).toMatch(/^O registro deste Trabalho está estragado\./);
});

test("why the Builder failed: the line that the history gives exports the conversation", async () => {
  const { run, runSessions, views } = withWorks();
  const session = "019438a1-0000-7000-8000-0000000000c1";
  runSessions.kept.set(session, { content: "the conversation" });
  runSessions.folders.add("/home/ops");
  const next = [`factory session ${session} export <arquivo>`];
  const rows = [{ cells: [{ text: "entregou fora da forma", link: null }], next }];
  const table = { kind: "table", heading: null, columns: ["Por que terminou"], rows } as const;
  views.shown.workHistory = { complete: true, blocks: [{ ...table, empty: null }] };

  const { out } = await run("factory work acme/app#41 w3 --history");
  expect(out).toBe(`Por que terminou\nentregou fora da forma\n  ${next[0]}\n`);
  const line = /^ {2}(factory session .*)$/m.exec(out)![1]!.replace("<arquivo>", "./sessao.jsonl");
  expect(await run(line)).toMatchObject({ code: 0, err: "" });
  expect([...runSessions.files]).toEqual([["/home/ops/sessao.jsonl", "the conversation"]]);
});

test.for([
  { work: "acme/app#99", out: "Esta Instalação não conhece o Ticket acme/app#99." },
  {
    work: "acme/app#44",
    out: "O registro do Ticket acme/app#44 está estragado. Os Trabalhos dele estão em `factory problem`.",
  },
  { work: "acme/app#41 w9", out: "O Ticket acme/app#41 não tem o Trabalho w9." },
  { work: "acme/app#43", out: "O Ticket acme/app#43 ainda não teve um Trabalho." },
])("$work, which is no Work, says why", async ({ work, out }) => {
  const { run, show, units } = withWorks();
  const answer = { kind: "done", code: 2, out: `${out}\n`, err: "" };
  expect(await show(`factory work ${work}`)).toEqual(answer);
  expect(await run(`factory work ${work} export /tmp`)).toMatchObject({ code: 2, out: `${out}\n` });
  expect(units).toEqual([]);
});

test("without Steering, only the UUID serves", async () => {
  const { show, unitReference, units } = withWorks();
  unitReference.isSilent = true;
  const out = "Condução: indisponível agora. Use o UUID.\n";
  const answer = { kind: "done", code: 3, out, err: "" };
  expect(await show("factory work acme/app#41")).toEqual(answer);
  await show(`factory work ${open}`);
  expect(units).toEqual([open]);
});

test("the ended ones go with the limit that was typed, or with 50, and the active ones are all there", async () => {
  const { views, run } = installation();
  const requests: unknown[] = [];
  const works: Views["works"] = async (request) => {
    requests.push(request);
    return { kind: "read", view: { complete: true, blocks: [] } };
  };
  const contracts = { views: { ...views, works } };
  for (const options of ["", " --ended", " --ended --limit 2"]) {
    expect(await run(`factory work${options}`, { contracts })).toMatchObject({ code: 0, err: "" });
  }
  expect(requests).toEqual([
    { ended: false, limit: 50 },
    { ended: true, limit: 50 },
    { ended: true, limit: 2 },
  ]);
});

describe("the export of the commits", () => {
  const dependsOn = "a".repeat(40);
  const [version, progress, loose] = ["1", "2", "3"].map((digit) => digit.repeat(40));
  const file = `/home/ops/my code/${open}.bundle`;
  const whole = {
    dependsOn,
    references: [
      sampleReference(open, { commit: version! }),
      sampleReference(open, { commit: progress!, role: "progress", incomplete: true }),
      sampleReference(open, { commit: loose!, role: "loose", incomplete: true }),
    ],
    missing: [],
  };
  const typed = ["work", "acme/app#41", "export", "my code"];

  function keeping(
    kept?: Parameters<ReturnType<typeof installation>["changeExport"]["kept"]["set"]>[1],
  ) {
    const all = withWorks();
    if (kept) all.changeExport.kept.set(open, kept);
    all.changeExport.folders.add("/home/ops/my code");
    return all;
  }
  const table = `\
Commit                                    O que é    Completo
${version}  versão     sim
${progress}  progresso  não
${loose}  avulso     não`;
  const toOpen = `\
O arquivo parte do commit ${dependsOn}, que está no repositório. Para trazer os commits a um clone dele:

  git fetch origin
  git fetch --no-prune '${file}' 'refs/*:refs/factory-export/*'
`;

  test("into a folder of who asks, with what to do with the file", async () => {
    const { asked, run } = keeping(whole);
    const out = `Commits gravados em ${file}.\n\n${table}\n\n${toOpen}`;
    expect(await run(typed)).toEqual({ kind: "done", code: 0, out, err: "" });
    // It may take longer than any other answer.
    expect(asked).toEqual([{ needs: "read", seconds: 600 }]);
  });

  test.for([
    {
      missing: [loose!],
      text: `Falta 1 commit, que não está mais inteiro nesta Instalação: ${loose}.`,
    },
    {
      missing: [version!, loose!],
      text: `Faltam 2 commits, que não estão mais inteiros nesta Instalação: ${version}, ${loose}.`,
    },
  ])("without $missing.length of them, it says so", async ({ missing, text }) => {
    const { run } = keeping({ ...whole, missing });
    const out = `Commits gravados em ${file}.\n\n${table}\n\nAtenção: ${text}\n\n${toOpen}`;
    expect(await run(typed)).toEqual({ kind: "done", code: 0, out, err: "" });
  });

  test.for([
    { kind: "unknown-unit", kept: undefined, code: 2, out: "Não existe esse Trabalho." },
    {
      kind: "nothing-kept",
      kept: { ...whole, references: [] },
      code: 2,
      out: "Este Trabalho não tem commits guardados.",
    },
    {
      kind: "commits-missing",
      kept: { ...whole, references: [], missing: [version!] },
      code: 2,
      out: "Os commits deste Trabalho não estão mais inteiros nesta Instalação. Nada foi gravado. O que já foi publicado está no GitHub, na branch dele ou na de destino.",
    },
    {
      kind: "unreadable",
      kept: "unreadable" as const,
      code: 2,
      out: "O registro deste Trabalho está estragado. Nada foi gravado. Siga «Registro estragado», no guia de instalação.",
    },
  ])("$kind", async ({ kept, code, out }) => {
    const { run } = keeping(kept);
    expect(await run(typed)).toEqual({ kind: "done", code, out: `${out}\n`, err: "" });
  });

  test("a file that is there stays, and the folder has to exist and to take it", async () => {
    const { changeExport, run } = keeping(whole);
    await run(typed);
    const exists = `${file} já existe, e a Factory não o substitui. Pode ser o de uma exportação anterior.\n`;
    expect(await run(typed)).toMatchObject({ code: 2, out: exists });
    const none = "/none não é uma pasta que existe.\n";
    expect(await run("factory work acme/app#41 export /none")).toMatchObject({
      code: 2,
      out: none,
    });
    changeExport.files.clear();
    changeExport.closed.add("/home/ops/my code");
    const closed = `Não deu para gravar em ${file}: EACCES: permission denied. Nada foi gravado.\n`;
    expect(await run(typed)).toMatchObject({ code: 1, out: closed });
  });

  test("without an answer, it says how long it waited", async () => {
    const { run } = keeping(whole);
    const exportCommits = () => Promise.reject(new NoAnswer("timed-out"));
    const err = "A leitura falhou: não houve resposta em 600 s. Repita.\n";
    const answer = await run(typed, { contracts: { changeExport: { exportCommits } } });
    expect(answer).toEqual({ kind: "done", code: 3, out: "", err });
  });
});
