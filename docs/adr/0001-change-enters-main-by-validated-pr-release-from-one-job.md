# 0001. Uma mudança entra na `main` por PR, validada no GitHub Actions e integrada por uma pessoa, e a Release sai de um job só

O mesmo `npm run test:ci` que roda na máquina de quem implementa roda no Actions, sobre o PR combinado com o destino, e o ruleset o exige. Na v1 ele rodava só localmente, e o merge confiava no que o PR declarava. O repositório é público, então as máquinas são gratuitas e o ruleset funciona no plano Free. Zero aprovações, porque o GitHub não aceita a do próprio autor; um agente nunca faz merge. O job de Release roda todos os testes e o aceite com serviços reais, e publica o arquivo que testou.

**Opções consideradas.** A validação integral toda noite, que exigia avisos e regras próprias. A integral em cada PR, que custaria até 10 minutos de espera.

**Consequências.** Nenhum teste pode depender de uma máquina específica. Uma falha do Actions para os merges até o usuário suspender a exigência. Um defeito que o `ci` não vê espera o próximo pedido do job.
