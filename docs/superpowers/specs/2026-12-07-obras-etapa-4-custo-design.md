# Módulo Obras — etapa 4, parte 1 (custo da obra) — design

Data: 07/12/2026. Quarta etapa do roteiro de 8 da [spec da etapa 1](2026-12-01-obras-etapa-1-design.md)
("Orçamento com composições (catálogo de recursos com preço unitário, importação do SINAPI) e o comparativo
**planejado × comprometido × apropriado**, que depende dele"). A etapa 3 está no ar desde 07/12/2026 (#339 a #341).

A etapa 4 foi dividida em duas partes, cada uma com a sua spec. **Esta é a parte 1: o custo da obra** (o
comparativo, com o valor orçado que o cronograma já tem). A parte 2 (catálogo de recursos, composições, SINAPI e o
orçamento da obra) vem depois e só detalha o "previsto" (por insumo e quantidade).

**Nome:** o módulo é **Obras**, e o ERP de referência não é citado em código, i18n, commit ou PR.

**Parecer do auditor (07/12, sobre `5cae918`): APROVADA COM 1 AJUSTE, já incorporado.** O encerrar só corrige a
despesa a pagar se ela ainda tem o valor que a compra lançou (§5). Os 6 pontos da §9 foram aceitos, com as notas
que estão nas seções: a aba exige as telas `obras` e `finance` (§4); o `generatePurchaseOrder` herda a atividade
sem a trava da obra (§1); o registro no guia 04 dos caminhos que apagam lançamento e da despesa feita à mão para
uma compra (§7). Também entraram os nits: o `has_costs` da importação por `activityId in` (§1), a linha sem
recebimento sempre apagada (§5), o aviso do cancelar de compra lançada (§5) e dois casos a mais no ponta a ponta
(§7).

## Como é hoje

- **O previsto existe:** cada atividade do cronograma tem o valor orçado (`ObraActivity.budget`, etapa 2), e o grupo
  soma os filhos. A curva S financeira já mostra planejado × medido × pago.
- **A obra existe nos dois lados do dinheiro:** a compra tem `obraId` (desde o 3b) e o lançamento do Financeiro
  também. Lançar uma compra no Financeiro cria **uma** despesa a pagar com a mesma obra, ligada nos dois sentidos
  (`PurchaseOrder.financeEntryId` e `FinanceEntry.purchaseOrderId`,
  [src/app/actions/purchases.ts](../../../src/app/actions/purchases.ts), `postPurchaseToFinance`).
- **A atividade quase não existe no dinheiro:** só a solicitação de compra aponta uma atividade (etapa 3). A compra e
  o lançamento não têm atividade; a compra gerada de uma solicitação só a conhece pelo vínculo das linhas.
- **O Geral da obra** já mostra recebido, a receber, pago, a pagar e "compras em aberto" (as abertas ainda não
  lançadas, pendentes de aprovação inclusive), sem comparar com o previsto
  ([src/lib/queries/obras.ts](../../../src/lib/queries/obras.ts), `obraLinkNumbers`).
- **Cancelar uma compra recebida em parte** devolve a linha inteira para a solicitação e tira a compra do histórico
  de preços, embora parte do material tenha chegado (anotado no 5b e no 5c para esta etapa).
- **Apagar no Financeiro a despesa de uma compra** deixa a compra apontando para uma despesa que não existe: ela não
  pode ser lançada de novo e o valor some das contas da obra.

## Decisões do Eduardo (07/12/2026)

1. **O comparativo vem primeiro**, com o valor orçado que já existe por atividade. O orçamento com composições e o
   SINAPI ficam para a parte 2 e só detalham o previsto.
2. **Contado pelo dinheiro.** Comprometido = compras aprovadas em diante ainda não lançadas no Financeiro + despesas
   da obra a pagar. Gasto = despesas da obra pagas (o mesmo "pago" da curva S). Entra tudo o que tem a obra no
   Financeiro (mão de obra, serviços, aluguel), e cada real conta uma vez só.
3. **Por obra e por atividade.** A compra criada direto e o lançamento do Financeiro ganham a atividade (opcional); o
   que não tiver atividade fica numa linha "Sem atividade", e o total da obra sempre fecha.
4. **Encerrar com o que chegou.** A compra recebida em parte deixa de ter "cancelar" e ganha "encerrar com o
   recebido": fica fechada pelo que chegou, entra no custo e no histórico de preços, e a linha da solicitação fica
   atendida (o que faltou se pede de novo).
5. **Calculado na hora**, sem tabela de custos: uma atividade por compra e por lançamento. Descartados: um livro de
   custos alimentado a cada evento (guarda a história, mas tem de ficar sincronizado com compras e Financeiro) e a
   atividade por linha da compra com rateio (mais preciso para compras de várias frentes, mas a tela e o rateio ficam
   bem mais complexos).
6. **Desenho aprovado em três partes:** os dois PRs e a atividade (§1 e §7); as contas, a tela e quem vê (§2 a §4); o
   encerrar com o recebido e os testes (§5 e §7).

## 1. A atividade na compra e no lançamento

- **Duas colunas opcionais:** `PurchaseOrder.activityId` e `FinanceEntry.activityId`. Só o id, sem FK, como o
  `obraId` desses dois modelos (a convenção entre módulos; ver §6).
- **Qual atividade vale:** uma **atividade** (item sem filhos) **com datas**, da obra da compra ou do lançamento. A
  mesma regra da solicitação (etapa 3). Atividade de outra obra, de outra empresa, grupo ou item sem datas: `invalid`
  (código `activity`, como na solicitação).
- **Conferida sob a trava da obra** (`lockObraSchedule`, a mesma do cronograma), dentro da transação que grava a
  compra ou o lançamento, para a atividade não virar grupo nem ser apagada entre a conferência e a gravação. No
  `createPurchaseOrder`, a trava da obra vem antes da do código. O `generatePurchaseOrder` herda a atividade da
  solicitação **sem** tomar a trava da obra: a solicitação já prende a atividade (`has_requests`). Se o plano
  preferir tomar, a da obra vem antes da da solicitação.
- **Quem cria lançamento sem atividade:** a folha, o assistente (`assistant/writes.ts`) e as automações
  (`automation/engine.ts`) não gravam atividade; o plano confere os três.
- **Na compra:** o campo "Atividade" aparece logo depois de "Obra", só para quem tem a tela `obras` (como o campo
  Obra). A lista é a das atividades com datas da obra escolhida, pedida ao servidor quando a obra muda (action com a
  tela `obras`). Trocar a obra limpa a atividade. Sem a tela `obras`, o campo não aparece e a edição mantém a
  atividade gravada (o mesmo `editedValue` do campo Obra).
- **Compra gerada de uma solicitação:** herda a atividade da solicitação e não troca. A edição recusa com `invalid`
  a troca de atividade de uma compra com linha de solicitação, como já recusa a troca de obra.
- **Lançar no Financeiro** copia a atividade da compra para a despesa, como já copia a obra.
- **No lançamento do Financeiro:** o campo "Atividade" aparece quando há obra, para quem tem a tela `obras`, com a
  mesma lista. Trocar a obra limpa a atividade; o servidor também a limpa se ela não for da obra nova.
- **No cronograma:** a atividade apontada por uma compra (em qualquer status, cancelada inclusive) ou por um
  lançamento **não vira grupo nem é apagada**, e a importação de planilha **recusa** a obra com compra ou lançamento
  apontando atividade. Código próprio, `has_costs`, com a mensagem "a atividade tem compras ou lançamentos". A ordem
  das conferências: `has_progress`, `has_requests`, `has_costs` (vale a primeira que der). Na importação, a contagem
  é por `activityId in` (os ids das atividades da obra, as que a importação apaga), nunca pelo `obraId` da compra ou
  da despesa: uma despesa que trocou de obra sem limpar a atividade escaparia da contagem.
- **Apagar no Financeiro a despesa de uma compra** limpa, na mesma transação, o `financeEntryId` da compra: ela volta
  a "não lançada", conta de novo como comprometido e pode ser lançada outra vez. Sem isso, o valor sumiria das
  contas (o achado de "Como é hoje").

## 2. As contas do custo

Uma função pura, `obraCost` (em `src/lib/obras/cost.ts`), recebe as atividades da obra, as compras e as despesas já
lidas, e devolve as contas por atividade, por grupo, da linha "Sem atividade" e do total. As contas são em centavos
(inteiros), como a aprovação por valor.

| Coluna | Conta |
|---|---|
| **Previsto** | Atividade: o valor orçado (sem valor, 0). Grupo: a soma dos descendentes. Total: a soma de tudo. "Sem atividade": 0. |
| **Comprometido** | Compras da obra em `APPROVED`, `ORDERED`, `PARTIAL` ou `RECEIVED` **sem** lançamento no Financeiro (`financeEntryId` nulo), pelo `total`; mais as despesas (`EXPENSE`) da obra **a pagar** (`PENDING`). |
| **Gasto** | As despesas (`EXPENSE`) da obra **pagas** (`SETTLED`). |
| **Saldo** | Previsto − comprometido − gasto. Negativo = estourou. |
| **% usado** | (Comprometido + gasto) ÷ previsto, só com previsto > 0 (sem previsto, "—"). Destaque acima de 100%. |

- **Os status que comprometem** ficam numa constante própria, `PURCHASE_COMMITTED_STATUSES`
  ([src/lib/supplies/purchase-status.ts](../../../src/lib/supplies/purchase-status.ts)), com a mesma lista do
  lançamento e do histórico de preços, separada de propósito (cada regra pode mudar sozinha). Rascunho, pendente de
  aprovação e cancelada ficam de fora.
- **Cada real uma vez:** a compra conta enquanto não foi lançada; lançada, sai da conta e passa a valer a despesa.
  Se alguém trocar no Financeiro a obra, a atividade ou o valor da despesa, vale o que está no Financeiro.
- **A atividade de cada valor:** a da compra ou a da despesa. Sem atividade, ou com um id que não é de uma atividade
  da obra (apagada por fora, ou que virou grupo), o valor vai para "Sem atividade". O total da obra sempre é a soma
  das atividades mais "Sem atividade".
- **Diferença para o card "Compras em aberto" do Geral**, que fica como está: ele conta as compras **abertas** ainda
  não lançadas (rascunho e pendentes inclusive, recebidas não); o comprometido conta as **aprovadas em diante**
  ainda não lançadas (recebidas inclusive, rascunho e pendentes não). As duas perguntas são diferentes ("o que falta
  andar" × "o que já devo").
- **Receitas da obra** (o que o cliente paga) ficam de fora: entram com os contratos, na etapa 5.
- **Leitura:** as atividades da obra, as compras da obra nos status acima e as despesas da obra, pelo `tenantDb`,
  com `obraId`. Nada de `select` aninhado to-one entre os modelos: cada um é lido à parte (guia 03).

## 3. A aba Custos e o Geral

**Aba nova "Custos" na ficha da obra**, depois de Planejamento:
- A árvore do cronograma (os mesmos códigos e nomes da aba Planejamento), com as cinco colunas da §2. Grupos com o
  total dos filhos; atividade sem datas aparece com o valor dela.
- Embaixo, a linha **"Sem atividade"** e a linha do **total**.
- **Clicar numa linha** (atividade ou "Sem atividade") abre o que a compõe:
  - as despesas: descrição, vencimento, valor e situação (a pagar ou paga), com link para o lançamento;
  - as compras ainda não lançadas: código, fornecedor, status e total, com link para a compra só para quem tem a
    tela `supplies` (sem ela, a linha aparece sem link).
- Obra sem cronograma: só "Sem atividade" e o total, com o aviso de que o previsto vem do cronograma.
- Obra concluída ou arquivada: a aba continua igual (ela só lê).
- Sem gráfico: a curva S financeira da aba Planejamento já mostra a linha do tempo.

**No Geral da obra**, um card **"Custo"**: "R$ X de R$ Y previstos (Z%)", com X = comprometido + gasto e Y =
previsto. Sem previsto, só "R$ X". Os cards de hoje ficam.

## 4. Quem vê

| Quem | O que |
|---|---|
| Telas `obras` (a página da obra) **e** `finance` (módulo Financeiro ativo) | a aba Custos, o card Custo do Geral e as listas da §3 |
| Tela `obras` | o campo Atividade na compra e no lançamento (§1) |
| Tela `supplies` | o link para a compra nas listas da aba Custos |

- É a regra do "pago" da etapa 2: o gasto mora no Financeiro. O dono e os administradores veem. Sem o módulo
  Financeiro, a aba e o card não aparecem.
- **Valor sem permissão não sai do servidor:** sem a tela `finance`, a página não lê as contas e não monta a aba
  (a consulta nem roda).
- As listas mostram a quem tem a tela `finance` o código, o fornecedor, o status e o total das compras não
  lançadas da obra, **sem as linhas nem o preço unitário**: é o que ele já vê no Financeiro quando a compra é lançada
  ("Compra OC … — fornecedor").

## 5. Encerrar com o recebido

- **Só a compra `PARTIAL`** (recebida em parte). Nela, "Cancelar" some e entra **"Encerrar com o recebido"**, com
  motivo obrigatório (3 a 1000 caracteres, como o "devolver" da aprovação) e confirmação. Quem pode: quem tem a tela
  `supplies`, a mesma regra do cancelar.
- **`PURCHASE_CANCELABLE_STATUSES`** passa a ser uma lista própria, as abertas **menos** `PARTIAL`. A action de
  cancelar recusa `PARTIAL` com `state`.
- **Numa transação**, pelo `transition()` (`PARTIAL → RECEIVED`, com a versão vista, o motivo na nota e, no
  `snapshot`, as linhas de antes: id, quantidade pedida, recebida, preço):
  - a linha **sem nada recebido** perde o vínculo com a solicitação (`requestItemId` nulo, como no cancelar) e é
    **apagada**, nunca deixada com quantidade 0: uma linha `RECEIVED` com preço acima de 0 e quantidade 0 entraria
    no histórico de preços (5c) como preço pago;
  - a linha **com recebimento** fica com `quantity = receivedQty` e `total = receivedQty × unitPrice`
    (arredondado a centavos); o vínculo com a solicitação fica (a linha da solicitação fica atendida);
  - o `total` da compra vira a soma das linhas, e o `receivedAt` é gravado.
- **No Financeiro**, na mesma transação:
  - compra **não lançada**: nada (o lançamento, depois, usa o total novo);
  - lançada: o `financeEntryId` e o total antigo são lidos **dentro** da transação, depois do `transition()`. A
    despesa só é corrigida se ainda está a pagar **e** com o valor que a compra lançou: `updateMany` com
    `{ id, organizationId, status: "PENDING", amount: totalAntigo }` e `data: { amount: totalNovo }` (o Prisma cru
    com a empresa explícita, como o `postPurchaseToFinance`);
  - `count` 0 quer dizer que a despesa foi paga ou que alguém mudou o valor dela no Financeiro (frete, desconto): a
    despesa não muda, e a resposta avisa ("a despesa foi paga ou alterada no Financeiro; acerte a diferença lá"). O
    mesmo aviso cobre a corrida com o "marcar como paga", que não tem trava com o encerrar. Vale o §2: o que está no
    Financeiro manda.
- **O estoque não muda:** o que chegou já entrou no recebimento.
- **Cancelar uma compra já lançada** (aprovada ou pedida, com despesa no Financeiro) deixa a despesa a pagar, e ela
  segue no comprometido (vale o Financeiro). Isso já acontece hoje; no 6a, o cancelar passa a avisar "a despesa
  continua no Financeiro".
- **Depois:** a compra entra no custo (§2) e no histórico de preços (etapa 3) pelo que chegou. O aviso do sino é o
  mesmo do cancelar.
- **Conta pura** em `src/lib/supplies/close-partial.ts` (as linhas que ficam, as que saem, os totais), testada no
  `check:obras`.

## 6. Dados e isolamento

```prisma
// PurchaseOrder ganha:
//   activityId String?   // só o id, sem FK (como o obraId)
//   @@index([organizationId, activityId])

// FinanceEntry ganha:
//   activityId String?   // só o id, sem FK (como o obraId)
//   @@index([organizationId, activityId])
```

- **As compras que já existem:** a migration preenche o `activityId` da compra que tem linha ligada a uma
  solicitação com atividade (a atividade da solicitação, sempre uma só por compra), e o da despesa já lançada dessas
  compras (pelo `purchaseOrderId`, se a despesa ainda é da mesma obra). As outras ficam sem atividade. O plano traz
  o SQL e uma conferência antes (quantas compras e despesas serão preenchidas) e depois.
- **Sem FK** nas duas colunas, como o `obraId` da compra e do lançamento: a convenção entre módulos. A guarda é a
  conferência sob a trava da obra (§1) e o `has_costs` no cronograma; a segunda rede é a leitura, que manda para
  "Sem atividade" um id que não seja de atividade da obra (§2). O índice serve ao `has_costs`.
- As conferências da atividade e o `has_costs` leem pelo `tenantDb` (ou com o `organizationId` à mão dentro da
  transação), sempre com a empresa.
- Apagar a despesa de uma compra (§1) limpa o `financeEntryId` da compra com `updateMany` filtrado pela empresa e
  pelo `financeEntryId`, na mesma transação do apagar.
- Nenhuma tabela nova: nada entra em `TENANT_MODELS`. O `check:isolation` não muda, a menos que o plano encontre uma
  leitura nova fora do `tenantDb`.
- Nenhuma rota nova em `src/app/api/` (o guia 05 não muda).

## 7. Entrega em dois PRs

Cada um com plano → auditor → código → ponta a ponta + mutações → PR em rascunho → auditor → o Eduardo junta.
Numeração seguindo a etapa 3 (5a–5c).

- **PR 6a — a atividade e o encerrar:**
  - migration: as duas colunas, os dois índices e o preenchimento das compras geradas de solicitação (§6);
  - o campo Atividade na compra e no lançamento, a herança da solicitação, a cópia ao lançar, a conferência sob a
    trava da obra e o `has_costs` no cronograma e na importação;
  - apagar a despesa de uma compra limpa o vínculo;
  - "Encerrar com o recebido", a lista própria do cancelar e o aviso do cancelar de compra lançada;
  - `check:obras`: a conta do encerrar (as linhas que ficam e as que saem, os totais) e a lista do cancelar.
  - Vem primeiro porque o comparativo por atividade depende do campo, e o encerrar acerta o custo da compra parcial.
- **PR 6b — o comparativo:**
  - migration: nenhuma;
  - `obraCost` e a consulta, a aba Custos com as listas e o card do Geral;
  - `check:obras`: as contas (cada real uma vez, antes e depois de lançar; os status que entram e os que ficam de
    fora; "Sem atividade", inclusive o id que não é de atividade da obra; a soma dos grupos; o saldo negativo; o % sem
    previsto).

**Ponta a ponta** (servidor local, dados só no Postgres local, apagados no fim):
- a compra com atividade de outra obra, de outra empresa, um grupo ou um item sem datas é recusada; o lançamento
  também;
- a compra gerada de uma solicitação herda a atividade e não a troca; lançar copia a atividade;
- trocar a obra do lançamento limpa a atividade;
- a atividade com compra ou lançamento não se apaga, não vira grupo e não deixa importar (`has_costs`);
- apagar a despesa de uma compra devolve a compra a "não lançada", e ela pode ser lançada de novo;
- encerrar com o recebido nos quatro casos do Financeiro (não lançada; a pagar com o valor lançado, corrigida; a
  pagar com o valor alterado à mão, mantida e avisada; paga, mantida e avisada), com a linha sem recebimento apagada
  e devolvida à solicitação; cancelar uma `PARTIAL` é recusado; dois encerrando ao mesmo tempo → um só; encerrar e
  receber ao mesmo tempo → um só (os dois condicionam pela versão);
- cancelar uma compra lançada avisa que a despesa continua no Financeiro;
- a aba Custos: as contas de uma obra com compras e despesas em todos os casos; quem não tem a tela `finance` não
  vê a aba nem o card (nem no HTML); o link da compra só com a tela `supplies`;
- a aba e o card de outra empresa nunca mostram nada desta.

**Documentação no mesmo PR:**
- guia 03 (as duas colunas e a convenção sem FK; a conferência sob a trava da obra);
- guia 04 (Obras: a aba Custos e quem vê; Suprimentos: a atividade na compra e o encerrar; Financeiro: a atividade
  no lançamento, **todo caminho novo que apagar lançamento limpa o vínculo da compra**, e uma despesa feita à mão
  para uma compra não lançada conta duas vezes: a compra se lança pelo botão);
- guia 06 (o que o `check:obras` cobre);
- README §7 e §8 (a migration do 6a);
- o texto de Obras e de Suprimentos em `modules.ts`;
- a contagem do i18n no `CLAUDE.md`.

## 8. Fora desta parte

- **Orçamento com composições**, catálogo de recursos, SINAPI e o previsto por insumo e quantidade: a parte 2 da
  etapa 4, com spec própria.
- Comprometido e gasto por **quantidade** (estoque por obra, saída do almoxarifado para a obra).
- Atividade por linha da compra e rateio da despesa entre atividades.
- Receitas da obra no comparativo (etapa 5, com os contratos).
- Um painel com o custo de todas as obras (etapa 5, painel de indicadores).
- A história do comprometido (como estava numa data passada).
- O mesmo acerto do "apagar a despesa" para a folha de pagamento (`PayrollItem.financeEntryId`): fica anotado.

## 9. Para o auditor

1. **Sem FK** nas duas colunas novas, pela convenção entre módulos. A guarda é a trava da obra na gravação e o
   `has_costs`; a leitura manda o id órfão para "Sem atividade". Alternativa: FK `Restrict` como a do
   `requestItemId` (a exceção da etapa 3).
2. **A trava da obra** passa a ser tomada também pela compra e pelo lançamento quando gravam atividade (só nesse
   caso). A ordem das travas continua: obra, depois solicitação, depois código.
3. **Comprometido inclui a compra recebida e não lançada** (já devo), e não inclui a pendente de aprovação (ainda
   não decidida). O card "Compras em aberto" do Geral segue com a outra pergunta (§2).
4. **Encerrar corrige a despesa a pagar** da compra para o total novo só se ela ainda tem o valor que a compra
   lançou (ajuste do auditor); a paga ou a alterada no Financeiro não muda, com aviso.
5. **Apagar a despesa de uma compra limpa o vínculo** (mudança no Financeiro, fora de Obras), para o valor não
   sumir e a compra poder ser lançada de novo.
6. **Quem tem só a tela `finance`** vê, nas listas da aba Custos, o código, o fornecedor e o total das compras não
   lançadas da obra (§4).
