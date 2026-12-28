# Gestão de Recursos

**Sandbox** (`sandbox`): Instância isolada em que rodam as ferramentas de uma execução. Tem um Dono só. Nunca recebe credencial.
_Avoid_: ambiente, sozinho; container; confinamento

**Recurso** (`resource`): O que a Factory criou para um Dono e que se remove num ato próprio. A Sandbox é um Recurso. Checkout, branch local e temporários dentro dela são conteúdo: somem com ela.

**Declaração de ambiente** (`declaration`): O conjunto de arquivos que descreve o ambiente das Sandboxes pesadas. Em Recursos é só conteúdo: arquivos e um digest. De onde veio, e em que revisão, é assunto de Engenharia.

**Contrato de ambiente** (`contract`): A lista fechada do que toda Imagem precisa prover para servir de Sandbox pesada.
