# 0001. A Factory é TypeScript no Node, sem compilação, com um SQLite por contexto

O agente roda no Pi, que só existe em Node. Go ou Rust dariam fronteiras mais fortes no compilador, mas manteríamos dois runtimes e um contrato duplicado com o processo de agente. Em troca, a fronteira entre contextos precisa de verificação própria. Usamos SQLite, e não Postgres, para a Instalação não depender de um serviço à parte. A exceção é o programa que opera a Sandbox, em Go.
