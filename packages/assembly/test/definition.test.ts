import { generateKeyPairSync } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { installationFor, onlyPrograms } from "./installation.ts";

test("GitHub is asked with the App of the Configuration, and without its key nothing leaves the machine", async (t) => {
  const { root, line } = await installationFor(t);
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  // The two ways to the network: `fetch`, and a `git`, which this machine does not have.
  const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.reject(new Error("no network")));
  vi.stubGlobal("fetch", fetch);
  t.onTestFinished(() => void vi.unstubAllGlobals());
  await onlyPrograms(t, { flock: "" });

  const problem =
    "A chave do GitHub App não pode ser lida: o arquivo não existe. Corrija `credentials/github-app.pem`.";
  expect(await line("factory definition check")).toMatchObject({
    code: 3,
    out: expect.stringContaining(problem) as string,
  });
  expect(fetch).not.toHaveBeenCalled();

  // With it, the same line asks: this is the way that it would leave by.
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  await mkdir(join(root, "credentials"));
  await writeFile(join(root, "credentials/github-app.pem"), privateKey, { mode: 0o600 });
  const { out, ...ended } = (await line("factory definition check")) as { out: string };
  expect(ended).toMatchObject({ code: 3 });
  expect(out).toContain("O GitHub não emitiu o token de acesso: a conexão caiu.");
  expect(out).not.toContain("A Factory tenta de novo.");
  expect(fetch).toHaveBeenCalledOnce();
});

test("without the database of Definition, nothing starts nor acts, and the rest can be read", async (t) => {
  const { root, line, live, logged } = await installationFor(t);
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  await rm(join(root, "records/definition/records.db"));

  const reason = "O banco `records/definition/records.db` não abre: o arquivo não existe.";
  const guide = "Siga «Registro estragado», no guia de instalação.";
  expect(await live()).toBe(2);
  expect(logged().at(-1)).toMatchObject({ code: "start-refused", reasons: [`${reason} ${guide}`] });
  expect(await line("factory definition check")).toMatchObject({
    code: 2,
    out: "",
    err: `${reason} Nada foi feito. ${guide} As leituras continuam, sem esta parte.\n`,
  });
  const status = (await line("factory status")) as { code: number; out: string };
  expect(status.code).toBe(3);
  expect(status.out).toContain("\nAtenção: Definição: indisponível agora.");
  expect(status.out).toMatch(/\nConfiguração +revisão 1\n$/);
});
