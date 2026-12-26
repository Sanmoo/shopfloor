# 0003. A v2 é TypeScript no Node, sem compilação, com um SQLite por contexto

O Harness é o Pi, que só roda em Node, então outra linguagem no Controlador manteria dois runtimes e um contrato duplicado com o processo de agente. A lentidão da v1 vinha dos testes e do acoplamento, não da linguagem.

**Opções consideradas.** Go, que impõe fronteiras no compilador, e Rust, que tem garantias mais fortes: nenhum elimina o Node. Postgres, que exigiria um serviço por Instalação.

**Consequências.** As fronteiras entre contextos precisam de verificação além do compilador. O programa que verifica e opera a Sandbox é a única parte em outra linguagem, Go. A Factory só roda em Linux x86_64. A decisão reabre se o `ci` interno do primeiro módulo da 0.1 não couber em 10 s, a quente, em 2 CPUs e 4 GB, e otimizar a suíte não resolver.
