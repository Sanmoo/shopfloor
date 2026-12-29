# Guia de uso

Para quem usa a Factory no dia a dia, com ela já instalada pelo [guia de instalação](installation.md), que também explica as palavras usadas aqui.

## Escrever a Definição

Ainda não está nesta Release.

## A linha de comando

Tudo se faz pelo comando `factory`, em qualquer pasta. Quase todos servem com o Controlador rodando ou parado. Quando um não serve, a resposta diz o que fazer antes.

### Ver a situação

`factory status` é por onde começar. Diz se o Controlador está rodando, o que espera uma pessoa e que Configuração vale.

```sh
factory status
```

```text
Release      0.1.0
Controlador  rodando desde 2026-12-29 22:28 UTC

ESPERA UMA PESSOA
Nada espera uma pessoa.

INSTALAÇÃO
Configuração  revisão 1
```

Quando algo espera você, a linha que resolve ou explica vem logo abaixo, pronta para copiar. Aqui, alguém editou o `config.yaml` e ainda não o aplicou:

```sh
factory status
```

```text
Release      0.1.0
Controlador  rodando desde 2026-12-29 22:28 UTC

ESPERA UMA PESSOA
O quê         Situação                          Desde
Configuração  o `config.yaml` não foi aplicado  —
  factory config check

INSTALAÇÃO
Configuração  revisão 1
```

As horas saem no fuso de `timeZone`, do `config.yaml`.

### Os comandos

`factory help` lista os assuntos, e `factory help config` mostra os comandos de um deles.

```sh
factory help
```

```text
factory setup    Cria o que falta na pasta da Instalação
factory run      Inicia o Controlador
factory stop     Manda o Controlador parar, guardando o progresso
factory status   Mostra o que espera uma pessoa, o que anda e o que está na fila
factory config   Mostra a Configuração vigente; as revisões dela; confere o `config.yaml`, sem aplicar; aplica o `config.yaml`
factory quota    Mostra a cota do GitHub e as janelas fechadas
factory records  Encerra os registros, antes de trocar de Release; reabre os registros

Para ver as linhas de um: `factory help config`.
```

**`config`** cuida da Configuração, que é o `config.yaml` depois de aplicado. Cada aplicação cria uma revisão numerada.

```sh
factory help config
```

```text
factory config            Mostra a Configuração vigente
factory config --history  As revisões dela
factory config check      Confere o `config.yaml`, sem aplicar
factory config apply      Aplica o `config.yaml`
```

**`quota`** mostra quanto resta da cota do GitHub e as janelas fechadas, que são as pausas que ele pediu. Nesta Release não há leitura nenhuma, porque a Factory ainda não acessa o GitHub.

**`records`** encerra e reabre os registros. Só serve para [trocar de Release](installation.md#trocar-de-release).

```sh
factory help records
```

```text
factory records close   Encerra os registros, antes de trocar de Release
factory records reopen  Reabre os registros
```

Os comandos para Tickets, Definição e Sandboxes ainda não estão nesta Release.

### Quando a linha está errada

A resposta diz o que ela não entendeu e mostra a ajuda daquele assunto. Nada foi feito.

```sh
factory config aply
```

```text
Não entendi `aply`.

factory config            Mostra a Configuração vigente
…
```

### A identidade de um comando

Todo comando que muda algo recebe uma identidade, que sai na primeira linha:

```sh
factory config apply
```

```text
Identidade do comando: 1-f75edec3-f392-4ad0-b6a7-686dac34c0f4
Aplicado. A Configuração vigente é a revisão 2.

Item            Antes  Depois
pollingSeconds  60     120

Para ver a situação: `factory status`.
```

Ela serve para **repetir um comando sem fazer duas vezes o que ele faz.** Com `--id` e a mesma identidade, a Factory reconhece o pedido: se já o fez, só devolve a resposta que deu; se não, faz agora. Sem `--id`, é sempre um comando novo.

### Os códigos de saída

Num script, o código diz como o comando terminou. `echo $?`, logo depois dele, o mostra.

| Código | O que quer dizer                                                         | O que fazer                                           |
| :----: | ------------------------------------------------------------------------ | ----------------------------------------------------- |
|   0    | Deu certo, ou o que você pediu já valia                                  | Nada                                                  |
|   1    | Defeito da Factory, disco cheio ou pasta sem permissão                   | Leia a mensagem                                       |
|   2    | Recusado, ou a linha está errada                                         | Mude algo antes: repetir igual não adianta            |
|   3    | Não deu agora, e nada mudou. Numa consulta, faltou uma parte da resposta | Repita depois                                         |
|   4    | **Resultado desconhecido:** a CLI não sabe se o comando valeu            | Repita com a mesma identidade, como a mensagem mostra |

`factory run` tem os próprios: 0, depois de uma parada pedida; 1, se algo quebrou, e iniciar de novo pode resolver; 2, se ele não pôde partir, e só você resolve.

**O código 4** aparece quando a resposta se perde no caminho: o comando pode ter sido feito ou não. A mensagem traz a linha inteira, já com a identidade. Copie-a e rode-a, quantas vezes precisar: ela não duplica o efeito. Um exemplo:

```sh
factory config apply
```

```text
Identidade do comando: 1-9ce74b5f-d745-4c1d-89d0-eb65acc43018
A CLI não sabe se o comando valeu: o Controlador falhou; a causa está no registro dele. Para repetir sem duplicar o efeito:

  factory config --id 1-9ce74b5f-d745-4c1d-89d0-eb65acc43018 apply
```

```sh
factory config --id 1-9ce74b5f-d745-4c1d-89d0-eb65acc43018 apply
```

```text
Aplicado. A Configuração vigente é a revisão 3.

Item            Antes  Depois
pollingSeconds  120    90

Para ver a situação: `factory status`.

Esta é a resposta do comando 1-9ce74b5f-d745-4c1d-89d0-eb65acc43018, que pode ser de antes. Para dar um comando novo, repita sem `--id`.
```

`setup` não tem identidade. Se sair com 4, repita a mesma linha.

### Quando o Controlador não responde

A mensagem começa por «O Controlador está com a Instalação» e diz que ele não respondeu em 5 s. O código é 3. Nada foi enviado. Ele pode estar partindo: repita. Se continuar assim, leia o registro dele: é o que ele escreve no terminal em que roda ou, com o systemd, `journalctl --user -u factory.service`.

## O Ticket e o PR no dia a dia

Ainda não está nesta Release.
