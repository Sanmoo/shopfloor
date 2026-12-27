# 0002. Cada contexto é um pacote de um monorepo, sem compilação

## Contexto

Todos os contextos rodam no mesmo processo e ficam no mesmo repositório. Nada impediria que um arquivo de Condução importasse uma função interna de Recursos: funcionaria, e passaria despercebido numa revisão. Depois de alguns meses, ninguém conseguiria mudar Recursos sem quebrar Condução.

É preciso que uma ferramenta recuse esse import, e não que alguém lembre da regra.

## Decisão

Cada contexto é um pacote de npm workspaces, em `packages/`. O `package.json` dele diz duas coisas:

- **`exports`:** o que os outros podem importar. Por exemplo, `@factory/resources/api/slots` existe, e o resto de Recursos não.
- **`dependencies`:** de quais pacotes ele depende. Importar um que não está na lista não compila.

O **Turborepo** usa essas mesmas dependências para validar só o que uma mudança alcança.

Os pacotes exportam `.ts` direto, porque não há compilação, como diz a [ADR 0001](0001-typescript-on-node-without-build-one-sqlite-per-context.md).

## Alternativas

- **Um pacote só, com regras no linter.** As regras seriam nossas, longas e fáceis de contornar. Com pacotes, quem recusa é o próprio TypeScript.
- **pnpm,** que isola os pacotes por padrão. O npm já vem com o Node e faz o mesmo com `install-strategy=linked`, no `.npmrc`. Sem essa opção, um pacote conseguiria importar o que não declarou.
- **Nx,** no lugar do Turborepo. No nosso teste, ele rodava também os testes de quem dependia só indiretamente do que mudou.

## Consequências

- A permissão é por contexto: quem depende de Recursos enxerga toda a `api/` dele, e não só os assuntos de que precisa.
- O Node não roda `.ts` de dentro de `node_modules`. Por isso, a Release leva a pasta `packages/` como ela é, e nunca copia os pacotes para lá.
