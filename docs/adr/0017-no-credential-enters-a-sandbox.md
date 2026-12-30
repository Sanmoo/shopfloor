# 0017. Nenhuma credencial entra numa Sandbox

## Contexto

O agente trabalha numa **Sandbox**, uma máquina isolada que um provedor cria para um Trabalho. Ali roda o que ele mandar: os comandos dele, o código do repositório e as dependências que ele baixa. Nada disso é de confiança. Uma credencial que esteja ali pode ser lida por qualquer um deles e usada fora da Factory.

E o trabalho depende de sistemas que pedem credencial. O modelo pede o login do time. O GitHub pede um token para receber uma branch e abrir um PR. Um servidor de ferramentas, os servidores **MCP** que o time liga ao agente, pode pedir uma chave.

Na v1, o agente que escreve o código recebia na Sandbox um token do GitHub com escrita. Quem impedia um push fora da branch do Trabalho era a proteção de branch do repositório, e a Factory recusava publicar se o GitHub App dela pudesse contorná-la.

## Decisão

Nada que abra outro sistema entra na Sandbox: nem token do GitHub, nem login do modelo, nem chave de servidor MCP, nem chave do provedor.

- **Publicar, abrir PR e comentar são atos da Factory,** feitos de fora.
- **O processo do agente precisa do login do modelo e das chaves dos servidores MCP,** e por isso roda fora da Sandbox, como diz a [ADR 0012](0012-the-agent-runs-outside-the-sandbox-in-a-space-that-imitates-the-one-of-a-person.md). Ele recebe só o caminho de cada arquivo, ou pasta, e só o de que precisa. A Factory anota a que cada processo teve acesso, sem anotar nenhum valor.
- **As credenciais da própria Factory,** como a chave do provedor e a do GitHub App, não vão a nenhum agente, dentro nem fora da Sandbox. A Factory confere isso em cada acesso que concede.

No exemplo da v1, um `git push` que o agente tente na Sandbox falha, porque não há com o que se autenticar.

## Alternativas

- **O token no agente, como na v1.** Um comando do repositório o alcançaria, e só a configuração do GitHub limitaria o estrago.
- **O agente inteiro dentro da Sandbox.** O login do modelo ficaria ao alcance do que ele executa.

## Consequências

- **O código entra e os commits saem por arquivo,** levados pela Factory.
- **Buscar a base e consultar os tickets são ferramentas** que a Factory atende, de fora.
- **Um repositório que precisa de credencial para baixar dependências privadas não é atendido.**
- **Está prevista uma exceção só,** na etapa 0.12: a credencial de uma conta de teste, para o agente testar a mudança no ambiente do time.
