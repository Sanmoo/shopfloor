import type { ProviderUsage } from "@factory/administration/api/provider-usage";
import { note, table } from "./blocks.ts";
import type { Common, Part } from "./screen.ts";

export function quota(
  usage: Awaited<ReturnType<ProviderUsage["view"]>> | null,
  { show }: Common,
): readonly Part[] {
  if (!usage) return ["Administração"];
  const windows = table(
    "Janelas fechadas",
    ["Credencial", "Balde", "Abre em"],
    // Without a bucket, the whole credential is closed.
    usage.windows.map(({ credential, bucket, until }) => [
      credential,
      bucket ?? "todos",
      show(until),
    ]),
    { empty: "Nenhuma janela fechada." },
  );
  switch (usage.kind) {
    case "counted":
      return [
        table(
          "Cota da credencial",
          ["Credencial", "Balde", "Resta", "Lida em"],
          usage.credentials.flatMap(({ credential, buckets }) =>
            buckets.map(({ bucket, remaining, readAt }) => [
              credential,
              bucket,
              String(remaining),
              show(readAt),
            ]),
          ),
          { empty: "Nenhuma leitura da cota ainda." },
        ),
        windows,
      ];
    case "windows-only":
      return [windows, note("A cota restante só aparece com o Controlador rodando.")];
  }
}
