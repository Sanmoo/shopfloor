# 0004. A validação tem metas por alcance e tetos por cache, e quem passa do teto não é verde

Na v1, uma mudança interna levava de 119 a 212 s, e uma mudança alargada passava de 9 minutos. Quem espera tanto deixa de validar enquanto trabalha. Fixamos metas pelo alcance da mudança: 10 s para a interna, 30 s para a de contrato, 120 s para a transversal. E tetos pelo estado do cache: 180 s a quente e 300 s a frio, no `ci`. O alcance sai dos arquivos alterados, e não de quem fez a mudança. Os números são requisitos do desenho dos módulos e dos testes.

**Opções consideradas.** Julgar por uma estimativa noturna, como na v1, que só informava e deixava o `ci` correr até 720 s. Medir toda mudança contra a base, que criaria uma segunda rotina cara.

**Consequências.** Acima da meta, o relatório avisa. Acima do teto, a execução para e não é verde. Não se ganha tempo tirando cobertura, isolamento ou verificação. Só uma decisão humana fundamentada muda os números.
