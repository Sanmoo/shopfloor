import { expect, test } from "vitest";
import { checkConfiguration } from "../../src/adapters/configuration.ts";
import { createConfigurationReads } from "../../src/application/configuration-reads.ts";
import { changed, example } from "../domain/example.ts";
import { recordsInMemory } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";

test("the account of the GitHub App is the one of the last revision, at every call", async () => {
  const { configurations } = recordsInMemory(endless());
  const reads = createConfigurationReads({
    configurations,
    credentials: "/factory/credentials",
  });
  const apply = (number: number, text: string) => {
    const at = "2026-12-24T10:00:00.000Z";
    const { document } = checkConfiguration(Buffer.from(text));
    configurations.create(
      {
        aggregate: { number, at, author: "ops", document: String(document) },
        answer: { kind: "applied" },
        records: [],
      },
      { id: `1-${number}`, at, author: "ops", act: "apply", input: {} },
    );
  };

  expect(await reads.account()).toEqual({
    kind: "no-account",
    detail: "A Instalação não tem Configuração vigente. Aplique o `config.yaml`.",
  });
  apply(1, example);
  expect(await reads.account()).toEqual({
    kind: "known",
    appId: 123456,
    privateKeyPath: "/factory/credentials/github-app.pem",
  });
  apply(2, changed("123456\n  privateKey: github-app.pem", "7\n  privateKey: other.pem"));
  expect(await reads.account()).toEqual({
    kind: "known",
    appId: 7,
    privateKeyPath: "/factory/credentials/other.pem",
  });
});
