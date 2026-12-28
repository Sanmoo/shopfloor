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
  | { op: "end"; group: string };

type Reply =
  | { kind: "ready"; version: string; resource: string | null }
  | { kind: "running" | "lost" | "stopped" | "ended" }
  | ({ kind: "finished"; exitCode: number } & Outputs) // a signal n: 128 + n
  | ({ kind: "timed-out" | "interrupted" } & Outputs)
  | { kind: "not-started" | "error"; detail: string }; // error: malformed request, or a defect of the program

type Outputs = { stdout: string; stderr: string; omittedStdout: number; omittedStderr: number };
```

| Pedido      | Respostas                                                                                                              |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- |
| `hello`     | `ready`, com a identidade que `serve --resource` recebeu                                                               |
| `run`       | `finished`, `timed-out`, `interrupted`, `not-started`, `lost`, ou `running` se o comando não terminou em `waitSeconds` |
| `interrupt` | `stopped`                                                                                                              |
| `end`       | `ended`                                                                                                                |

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
