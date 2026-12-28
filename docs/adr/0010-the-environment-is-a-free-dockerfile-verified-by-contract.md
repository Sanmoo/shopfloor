# 0010. O ambiente é um Dockerfile livre, verificado por contrato

## Contexto

O agente trabalha numa **Sandbox**, uma máquina isolada que um provedor cria a partir de uma imagem. Cada repositório precisa de um ambiente próprio, para o agente rodar os testes dele. Um exemplo: um serviço em Java precisa do JDK 25, do Maven e de um Docker que rode o PostgreSQL dos testes.

A Factory também usa essa imagem. Ela leva o código com `git` e roda os comandos do agente com `bash`. Se um deles falta, ou é antigo demais, a Execução falha no meio, com um erro que não diz a causa.

A v1 começou com um arquivo de formato fechado: uma lista de pacotes do Alpine, em versão exata, sem comandos livres. Ele prendia o time a uma distribuição e não tinha passo de preparo. Também apodrecia: o repositório de pacotes guarda só a versão atual, e uma versão declarada sumia quando saía a seguinte.

## Decisão

O time escreve um `Dockerfile` comum, com qualquer base e comandos livres. A Factory o constrói fora da máquina da Instalação, sem segredo, e acrescenta o programa dela, o da [ADR 0009](0009-a-program-of-the-factory-inside-the-sandbox-runs-every-command.md).

Depois confere, dentro da imagem pronta, uma lista curta e fechada do que ela usa: o **Contrato de ambiente**. São, por exemplo, o `git` 2.47 ou posterior e uma pasta `/tmp` em que se escreve. Quem confere é o programa da Factory. A palavra de uma ferramenta não basta: além de perguntar a versão, ele dá a ela um trabalho e confere o resultado.

No exemplo, o time parte de uma imagem com o JDK e instala o resto com `apt-get`. Se a base traz um `git` antigo e o Docker não sobe, o time recebe os dois itens de uma vez, com o que foi encontrado e o que é exigido, antes de o agente começar.

## Alternativas

- **Uma camada de ferramentas da Factory, com binários estáticos.** Passaríamos a manter `git` e outros para todas as bases, e eles falham de jeitos silenciosos conforme a base.
- **Copiar as ferramentas de um Alpine para dentro da imagem do time.** Dependeriam das bibliotecas do Alpine dentro de uma base qualquer.

## Consequências

- **O mesmo `Dockerfile` pode dar imagens diferentes em dias diferentes.** Quem quer uma base congelada a fixa por digest.
- **A primeira Sandbox depois de uma mudança espera** a construção e a verificação.
- **A lista também limita o time:** uma base com `git` antigo é recusada até o `Dockerfile` instalar outro.
