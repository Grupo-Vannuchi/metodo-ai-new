# Módulo Obras — etapa 2 (cronograma enxuto + curva S) — design

Data: 03/12/2026. Segunda etapa do roteiro de 8 da
[spec da etapa 1](2026-12-01-obras-etapa-1-design.md) ("Cronograma enxuto: EAP em níveis, datas, duração, valor
orçado digitado por item, % vindo do RDO, curva S física e financeira; o RDO passa a apontar atividades"). A etapa 1
está no ar desde 03/12/2026 (#326 a #335).

**Nome:** como na etapa 1, o módulo é **Obras**, e o ERP de referência não é citado em código, i18n, commit ou PR.

## Decisões do Eduardo (03/12/2026)

1. **Avanço por % acumulado.** No RDO, o encarregado escolhe a atividade e digita até onde ela chegou (ex.: 60%).
   Sem unidade nem quantidade por atividade.
2. **Curva S financeira: planejado × medido × pago.** Medido = orçado × % de cada atividade; pago = despesas da obra
   quitadas no Financeiro (o vínculo existe desde o 3b), só para quem tem a tela Financeiro.
3. **Entrada do cronograma: tela + planilha** (.xlsx ou .csv), para obra nova e para trazer obras do sistema atual.
4. **O % só vale com o RDO aprovado.** O enviado e não aprovado aparece como "aguardando aprovação" e não entra no %
   oficial, na curva nem no medido.
5. **Abordagem A:** tabela de atividades (árvore por `parentId`) + linhas de avanço no RDO; o % oficial e as curvas
   são **calculados na leitura**, a partir dos RDOs aprovados. Nada é copiado para a atividade na aprovação, então
   reabrir ou devolver um RDO aprovado acerta tudo sozinho. Descartadas: gravar o % na atividade ao aprovar (exige
   desfazer na reabertura) e a EAP como um JSON na obra (o RDO não teria o que apontar, e as etapas 3 e 7 precisam de
   uma linha por atividade).
6. **Pesos pelo valor orçado (04/12/2026).** O critério da §3 fica como está: pelo valor quando todas as
   atividades têm valor, senão pela duração. Fica aceito que quem não vê R$ deduza a proporção do orçamento entre as
   atividades (§4).

## 1. O cronograma (aba "Planejamento")

Aba nova na ficha da obra, entre **Geral** e **RDO** (`?tab=planejamento`), para quem tem a tela `obras`.

**Árvore.** Até **4 níveis** (1 → 1.1 → 1.1.1 → 1.1.1.1), até **500 itens** por obra. O **código** não é gravado:
sai da **ordem** entre irmãos (a partir de 1), então mover um item renumera os outros na tela, e quem guarda a
referência (o RDO) guarda o id. A `position` gravada **só ordena** (desempate fixo: `position`, `createdAt`, `id`), e
buraco nela não importa:
- apagar ou tirar um item de um pai não regrava nada;
- subir e descer trocam a posição de dois irmãos;
- item que entra num pai (novo ou movido) vai para o fim (maior posição + 1).

A montagem da árvore resiste a ciclo e a item órfão (conjunto de visitados, sem laço infinito): o que não se alcança
pela raiz aparece no fim, no primeiro nível, em vez de sumir.

- **Atividade** = item sem filhos. Campos: nome (até 160), **início e fim obrigatórios** (dias de Brasília entre
  01/01/2000 e 31/12/2100, fim não antes do início; duração = dias corridos, fim − início + 1) e **valor orçado**
  opcional (R$, até 999.999.999.999,99).
- **Grupo** = item com filhos. Não tem datas nem valor próprios: início = menor início dos descendentes, fim = maior
  fim, valor = soma, % = média ponderada das atividades descendentes (peso da §3).
- **Virar grupo:** adicionar um subitem a uma atividade apaga as datas e o valor dela (com confirmação na tela). É
  **recusado** se a atividade já recebeu avanço em algum RDO (rascunho inclusive): o avanço apontaria para um grupo.
- **Item sem datas:** um grupo criado vazio ("Novo grupo", sem datas) ou que perdeu o último filho é um item sem
  filhos e sem datas. Aparece com o aviso "defina as datas", fica fora das curvas, dos pesos, da situação e da escolha
  no RDO até receber início e fim (ou um subitem). É o único jeito de um item sem filhos ficar sem datas: criar ou
  editar uma atividade exige as duas.
- **Mover:** para outro pai da mesma obra (nunca para dentro de um descendente; profundidade final ≤ 4; o novo pai
  segue a regra do "virar grupo") ou subir/descer entre irmãos.
- **Apagar:** atividade só se **nunca** recebeu avanço em RDO (se recebeu, pode ser editada, não apagada); grupo só
  vazio.
- **Situação** de cada linha: **concluída** (% oficial 100), **atrasada** (fim antes de hoje e % < 100) ou **no
  prazo**. Grupo: concluído se todas as atividades descendentes estão; atrasado se alguma está; senão no prazo.
- **Obra concluída ou arquivada** (`DONE`/`ARCHIVED`): cronograma só leitura.

**Cada linha mostra:** código, nome (recuado pelo nível), início, fim, duração, valor (com permissão), % oficial,
"x% informado em dd/mm, aguardando aprovação" (quando houver) e a situação.

**Importar planilha** (só OWNER/ADMIN):
- `.xlsx` (primeira aba) ou `.csv`, lido **no navegador** (exceljs carregado só na hora, como a planilha de e-mails
  de `src/lib/email-broadcast/spreadsheet.ts`). Primeira linha não vazia com os cabeçalhos **código, nome, início,
  fim, valor** (sem diferenciar maiúscula nem acento; valor opcional). Os sinônimos (EDT/WBS, término, custo/orçado…)
  são fechados no plano do 4a a partir de uma exportação de exemplo do sistema atual.
- **Leitura das células do .xlsx pelo `cell.value`, nunca pelo `cell.text`:** numa célula de data o exceljs devolve
  no `.text` o `Date.toString()` no fuso do navegador ("Wed Dec 02 2026 21:00:00 GMT-0300" para 03/12). Um `Date`
  (inclusive o resultado de uma fórmula) vale pelas partes UTC; número continua número; o resto é texto. O leitor de
  e-mails (`xlsxSheets`) não é reaproveitado para isso.
- Datas em texto: `dd/mm/aaaa` (dia e mês com 1 ou 2 dígitos) ou `aaaa-mm-dd`; um `dd/mm/aaaa hh:mm` de outro
  sistema descarta a hora. Ano com 2 dígitos é erro (nunca vira 0026). Fora de 2000 a 2100 é erro.
- Valor em `1.234,56`, `1234,56`, `R$ 1.234`, `1234.56` ou número do Excel. Ponto seguido de exatamente três dígitos
  é separador de milhar ("1.234" = 1234).
- **Código:** segmentos inteiros positivos ("01" vale 1; "01" e "1" são repetidos). Irmãos ordenados pelo **número**
  (1.2 antes de 1.10), nunca pelo texto. Buraco (1 e 3 sem o 2) é aceito e renumerado, e a prévia mostra o código
  novo ao lado do original.
- **Prévia** antes de gravar, com os erros por linha: código repetido ou fora do formato, pai ausente (o "1.2" sem o
  "1"), mais de 4 níveis, atividade sem data, data inválida ou fora da faixa, fim antes do início, valor inválido,
  mais de 500 itens. Data ou valor numa linha que é grupo é ignorado, com aviso. Com erro, não grava nada.
- O servidor **valida tudo de novo** com o mesmo código puro (nunca confia na prévia) e grava numa transação, sob a
  trava da obra (§5): os ids são gerados antes e cada nível vai num `createMany` (no máximo 4), nunca 500 `create` em
  sequência (a transação interativa tem 5 s de limite).
- Só enquanto **nenhum RDO da obra apontou avanço**. Se a obra já tem cronograma sem avanço, a importação o
  **substitui** (confirmação "o cronograma atual será apagado"). A árvore antiga sai inteira: como o `parentId` é
  RESTRICT, o pai é cortado antes (`parentId = null` em todos) e depois tudo é apagado. O ponta a ponta prova isso
  com 4 níveis.

## 2. O avanço no RDO

- Seção nova no editor do RDO, **"Avanço das atividades"**, só quando a obra tem cronograma.
- Linhas: **atividade** (nunca grupo) + **% acumulado** (inteiro, 0 a 100). Até **50 linhas**, cada atividade uma vez
  por RDO. A escolha lista primeiro as atividades no período no dia do RDO ou atrasadas; busca por código ou nome.
- Ao lado de cada linha, o **% oficial anterior** (o do RDO aprovado de data mais recente **antes** do dia deste
  RDO). Informar menos é permitido (correção), com aviso na tela.
- Salva com o resto do RDO: mesma `version`, salvamento automático, cópia no aparelho até o servidor confirmar. Com
  linhas de avanço, o `saveRdo` toma a **trava da obra** (§5) e só então confere as atividades: sem ela, um admin que
  transforma a atividade em grupo enquanto o encarregado salva deixaria o avanço apontando para um grupo (as duas
  conferências passariam, e o FK não pega isso).
- **Linha de avanço que ficou inválida** (a atividade virou grupo, foi apagada ou é de outra obra, típico da cópia no
  aparelho feita enquanto o RDO estava fora do ar): o `saveRdo` recusa com um erro que aponta a linha, e a cópia no
  aparelho continua. Nunca descarta a linha em silêncio. A mensagem é definida no plano do 4b.
- **"Copiar do dia anterior" não copia o avanço** (continua só com mão de obra e equipamentos).
- Quem pode editar o RDO informa o avanço. O RDO **nunca** mostra R$.
- **Aprovação:** o snapshot da aprovação (`status_transitions.snapshot`) passa a levar `progress:
  [{ activityId, code, name, percent }]`, com o código e o nome do dia (como a mão de obra leva o `companyName`), para
  o histórico continuar legível depois de renomear ou mover.
- **PDF de um RDO e PDF do período:** seção "Avanço das atividades" (código atual, nome, %), sem valores.
- RDO apagado (só o nunca enviado) leva as linhas junto.

**% oficial de uma atividade** = o `percent` da linha do **RDO aprovado de data mais recente** que a aponta (0 se
nenhum). Calculado na leitura: um RDO reaberto ou devolvido deixa de contar na hora. **Aguardando aprovação** = há
um RDO `SUBMITTED` de data mais recente que o oficial (ou qualquer um, se nenhum aprovado a aponta) apontando a
atividade; mostra o % e a data dele. Não há empate: o RDO é único por obra e dia (`@@unique([obraId, date])`).

## 3. Curva S e números no Geral

**Onde:** no topo da aba Planejamento, a curva física e, abaixo, a financeira. Gráficos em SVG próprio (como o
`src/components/dashboard/pie-chart.tsx`, sem dependência nova), com "ver em tabela" (os mesmos números por semana;
serve ao leitor de tela e ao celular). Eixo do tempo: do menor início ao **maior entre o maior fim e hoje** (obra
atrasada continua aparecendo), um ponto por semana (segunda a domingo, dia de Brasília; o valor do ponto é o do
domingo, e na semana corrente as séries realizadas param em hoje); por mês se passar de 104 semanas. Linha vertical
em hoje. Sem atividade com datas, a aba mostra só o cronograma, sem curva.

- **Obra concluída ou arquivada** (`DONE`/`ARCHIVED`): o "hoje" da curva para no **maior entre o maior fim e o último
  RDO aprovado**; pagamento posterior entra no último ponto (simétrico ao pagamento anterior ao início, que entra no
  primeiro). Sem isso, o eixo de uma obra encerrada cresceria para sempre. Esse dia **nunca passa de hoje**: numa obra
  encerrada antes do fim planejado (cancelada ou entregue adiantada), o "hoje" da curva é hoje (ajuste do auditor no
  plano do 4c, 04/12/2026).
- **Teto do eixo:** 20 anos (240 pontos mensais). Acima disso a curva não é desenhada e a tela pede para conferir as
  datas (a faixa de 2000 a 2100 já barra um ano digitado errado como 0226, mas não 2026 → 2062).

**Fórmulas** (dia `d` de Brasília; atividade `i` com início `a_i`, fim `b_i`, duração `n_i = b_i − a_i + 1`, valor
`v_i`, % oficial na data `p_i(d)` = o do RDO aprovado de data mais recente ≤ `d`):

- Fração planejada: `f_i(d)` = 0 se `d < a_i`; 1 se `d ≥ b_i`; senão `(d − a_i + 1) / n_i`.
- **Peso:** se **todas** as atividades têm `v_i > 0`, `w_i = v_i / Σv`; senão `w_i = n_i / Σn` (para todas). A tela
  diz qual critério vale ("pesos pelo valor orçado" ou "pesos pela duração").
- **Física, planejado:** `Σ w_i · f_i(d) · 100`. **Física, realizado:** `Σ w_i · p_i(d)`, só até hoje (degraus a cada
  RDO aprovado).
- **Financeira** (só com valor orçado em alguma atividade; atividade sem valor conta zero, e a tela diz quantas estão
  sem valor): **planejado** `Σ v_i · f_i(d)`; **medido** `Σ v_i · p_i(d) / 100`, até hoje; **pago** = soma dos
  `FinanceEntry` `EXPENSE` `SETTLED` da obra (`obraId`) com o dia do pagamento ≤ `d`, até hoje (pagamento antes do
  menor início entra no primeiro ponto).
- **Dia do pagamento:** o `settledAt` tem dois significados. A baixa pelo formulário (`entry-form.tsx`,
  `type="date"`) grava meia-noite UTC do dia escolhido; o "marcar como pago" (`actions/finance.ts`) e a folha gravam
  um instante. Regra: valor **exatamente à meia-noite UTC** vale a data UTC; qualquer outro instante vale o dia de
  Brasília. Sem isso, o pagamento lançado numa segunda pelo formulário cairia no domingo, no ponto da semana anterior.
  Função pura em `src/lib/obras/dates.ts`, com casos no `check:obras` (um "marcar como pago" exatamente às 21:00:00.000
  de Brasília cairia no dia seguinte; aceito).
- % de um grupo: `Σ w_i · p_i / Σ w_i` sobre as atividades descendentes, com os pesos acima.

**No Geral da obra** (só com cronograma), três números novos:
- **Previsto hoje × realizado** (física, `planejado(hoje)` e `realizado(hoje)`).
- **Atividades atrasadas** (quantas).
- **Programação da semana:** atividades com início ≤ domingo e fim ≥ segunda da semana corrente, com o % de cada (até
  30; o resto pelo link da aba Planejamento).

## 4. Permissões (o servidor decide e passa por prop)

| Quem | O que |
|---|---|
| Tela `obras` | vê a aba, o cronograma (datas, %), a curva física e os números do Geral; informa avanço no RDO |
| OWNER/ADMIN (`hasRole(ctx.role, "ADMIN")`) | cria, edita, move, apaga e importa itens |
| OWNER/ADMIN **ou** tela `finance` | vê valor orçado, a curva financeira (planejado e medido) — a regra do valor do contrato da etapa 1 |
| Tela `finance` | vê a linha do **pago** |

Valor sem permissão **não sai do servidor**: a consulta devolve os itens sem `budget` e as curvas sem as séries em R$.

**Aceito:** com pesos pelo valor, quem não vê R$ consegue deduzir a **proporção** do orçamento entre as atividades
(pelo % dos grupos e pela curva física), mas não o valor.

## 5. Dados e isolamento

```prisma
model ObraActivity {
  id             String    @id @default(cuid())
  organizationId String
  obraId         String
  parentId       String?
  position       Int
  name           String
  startDate      DateTime? @db.Date   // só atividade; grupo = null
  endDate        DateTime? @db.Date
  budget         Decimal?  @db.Decimal(14, 2)
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt
  obra     Obra           @relation(fields: [obraId], references: [id], onDelete: Restrict)
  parent   ObraActivity?  @relation("ObraActivityTree", fields: [parentId], references: [id], onDelete: Restrict)
  children ObraActivity[] @relation("ObraActivityTree")
  progress RdoProgress[]
  @@index([organizationId, obraId])
  @@index([organizationId, parentId])
  @@map("obra_activities")
}

model RdoProgress {
  id             String       @id @default(cuid())
  organizationId String
  rdoId          String
  activityId     String
  percent        Int
  rdo      Rdo          @relation(fields: [rdoId], references: [id], onDelete: Cascade)
  activity ObraActivity @relation(fields: [activityId], references: [id], onDelete: Restrict)
  @@unique([rdoId, activityId])
  @@index([organizationId, activityId])
  @@map("rdo_progress")
}
```

- Os dois em `TENANT_MODELS`, com caso no `check:isolation`. Migration em cada PR que os cria (4a e 4b), aplicada
  pelo Eduardo no Supabase antes do merge (README §8, guia 07).
- Todo `parentId` e `activityId` recebido é conferido com `findFirst` pelo `tenantDb` **e** pela obra da URL/do RDO
  (atividade de outra obra ou de outra empresa = recusada). A atividade do avanço tem de ser folha.
- As linhas de avanço gravadas dentro do `saveRdo` (create aninhado) levam o `organizationId` à mão; as leituras
  aninhadas levam `where: { organizationId }` (guia 03).
- **Trava por obra:** toda mutação do cronograma (criar, editar, mover, reordenar, apagar, importar) e o `saveRdo`
  com linhas de avanço tomam `pg_advisory_xact_lock(hashtext('obra_schedule:<org>:<obraId>'))` no começo da
  transação, e **só depois** leem o estado e conferem (o precedente é o `lockTaskBoard` de `src/lib/tasks/board.ts`).
  Fecha as corridas que a conferência sozinha deixa passar: virar grupo × RDO salvando avanço; dois movimentos
  cruzados (A para baixo de B e B para baixo de A ao mesmo tempo) formando um ciclo solto da raiz; o limite de 500; a
  ordem entre irmãos.
- Posição: só ordena (§1); nenhuma ação regrava as posições dos irmãos.

## 6. Entrega em três PRs

Cada um com plano → auditor → código → ponta a ponta + mutações → PR em rascunho → auditor → o Eduardo junta.

- **PR 4a — cronograma:** `ObraActivity` (migration), aba Planejamento com a árvore, edição por OWNER/ADMIN, R$
  conforme a §4, importação com prévia. `check:obras`: códigos pela posição, montagem da árvore, soma dos grupos,
  leitura e validação da planilha.
- **PR 4b — avanço no RDO:** `RdoProgress` (migration), a seção no editor, `saveRdo`, snapshot, % oficial e
  "aguardando" no cronograma, a seção nos dois PDFs, os bloqueios por avanço (apagar, virar grupo, importar; no 4a
  ainda não há avanço, então nada bloqueia). `check:obras`: regra do % oficial (aprovado mais recente; reaberto sai).
- **PR 4c — curva S e Geral:** cálculo puro (`src/lib/obras/scurve.ts`) testado no `check:obras` (fração, pesos,
  pontos semanais/mensais, grupo), os gráficos, a tabela, os três números do Geral, o pago. Sem migration.

**Ponta a ponta** (servidor local, dados só no Postgres local, apagados no fim): atividade de outra obra ou empresa
mandada no RDO ou como pai é recusada; membro sem ADMIN não edita nem importa; membro sem `finance` e sem ADMIN não
recebe R$ (nem no HTML); a prévia da importação aponta os erros e a importação com avanço é recusada; a substituição
apaga uma árvore de 4 níveis; dois movimentos cruzados ao mesmo tempo não formam ciclo; reabrir um RDO aprovado tira
o % da conta; o pago só com `finance`. Os arquivos de teste da planilha são **sintéticos** (repositório público:
nenhum dado de cliente).

**Documentação no mesmo PR:** guia 03 ("94 hoje" passa a 95 no 4a e a 96 no 4b), o texto de Obras em
`src/config/modules.ts` e o guia 04 quando a descrição das funções mudar, guia 06 (`check:obras`), README §7 e §8 (a
migration), contagem do i18n no `CLAUDE.md`.

## 7. Fora desta etapa

- **Linha de base** (etapa 7): sem ela, mudar as datas redesenha o planejado.
- Linha projetada, predecessoras, caminho crítico, Gantt (etapa 7).
- Quantidade e unidade por atividade (decisão 1).
- Solicitação de compra ligada à atividade (etapa 3) e apropriação de custo por atividade (etapa 4).
- Eventos do cronograma na linha do tempo.
- O módulo continua em prévia (`PREVIEW_MODULES_ORG_IDS`). A migração das obras do sistema atual fica para o fim da
  etapa, pela importação de planilha.

## 8. Para o auditor

1. Código derivado da posição (não gravado): a importação usa o código só para montar a árvore.
2. Peso: pelo valor se todas as atividades têm valor; senão pela duração de todas (nunca misturado).
3. "Virar grupo" e mover para baixo de uma atividade com avanço: recusado.
4. Pago pelo `settledAt` no dia de Brasília; só despesas `SETTLED` com `obraId`.
5. Limites: 500 itens por obra, 4 níveis, 50 linhas de avanço por RDO.
6. Importação substitui só cronograma sem nenhum avanço apontado.
7. Item sem filhos e sem datas (grupo vazio ou que perdeu o último filho): existe, fica fora das contas e pede datas.
   Acrescentado na revisão da spec escrita; o desenho aprovado dizia só "datas obrigatórias".

**Parecer do auditor sobre 19f0fa5 (03/12/2026): aprovada com ajustes**, todos incorporados acima. Os 7 pontos foram
aceitos. Os ajustes:
1. trava por obra em toda mutação e no `saveRdo` com avanço (§5, §2);
2. a posição só ordena (§1, §5);
3. o dia do pagamento (§3);
4. as datas da planilha pelo `cell.value`, a faixa de 2000 a 2100 e o teto do eixo (§1, §3);
5. as regras do código na planilha (§1);
6. a importação gravada por nível e a substituição provada com 4 níveis (§1, §6);
7. o fim do eixo de obra encerrada (§3);
8. a linha de avanço inválida recusada com a linha apontada (§2).

Sugestões aceitas: o snapshot com código e nome (§2), a proporção dedutível registrada (§4) e a documentação no mesmo PR
(§6).
