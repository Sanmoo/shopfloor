# Protocolo do programa da Sandbox

O servidor atende por um socket Unix. Cada conexão leva um pedido e traz uma resposta, cada um numa linha JSON. Bytes vão em base64. `factory-sandbox call --socket <caminho>` faz essa troca: lê o pedido da variável `FACTORY_REQUEST`, ou do arquivo que `FACTORY_REQUEST_FILE` nomeia e que ele apaga em seguida, e escreve a resposta na saída.

```ts
type Request =
  | { op: "hello" }
  | {
      op: "run";
      id: string;
      group: string;
      single: boolean;
      argv: string[];
      cwd: string;
      seconds: number; // 1 to 86 400
      maxOutputBytes: number; // up to 131 072
      waitSeconds: number;
    }
  | { op: "interrupt"; id: string }
  | { op: "end"; group: string }
  | { op: "read"; path: string; maxBytes: number } // up to 262 144
  | { op: "write"; path: string; content: string } // up to 1 MiB
  | {
      op: "place" | "unpack"; // pieces -> one file; pieces -> a tar -> a folder
      transfer: string;
      path: string;
      bytes: number;
      sha256: string;
      waitSeconds: number;
    }
  | {
      op: "split"; // one file -> pieces
      transfer: string;
      path: string;
      maxBytes: number;
      pieceBytes: number;
      waitSeconds: number;
    }
  | { op: "forget"; transfer: string }
  | { op: "verify"; waitSeconds: number };

type Reply =
  | { kind: "ready"; version: string; resource: string | null }
  | { kind: "running" | "lost" | "stopped" | "ended" }
  | { kind: "written" | "placed" | "forgotten" | "missing" | "not-a-file" | "mismatch" }
  | ({ kind: "finished"; exitCode: number } & Outputs) // a signal n: 128 + n
  | ({ kind: "timed-out" | "interrupted" } & Outputs)
  | { kind: "read"; content: string }
  | { kind: "too-large"; bytes: number }
  | { kind: "split"; pieces: number; bytes: number; sha256: string }
  | { kind: "report"; items: ContractItem[] } // of ../../api/types.ts
  | { kind: "not-started" | "denied" | "error"; detail: string }; // error: malformed request, or a defect of the program

type Outputs = { stdout: string; stderr: string; omittedStdout: number; omittedStderr: number };
```

| Pedido            | Respostas                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `hello`           | `ready`, com a identidade que `serve --resource` recebeu, ou `running` enquanto o Docker sobe                          |
| `run`             | `finished`, `timed-out`, `interrupted`, `not-started`, `lost`, ou `running` se o comando não terminou em `waitSeconds` |
| `interrupt`       | `stopped`                                                                                                              |
| `end`             | `ended`                                                                                                                |
| `read`            | `read`, `missing`, `not-a-file`, `too-large` ou `denied`                                                               |
| `write`           | `written` ou `denied`                                                                                                  |
| `place`, `unpack` | `placed`, `mismatch`, `denied`, `forgotten`, ou `running` se não terminou em `waitSeconds`                             |
| `split`           | `split`, `missing`, `not-a-file`, `too-large`, `denied`, `forgotten` ou `running`                                      |
| `forget`          | `forgotten`                                                                                                            |
| `verify`          | `report`, ou `running` se não terminou em `waitSeconds`                                                                |

Qualquer pedido pode responder `error`.

## O que cada um promete

- **`run` com um `id` conhecido nunca roda de novo,** nem com outro conteúdo, nem depois de o servidor ou a máquina reiniciar. Espera o mesmo comando ou devolve a mesma resposta.
- **`lost`:** o comando rodou ou começou a rodar, e a resposta não existe mais. É o que recebe o `id` de um servidor anterior, de que nada mais roda, e o que perdeu a resposta: ficam as últimas 256, até 32 MiB de saída no total.
- **`not-started`:** nada do comando rodou. É também a resposta quando a identidade não coube no disco. Se o programa não consegue garantir que ela ficou fora do arquivo, responde `error`. O `interrupt` que não consegue gravar a identidade responde sempre `error`.
- **O fim de um comando** é o do processo principal dele. O que ele deixa em segundo plano continua, e não segura a resposta. Com `single`, o grupo termina com o comando, e a resposta só sai depois.
- **`seconds` e `interrupt`** matam a sessão inteira do comando. O servidor conta o prazo.
- **`interrupt` de um `id` que nunca chegou** o grava como interrompido: o `run` atrasado responde `interrupted`, sem rodar, também depois de o servidor reiniciar. O de um comando que já terminou mata o que restou na sessão, e a resposta do comando continua a mesma.
- **`end`** só responde quando nada do grupo existe, nem o que se desligou do comando. Um comando em curso responde `interrupted`. Um `run` posterior no mesmo `group` cria outro grupo.
- **Cada saída** guarda os últimos `maxOutputBytes` bytes e conta os outros.

## Usuário e ambiente

Na construção da imagem, `record` roda com o usuário e o ambiente do time, e `seal`, como root. Juntos, gravam `/factory/image.json` e criam `/workspace`, desse usuário:

```json
{
  "uid": 1000,
  "gid": 1000,
  "groups": [1000, 2000],
  "env": ["PATH=/usr/bin:/bin", "HOME=/home/app"]
}
```

Os comandos e os arquivos são desse usuário. Ao ambiente, o servidor acrescenta `TERM=dumb`, `PAGER=cat`, `GIT_PAGER=cat` e, se falta, `LANG=C.UTF-8`. Sem esse arquivo, valem o usuário e o ambiente do servidor.

- **O ambiente** é todo o do `RUN` de `record`: cada `ENV`, e também cada `ARG` declarado. Só fica de fora o `HOSTNAME` da máquina que constrói.
- **Nada em `/factory`** pode ser alterado pelo usuário da imagem: ali está quem roda os comandos. Se a imagem já traz algo assim, `seal` falha e diz o quê.

## Arquivos

- **Quem abre o caminho pedido** é um processo com a raiz e as permissões dos comandos, nunca o servidor. Um link que aponta para fora da raiz se resolve dentro dela, também se o agente o troca no meio da operação.
- **`write` e `place`** trocam o arquivo de uma vez: quem lê vê o velho ou o novo, inteiro. Criam as pastas que faltam. Se o caminho é um link para um arquivo, trocam o arquivo, que mantém as permissões que tinha.
- **`denied`:** a Sandbox recusou, por permissão, por falta de espaço, porque uma pasta do caminho é um arquivo ou, em `write` e `place`, porque o que está no destino não é um arquivo comum.

**Pedidos.** O que não cabe na variável fica em `/factory/transfers/requests/<nome>` até `call` o ler.

**Peças.** Um arquivo grande passa em pedaços, que ficam em `/factory/transfers/<trânsito>/<n>`, com `n` a partir de 0, numa pasta que só o root lê.

- **`place` e `unpack`** juntam as peças que quem pede gravou antes, conferem o tamanho e o SHA-256 e só então mostram o destino. As peças são apagadas no fim, com qualquer resposta.
- **`unpack`** lê um tar no formato `pax`, só com pastas e arquivos, e cada pasta antes do que está nela. Outra coisa ali dentro é `denied`. Se o destino já existe, responde `placed`, sem ler as peças.
- **`split`** grava as peças, que ficam até `forget`.
- **Repetir** um pedido do mesmo trânsito espera o mesmo trabalho ou devolve a mesma resposta. Por isso, recomeçar depois de `mismatch` pede outro trânsito.
- **`forget`** para o trabalho, apaga as peças e só responde quando nada dele continua. Um pedido atrasado daquele trânsito responde `forgotten`, sem fazer nada. **Isso só vale até o servidor cair,** porque o que foi esquecido não fica em disco. Depois, `place` e `unpack` respondem `mismatch`, porque as peças já saíram, salvo com um conteúdo vazio, que é posto; e `split` grava as peças de novo.

## Docker

Se a imagem tem `dockerd`, o servidor o inicia ao nascer, num grupo só dele, e ele vive até o servidor acabar, com os containers. Antes, o servidor encerra o que o provedor tenha iniciado e apaga o que uma queda deixou em `/run`. `hello` responde `running` até ele responder, ou por 60 segundos desde o início do servidor. Aceitar conexão não basta: o `dockerd` abre o socket antes de saber se consegue subir.

**Só `hello` espera pelo Docker.** Depois de uma queda do servidor, quem repete um `run` não chama `hello`: o comando roda na hora, e nos primeiros segundos um `docker` dele pode falhar.

**O `dockerd` é root, e o usuário da imagem não pode escolher o que ele roda.** O `PATH` da imagem não conta. O servidor o procura em `/usr/local/sbin`, `/usr/local/bin`, `/usr/sbin`, `/usr/bin`, `/sbin` e `/bin`, e deixa de fora a pasta em que esse usuário pode alterar algo: ela mesma, uma acima, um programa ou o destino de um link. O `dockerd` recebe um `PATH` só com as que sobram, e nenhuma outra variável. Ele também não sobe se o usuário pode alterar a pasta `/run`, a `/var/lib/docker` ou algo diretamente nela, ou algo em qualquer nível destas, também por um link: `/etc/docker`, `/etc/containerd`, `/etc/cdi`, `/opt/containerd` e a `docker` de `lib` e `libexec`, em `/usr` e `/usr/local`. Quando o usuário é root, nada disso se aplica.

## Contrato de ambiente

`contract.json` tem a lista fechada do que toda imagem precisa prover. O item `starts` não é conferido aqui: ele vale quando o servidor responde. `verify` confere os outros ao mesmo tempo, cada um por até 60 segundos, e responde um relatório só. Repetir o pedido espera o mesmo trabalho ou devolve o mesmo relatório.

- **Nenhuma ferramenta da imagem ajuda a conferir outra coisa,** e a palavra dela não basta. Cada uma roda com o usuário e o `PATH` da imagem, sobre um texto sorteado na hora, e o programa compara o resultado com o que calculou. Um `git` que só escreve uma versão nova é `failed`.
- **`missing`:** não existe. **`outdated`:** funciona, e a versão é anterior à exigida. **`failed`:** existe e não serve, ou não terminou em 60 segundos.
- **`docker`** é atendido se a imagem não tem `dockerd`. Se tem e ele não responde em 60 segundos, contados do início do servidor, `detail` traz o fim do que ele escreveu.
- **`workspace`** só aparece depois de `seal`, que cria a pasta.
- **`detail`** é texto da imagem: até 16 KiB, o fim dele, sem os caracteres que um terminal obedece.

O time confere a própria imagem com `verify --user <o USER do Dockerfile>`, que escreve o mesmo relatório em texto e sai com 1 se falta algo. `--user` aceita o que o `USER` aceita: nome ou número, com ou sem `:grupo`.
