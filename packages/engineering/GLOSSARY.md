# Engenharia

**Mudança** (`Change`): O conjunto de alterações produzidas para uma Unidade. O registro existe desde que a Unidade é registrada; «existe Mudança» quer dizer que ele tem versão vigente.
_Avoid_: Proposta

**Versão da Mudança** (`versions`): Versão identificada na Unidade pelo repositório, pelo commit de origem, que separa alterações próprias das herdadas, e pelo commit da ponta.

**Partida**: O commit do destino de que a Unidade começa. É fixado na primeira preparação.

**Partida candidata**: A ponta do destino lida num pedido de Declaração efetiva, enquanto a Unidade ainda não tem partida.

**Linha**: A sequência das versões promovidas de uma Mudança. Só há uma.

**Promoção**: O ato de Engenharia que acrescenta uma versão à linha e a torna a vigente.

**Versão vigente**: A última versão promovida.

**Ponto de preservação** (`point`): Uma referência recuperável ao progresso confirmado na Instalação.
_Avoid_: snapshot, backup

**Ponto recusado**: Um ponto de preservação que a Factory guarda e nunca entrega a uma Sandbox nem promove: a atividade só podia ler, ou o commit não tem ancestral comum com a partida.

**Commit de emergência** (`emergency`): O commit automático e incompleto que a Factory cria para salvar trabalho pendente.
_Avoid_: checkpoint

**Versão de entrada**: A versão vigente quando uma Ocorrência é preparada pela primeira vez ou, sem versão, a partida.

**Progresso**: Os commits de uma Ocorrência acima da versão de entrada dela, ainda não promovidos. Os de um ponto recusado não contam.

**Ocorrência em aberto**: Uma Ocorrência que Engenharia preparou, até a seguinte começar ou a Execução do processo acabar. Uma entrega aceita na Conferência não a encerra: Execução ainda pode devolvê-la ao agente, por outro motivo.

**Progresso não confirmado**: O que uma Sandbox pode ter e a Instalação não tem: algo pode ter rodado ali depois da última entrega aceita; há episódio aberto nela; ou a última leitura mostra trabalho que não veio.

**Ponto final**: O ponto de preservação confirmado mais recente feito a partir de uma Sandbox, ou «sem ponto».

**Ponto seguro** (`safePoint`): O ponto de preservação confirmado mais recente de uma Ocorrência, sem contar os recusados, ou, se ela não tem nenhum, a versão de entrada dela.

**Material avulso** (`loose`): Commits preservados que não estão na linha nem são progresso de uma Ocorrência em aberto. Servem para consulta e exportação.

**Episódio** (`episode`): Uma falha de preservação, da abertura ao desfecho.

**Perda registrada** (`loss`): O registro de que um progresso não confirmado deixou de ser recuperável, com o que se sabe do que se perdeu.

**Branch do Trabalho** (`branch`): A branch do repositório do alvo que recebe a versão publicada de um Trabalho. O nome é fixado no registro da Unidade e nunca muda.

**Estratégia de abertura** (`openPullRequestAs`): Como o PR próprio nasce num alvo: em rascunho, que é o padrão, ou fora dele.

**PR próprio** (`pullRequest`): O PR que a Factory criou para a Mudança de um Trabalho e vinculou à Unidade. Há no máximo um por Unidade.
