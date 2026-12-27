# 0005. Dois módulos não gravam decisões contraditórias porque passam por uma fila em memória

Os bancos são separados, e não há transação entre eles. O dono de um fato executa, um por vez, o trabalho de quem depende dele.

**Opções consideradas.** Travas gravadas, que sobrariam de uma queda. Reconferir depois, que não termina sob concorrência constante.

**Consequências.** Só um Controlador pode atuar por Instalação. Dentro da região não há rede. A ordem entre regiões é a dos contextos, conferida ao rodar.
