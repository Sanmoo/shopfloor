import { clean } from "../clean.ts";
import { takeCredentials } from "../credentials.ts";
import { applyDefinition, sendDefinition } from "../definition.ts";
import { factory, install, startController } from "../installation.ts";
import { conduct, Failure, say } from "../report.ts";

// Provisional, until the first scenario. It calls no agent and creates no Sandbox: it costs nothing.
await conduct(async () => {
  const credentials = takeCredentials(
    "ACCEPTANCE_APP_ID",
    "ACCEPTANCE_APP_PRIVATE_KEY",
    "ACCEPTANCE_PERSON_TOKEN",
    "LIZARD_API_KEY",
    "CLAUDE_CODE_OAUTH_TOKEN",
  );
  await clean(credentials);
  say("O ponto de partida está pronto.");
  await install(credentials);
  say("A Release está instalada, e a Configuração, aplicada.");
  const commit = await sendDefinition(credentials.ACCEPTANCE_PERSON_TOKEN);
  await applyDefinition(commit);
  say("A Factory leu a Definição no repositório privado e a aplicou.");

  const controller = await startController();
  const status = await factory("status");
  if (!/^Controlador +rodando/m.test(status) || !status.includes(`@${commit}`))
    throw new Failure("`factory status` não mostra o Controlador rodando com a Definição enviada");
  await controller.stop();
  say("A Factory partiu, mostrou a situação e parou.");
});
