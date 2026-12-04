# Módulo Obras — etapa 3 (suprimentos da obra) — design

Data: 04/12/2026. Terceira etapa do roteiro de 8 da [spec da etapa 1](2026-12-01-obras-etapa-1-design.md)
("Suprimentos da obra: solicitação ligada à obra e à atividade; aprovação de compra por valor (até X o gestor, acima a
diretoria), configurável por empresa; ordem de execução = compra aprovada; histórico de preços"). A etapa 2 está no ar
desde 04/12/2026 (#336 a #338).

**Nome:** o módulo é **Obras**, e o ERP de referência não é citado em código, i18n, commit ou PR.

## Como é hoje

- A compra (`PurchaseOrder`, Suprimentos) tem linhas, fornecedor, almoxarifado, obra (desde o 3b), recebimento no
  estoque e lançamento no Financeiro. O ciclo é `DRAFT → APPROVED → ORDERED → PARTIAL/RECEIVED`, mais `CANCELED`
  ([src/app/actions/purchases.ts](../../../src/app/actions/purchases.ts)).
- **Qualquer membro com a tela `supplies` aprova qualquer compra**, de qualquer valor, direto do rascunho
  (`setPurchaseOrderStatus(id, "approve")`), sem versão: a compra pode mudar entre a tela abrir e o clique.
- Não há solicitação: o rascunho faz esse papel, e o encarregado pede por fora.
- Não há histórico de preços: só o `lastCost` do item, regravado a cada recebimento.
- Não há tabela de configuração por empresa.
- Em produção, só a Vannuchi Engenharia tem compras: 3, todas recebidas, nenhuma em aberto (consulta de 04/12/2026,
  só os números).

## Decisões do Eduardo (04/12/2026)

1. **Sem concorrência nesta etapa.** Cada compra tem um fornecedor. A cotação com vários fornecedores vira uma etapa
   própria mais adiante; o histórico de preços já ajuda a comparar.
2. **Quem pede é quem tem a tela `obras`.** O encarregado cria a solicitação pela ficha da obra (aba nova
   **Compras**), sem precisar ver Suprimentos. Quem tem a tela `supplies` transforma a solicitação em compra.
3. **Aprovadores escolhidos por empresa.** O dono ou um administrador define o limite X e escolhe, entre os
   membros, os **gestores** (aprovam até X) e a **diretoria** (aprova qualquer valor). O dono é sempre diretoria. Sem
   configuração, aprovam o dono e os administradores.
4. **Uma solicitação, uma ou mais compras.** Cada linha da solicitação vai para uma compra só; as linhas que sobram
   podem ir para outra compra, de outro fornecedor.
5. **Acima de X, duas aprovações em sequência:** um gestor e depois a diretoria. A diretoria aprovando primeiro vale
   pelas duas.
6. **Quem criou a compra pode aprová-la**, se estiver na lista (empresa pequena: o dono compra e aprova).
7. **Abordagem 1:** tabelas próprias para a solicitação; dois status novos na compra; uma tabela de configuração;
   as mudanças de status pelo `transition()` do RDO; o histórico de preços calculado das compras, sem tabela.
   Descartadas: a solicitação como uma compra num status "solicitada" (não comporta a divisão entre fornecedores e
   mistura a tela `obras` com a tabela de Suprimentos) e aprovações em N níveis genéricos (o pedido é de dois; dá
   para evoluir a partir desta).
8. **"Encerrada" aprovada** (repassada pelo auditor, depois da spec escrita): quem tem `supplies` encerra a solicitação,
   com motivo, quando parte das linhas foi comprada; as linhas que sobram deixam de ser oferecidas; a tela mostra
   "Encerrada (N de M linhas compradas)".

## 1. A solicitação

**Onde.** Aba **Compras** na ficha da obra (`?tab=compras`, depois de **Ocorrências**), para quem tem a tela `obras`,
só quando a empresa tem Suprimentos instalado: a página resolve `hasModule(ctx.modules, "supplies")` e passa por prop
(regra 2 do CLAUDE.md). Criar e editar em páginas próprias, pensadas para o celular:
`/app/obras/[id]/solicitacoes/nova` e `/app/obras/[id]/solicitacoes/[requestId]`, cada uma com `guardArea(ctx,
"obras")` e a conferência do módulo Suprimentos.

**Campos:**
- **descrição** (obrigatória, até 200 caracteres);
- **atividade** (opcional): uma atividade com datas da obra, nunca um grupo nem item sem datas, conferida no servidor
  como no avanço do RDO (`findFirst` pelo `tenantDb` e pela obra da URL), **sob a trava da obra**: criar e editar com
  `activityId` tomam `lockObraSchedule(obra)` antes de conferir a atividade, como o `saveRdo`. Sem isso, a atividade
  poderia virar grupo ou ser apagada entre a conferência e a gravação, e o bloqueio da §5 não protegeria nada;
- **"preciso até"** (data opcional, `@db.Date`): de hoje em diante no dia de Brasília, conferido **só quando a data
  muda** (uma solicitação antiga continua salvando sem trocar a data);
- **observações** (até 1000);
- **linhas**, de 1 a 50: descrição (obrigatória, até 200), quantidade (> 0, até 3 casas) e unidade (texto, até 20).

O encarregado **não vê o catálogo nem preços**: a linha é texto livre. Quem compra liga cada linha ao item do
catálogo ao gerar a compra (§2), e é isso que alimenta o histórico de preços (§4). A solicitação **nunca tem R$**.

**Número:** "0001/26" por empresa e ano de Brasília, como a obra (`nextObraCode`: o maior do ano + 1), com
`@@unique([organizationId, code])` e uma nova tentativa no P2002, como na criação da obra.

**Situação.** Gravada: `OPEN`, `REFUSED`, `CLOSED` ou `CANCELED`. Mostrada, para `OPEN`, a partir das linhas (calculada
na leitura, como o % do cronograma: cancelar uma compra acerta tudo sozinho):
- **Aberta:** nenhuma linha numa compra;
- **Em compra:** parte das linhas numa compra não cancelada;
- **Atendida:** todas as linhas em compras não canceladas.

As demais:
- **Recusada** (`REFUSED`): quem tem `supplies`, com motivo, enquanto nenhuma linha está numa compra;
- **Encerrada** (`CLOSED`): quem tem `supplies`, com motivo, quando parte das linhas já foi comprada e o resto não
  será; as linhas fora de compra deixam de ser oferecidas. Mostra "Encerrada (N de M linhas compradas)";
- **Cancelada** (`CANCELED`): o autor ou OWNER/ADMIN, enquanto nenhuma linha está numa compra.

`REFUSED`, `CLOSED` e `CANCELED` são finais: não reabrem. Para pedir de novo, cria-se outra solicitação.

Editar: o autor ou OWNER/ADMIN, enquanto `OPEN` e sem nenhuma linha numa compra, com a versão vista (`conflict` quando
outra pessoa salvou antes, como o RDO). Toda mudança de situação passa pelo `transition()` (§5), com o motivo na
`StatusTransition`.

**Trava da solicitação em toda mudança nela.** Editar, cancelar, recusar, encerrar e "Gerar compra" (§2) tomam
`pg_advisory_xact_lock(hashtext('purchase_request:<org>:<id>'))` no começo da transação e **só depois** leem a
solicitação e conferem a situação e "nenhuma linha numa compra". Sem isso, o autor cancelaria enquanto o comprador gera
a compra, e ficaria uma solicitação `CANCELED` com linhas compradas. **Ordem fixa das travas:** quando as duas são
necessárias (editar com atividade), a trava da obra vem **sempre antes** da trava da solicitação, para nunca haver
espera cruzada.

**Avisos no sino** (tipos novos, sem migration: `Notification.type` é texto):
- solicitação nova → quem tem a tela `supplies` (resolvido por membro com a mesma regra do `canUseScreen`), menos o
  autor;
- atendida (a compra que fecha a última linha), recusada ou encerrada → o autor.

## 2. Da solicitação à compra

- Suprimentos ganha **Solicitações** no menu (`/app/supplies/requests` e `/app/supplies/requests/[id]`, com
  `guardArea(ctx, "supplies")`): lista com filtro por situação e por obra, mais novas primeiro, 50 por página. A obra e a
  atividade só aparecem para quem também tem a tela `obras` (a regra do 3b).
- Na solicitação, quem tem `supplies` marca as linhas e clica **"Gerar compra"**, escolhendo o fornecedor (opcional,
  como hoje). A compra nasce em `DRAFT` com:
  - a obra da solicitação, copiada pelo servidor (nunca vinda do cliente);
  - uma linha por linha marcada: descrição e quantidade copiadas, preço 0, e `requestItemId` apontando para a linha
    da solicitação;
  - quem compra completa preços, liga cada linha ao item do catálogo e edita como qualquer rascunho.
- **Uma linha da solicitação vai para uma compra só:** `PurchaseOrderItem.requestItemId` é `@unique`. "Gerar compra"
  roda numa transação que toma a trava da solicitação (§1) e **só depois** confere que ela está `OPEN` e que as linhas
  marcadas estão livres; duas pessoas ao mesmo tempo → uma ganha, a outra recebe `conflict`. O índice único é a
  segunda rede.
- **O vínculo sobrevive à edição da compra.** Hoje a edição troca as linhas inteiras (`deleteMany` + `createMany`), o
  que apagaria o `requestItemId` justamente no passo seguinte a "Gerar compra" (preencher os preços): a solicitação
  voltaria a "Aberta", e as mesmas linhas poderiam ser compradas de novo. Por isso:
  - o cliente manda o **id da linha existente da compra**, nunca o `requestItemId`;
  - o servidor copia o `requestItemId` da linha antiga **com o mesmo id e da mesma compra**; um id de outra compra ou
    inexistente conta como linha nova;
  - linha nova nunca ganha vínculo pela edição;
  - linha removida devolve a linha da solicitação (o vínculo some com ela).
- **A compra devolve as linhas:**
  - cancelada: o `cancel` zera o `requestItemId` das linhas dela, na mesma transação;
  - apagada (rascunho ou cancelada): as linhas saem em cascata, e o vínculo vai junto.
  A solicitação volta a "Aberta" ou "Em compra" sozinha (é calculada).
- Uma linha de compra **sem** `requestItemId` (compra criada direto) continua como hoje.
- A "ordem de execução" da referência é a **compra aprovada** (`APPROVED` em diante). Nenhuma entidade nova.
- Na aba Compras da obra, para quem tem a tela `obras`:
  - as solicitações da obra, com a situação;
  - as compras da obra (de solicitação ou criadas direto com a obra), com código, fornecedor, situação e data
    prevista;
  - o **total** de cada compra só para quem tem `supplies` ou é OWNER/ADMIN; para os demais, o campo nem sai do
    servidor (a consulta tira antes de devolver, como o valor orçado da etapa 2).

## 3. A aprovação por valor

**Configuração** (`PurchaseApprovalPolicy`, uma por empresa; tela `/app/supplies/approvals` com `guardArea(ctx,
"supplies")`). Todos com `supplies` veem quem aprova; só OWNER/ADMIN editam (`forbidden` para os demais):
- **limite X** (R$, maior que 0);
- **gestores**: membros escolhidos (até 20);
- **diretoria**: membros escolhidos (até 20). O dono (OWNER) é sempre diretoria, esteja ou não na lista.

A tela só oferece **membros que têm a tela `supplies`** (OWNER e ADMIN sempre têm), e cada id recebido é conferido
contra eles na gravação. Na leitura, quem saiu da empresa **ou perdeu a tela `supplies`** é ignorado: senão um gestor
listado receberia o aviso e não conseguiria abrir a compra. Sem configuração gravada, aprovam OWNER e ADMIN, qualquer
valor, numa aprovação só.

**Status novos da compra:** `PENDING_MANAGER` ("Aguardando gestor") e `PENDING_DIRECTOR` ("Aguardando diretoria").
Com eles, o caminho é:

| Ação | De | Para | Quem |
|---|---|---|---|
| Enviar para aprovação | `DRAFT` | `PENDING_MANAGER` | tela `supplies`; ao menos uma linha; com a versão vista |
| Aprovar | `PENDING_MANAGER` | `APPROVED` se total ≤ X, senão `PENDING_DIRECTOR` | gestor |
| Aprovar | `PENDING_MANAGER` ou `PENDING_DIRECTOR` | `APPROVED` | diretoria |
| Devolver (com motivo) | `PENDING_MANAGER` ou `PENDING_DIRECTOR` | `DRAFT` | quem pode aprovar aquele passo |
| Pedir ao fornecedor | `APPROVED` | `ORDERED` | tela `supplies` (como hoje) |
| Cancelar | `DRAFT`, os dois pendentes, `APPROVED`, `ORDERED`, `PARTIAL` | `CANCELED` | tela `supplies` (como hoje) |

Sem configuração, "gestor" e "diretoria" são OWNER e ADMIN, e aprovar em `PENDING_MANAGER` leva direto a `APPROVED`.

A regra de quem pode aprovar é **uma função pura** (`src/lib/supplies/approval.ts`): recebe a configuração (ou
nenhuma), o papel e o id de quem age, a lista de membros, o status e o total, e devolve se pode aprovar e para onde
vai. Tanto a tela (o botão só aparece para quem pode) quanto a action usam essa função; o servidor confere de novo.

Regras:
- Vale para **todas as compras da empresa**, com ou sem obra.
- Quem aprova também precisa da tela `supplies` (para abrir a compra). OWNER e ADMIN sempre têm.
- O limite é conferido **em cada aprovação**, contra o total gravado e com a configuração daquele momento.
- Aprovar e devolver levam a **versão** que a pessoa viu (`PurchaseOrder.version`, nova): a compra mudou → `conflict`.
  Nunca há aprovação dupla (`transition()`, §5).
- Editar continua só em `DRAFT`. Para mudar qualquer coisa numa compra pendente, ela é devolvida ao rascunho e as
  aprovações recomeçam.
- **`version + 1` em toda mudança da compra, e cada mudança condicionada a ela.** Hoje três funções leem e gravam
  separadas, sem transação:
  - `updatePurchaseOrder` confere `DRAFT` num `findFirst` e depois troca linhas e cabeçalho sem condição: uma edição
    que corre junto com "aprovar" troca as linhas de uma compra **já aprovada**;
  - `receivePurchaseOrder` lê o `receivedQty`, soma e grava: dois recebimentos ao mesmo tempo dão entrada duas vezes
    no estoque;
  - `postPurchaseToFinance` confere o `financeEntryId` fora da transação: dois cliques podem criar dois lançamentos.
  No 5a, as três passam a rodar numa transação que começa por um `updateMany` condicional (`{ id, organizationId,
  status, version }`, com `version + 1`); `count` 0 → `conflict` (ou `state`, se o status não é o esperado), e só
  depois trocam as linhas, dão entrada no estoque ou criam o lançamento. O cliente manda a versão que viu. O
  recebimento e o lançamento já tinham o problema antes desta etapa; o 5a mexe nas mesmas funções, então fecha junto.
- O `approvedAt`/`approvedById` da compra é o da aprovação final. Cada passo fica na `StatusTransition` (quem aprovou
  como gestor, quem como diretoria, quando), mostrada na compra.
- O "Aprovar" direto do rascunho deixa de existir. Rascunhos antigos seguem o caminho novo; compras já aprovadas em
  diante não mudam.
- "Lançar no Financeiro" e "Receber" continuam só de `APPROVED` em diante, como hoje.
- **Os dois status novos contam como compra em aberto.** Hoje há 5 listas literais de "abertas"; elas viram **uma
  constante única**, `PURCHASE_OPEN_STATUSES`, ao lado de `PURCHASE_STATUSES` (que ganha os dois), usada por todos:
  - `supply-indicators.ts` (o "compras em aberto" de Suprimentos);
  - `queries/obras.ts` (o "a pagar" das compras fora do Financeiro, no Geral da obra);
  - `assistant/tools.ts` (a IA);
  - `queries/mcp/plataforma.ts` (a contagem de abertas do resumo do MCP);
  - o servidor MCP (`mcp/tools/suprimentos.ts` e as consultas dele), que também aceita os dois no filtro.
  Também mudam o `purchase-detail.tsx` (`canCancel` inclui os dois pendentes; `canReceive` e `canPost` continuam de
  `APPROVED` em diante), o filtro da lista (`PURCHASE_STATUSES`), os rótulos em `purchase-status.ts` e a i18n.
- O `ADD VALUE` põe os dois valores no fim do enum. Nada ordena nem compara compras por status (conferido em
  04/12/2026: o único `orderBy` por status é o das obras, outro enum; o MCP só agrupa), então a posição não importa.

**Avisos no sino:**
- enviada → gestores (ou, sem configuração, OWNER e ADMIN);
- passou para `PENDING_DIRECTOR` → diretoria;
- aprovada ou devolvida → quem enviou.
Sempre menos quem agiu.

## 4. Histórico de preços e números da obra

**Histórico de preços**, sem tabela, calculado das linhas de compra **ligadas a um item do catálogo** (`itemId`), só de
compras `APPROVED`, `ORDERED`, `PARTIAL` ou `RECEIVED`. Rascunho, pendente e cancelada ficam de fora: preço que não foi
aprovado não é preço praticado.
- **Tela** `/app/supplies/prices` (`guardArea(ctx, "supplies")`): escolher um item → cada preço pago (data da
  aprovação, fornecedor, código da compra, quantidade e preço unitário), do mais novo ao mais velho, até 200, com o
  último, o menor e o maior do período. Filtros por período e fornecedor. A obra aparece só para quem tem a tela
  `obras`.
- **No formulário da compra:** ao escolher o item de uma linha, aparecem embaixo os 3 últimos preços pagos (data,
  fornecedor, preço).
- Quem vê: a tela `supplies`, que já vê preços.
- Índice novo `purchase_order_items(organizationId, itemId)`. As leituras aninhadas da compra levam
  `where: { organizationId }` (guia 03).

**Geral da obra:** o número de **solicitações abertas** (gravadas `OPEN` e não atendidas), para quem tem a tela `obras`,
com a empresa tendo Suprimentos.

Se Suprimentos for desinstalado (`DORMANT`), a aba Compras e o número somem, e os dados ficam.

## 5. Dados e isolamento

```prisma
enum PurchaseOrderStatus {
  DRAFT
  PENDING_MANAGER   // novo
  PENDING_DIRECTOR  // novo
  APPROVED
  ORDERED
  PARTIAL
  RECEIVED
  CANCELED
}

// PurchaseOrder ganha:
//   version Int @default(0)   // +1 em toda edição e mudança de status

model PurchaseApprovalPolicy {
  id             String   @id @default(cuid())
  organizationId String   @unique
  limit          Decimal  @db.Decimal(14, 2)
  /// userIds; conferidos contra os membros na gravação e na leitura.
  managerIds     String[] @default([])
  directorIds    String[] @default([])
  updatedById    String?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  @@map("purchase_approval_policies")
}

enum PurchaseRequestStatus {
  OPEN
  REFUSED
  CLOSED
  CANCELED
}

model PurchaseRequest {
  id             String                @id @default(cuid())
  organizationId String
  obraId         String
  activityId     String?
  code           String
  title          String
  neededBy       DateTime?             @db.Date
  notes          String?
  status         PurchaseRequestStatus @default(OPEN)
  version        Int                   @default(0)
  createdById    String?
  createdAt      DateTime              @default(now())
  updatedAt      DateTime              @updatedAt
  obra     Obra                  @relation(fields: [obraId], references: [id], onDelete: Restrict)
  activity ObraActivity?         @relation(fields: [activityId], references: [id], onDelete: Restrict)
  items    PurchaseRequestItem[]
  @@unique([organizationId, code])
  @@index([organizationId, obraId])
  @@index([organizationId, status])
  @@map("purchase_requests")
}

model PurchaseRequestItem {
  id             String  @id @default(cuid())
  organizationId String
  requestId      String
  position       Int
  description    String
  quantity       Decimal @db.Decimal(14, 3)
  unit           String?
  request  PurchaseRequest    @relation(fields: [requestId], references: [id], onDelete: Cascade)
  purchase PurchaseOrderItem?
  @@index([organizationId, requestId])
  @@map("purchase_request_items")
}

// PurchaseOrderItem ganha:
//   requestItemId String? @unique
//   requestItem   PurchaseRequestItem? @relation(fields: [requestItemId], references: [id], onDelete: Restrict)
//   @@index([organizationId, itemId])   (5c)
```

- `PurchaseApprovalPolicy`, `PurchaseRequest` e `PurchaseRequestItem` em `TENANT_MODELS`, com caso no
  `check:isolation`. A política tem uma linha por empresa: `findFirst` + `create`/`updateMany` (nunca `upsert`), com o
  P2002 da corrida da primeira gravação respondido como `conflict`.
- **Atividade apontada por solicitação** (qualquer situação, cancelada inclusive) não vira grupo nem é apagada, como
  a atividade com avanço da etapa 2, e a importação de planilha recusa a obra com solicitação apontando atividade. A
  conferência roda nas mesmas actions do cronograma, sob a mesma trava da obra, mas com **código próprio,
  `has_requests`**, e mensagem própria ("a atividade tem solicitações de compra"), para não dizer ao administrador que
  há avanço em RDO quando não há. Quando há as duas causas, vale a primeira conferida (`has_progress`). O FK é
  `Restrict` como segunda rede. Isso guarda a ligação para a apropriação por atividade da etapa 4.
- **Exceção à convenção "só o id, sem FK" entre módulos** (o `obraId` do `FinanceEntry` e da `PurchaseOrder` não tem
  FK): o `PurchaseOrderItem.requestItemId`, de Suprimentos para a tabela da solicitação, tem FK e `@unique`, porque a
  regra "uma linha da solicitação numa compra só" depende do banco. O `PurchaseRequest.obraId` e o `activityId` têm FK
  porque a solicitação é da obra (como o RDO).
- As linhas criadas dentro de uma transação (solicitação, compra gerada) levam o `organizationId` à mão; as leituras
  aninhadas levam `where: { organizationId }` (guia 03).
- **`transition()`** ([src/lib/status/transition.ts](../../../src/lib/status/transition.ts)) passa a aceitar
  `PurchaseOrder` e `PurchaseRequest`, além de `Rdo`: o mesmo `updateMany` condicional (status de origem e versão),
  `version + 1` e a `StatusTransition`. O `setPurchaseOrderStatus` atual vira `move` por ele.
- `ALTER TYPE ... ADD VALUE` roda dentro do `BEGIN/COMMIT` do SQL Editor (Postgres 12 em diante), desde que o valor
  novo não seja usado na mesma transação. A migration do 5a só acrescenta os valores, a coluna e a tabela. A
  conferência depois do `COMMIT` inclui `SELECT enum_range(NULL::"PurchaseOrderStatus");`.

## 6. Entrega em três PRs

Cada um com plano → auditor → código → ponta a ponta + mutações → PR em rascunho → auditor → o Eduardo junta.
Numeração seguindo a etapa 2 (4a–4c).

- **PR 5a — aprovação por valor:**
  - migration: os dois valores do enum, `PurchaseOrder.version` e `PurchaseApprovalPolicy`;
  - a tela de configuração;
  - o caminho novo da compra pelo `transition()`, os botões por permissão e o histórico na compra;
  - editar, receber e lançar no Financeiro numa transação condicionada à versão (§3);
  - a constante `PURCHASE_OPEN_STATUSES` no lugar das listas literais;
  - os avisos e os status novos nos indicadores, no Geral, na IA e no MCP;
  - `check:obras` (já roda no CI; a etapa é do roteiro de Obras, então não nasce um script novo): a função de quem
    aprova (sem configuração; gestor até X, no limite exato e acima; diretoria pelas duas; o dono sempre; membro que
    saiu; o status de origem errado).
  - Vem primeiro porque fecha o "qualquer um aprova" de hoje e não depende do resto.
- **PR 5b — solicitação:**
  - migration: as duas tabelas, o enum e o `requestItemId`;
  - a aba Compras, as páginas de criar e editar;
  - a lista e o detalhe em Suprimentos, "Gerar compra", recusar, encerrar e cancelar;
  - a trava da solicitação em toda mudança e a ordem das travas (obra antes da solicitação);
  - o vínculo que sobrevive à edição da compra (§2);
  - os avisos, a devolução das linhas no cancelamento da compra e o bloqueio no cronograma (`has_requests`);
  - `check:obras`: a situação calculada e a validação da solicitação.
- **PR 5c — histórico de preços:**
  - migration: só o índice;
  - a tela, os 3 últimos no formulário e o número de solicitações abertas no Geral;
  - `check:obras`: o que entra no histórico (status e `itemId`) e o último, o menor e o maior.

**Ponta a ponta** (servidor local, dados só no Postgres local, apagados no fim):
- membro sem a lista não aprova (nem pela action);
- gestor aprova até X e manda acima de X para a diretoria;
- a diretoria aprova direto;
- aprovar com a versão velha → `conflict`;
- dois aprovando ao mesmo tempo → uma aprovação só;
- sem configuração, só OWNER/ADMIN;
- encarregado só com `obras` cria a solicitação e não vê R$ (nem no payload);
- atividade de outra obra ou empresa recusada;
- duas pessoas gerando compra das mesmas linhas → uma ganha;
- gerar a compra → editar os preços → a solicitação continua "Atendida" e não oferece as linhas de novo; remover uma
  linha na edição a devolve;
- cancelar a solicitação enquanto o comprador gera a compra → um dos dois recebe `conflict`, nunca uma solicitação
  cancelada com linhas compradas;
- editar uma compra enquanto ela é aprovada → um dos dois recebe `conflict`; dois recebimentos ao mesmo tempo → uma
  entrada só no estoque; dois "lançar no Financeiro" → um lançamento só;
- um gestor que perdeu a tela `supplies` não aprova nem recebe o aviso;
- cancelar a compra devolve as linhas;
- a atividade com solicitação não é apagada;
- histórico sem rascunho, pendente nem cancelada;
- a política, a solicitação e o histórico de outra empresa nunca aparecem.

**Documentação no mesmo PR:**
- guia 03 (models novos);
- guia 04 (parágrafos de Suprimentos e de Obras);
- guia 05, se nascer rota;
- guia 06 (o que o check cobre);
- README §7 e §8 (as migrations);
- o texto de Suprimentos e de Obras em `modules.ts`;
- a contagem do i18n no `CLAUDE.md`.

## 7. Fora desta etapa

- **Concorrência** (cotação com vários fornecedores, quadro comparativo): etapa própria, depois desta.
- Apropriação/estoque por obra e o comparativo **planejado × comprometido × apropriado** (etapa 4).
- Atividade na compra criada direto (sem solicitação): a etapa 4 decide.
- Juntar linhas de solicitações de obras diferentes numa compra.
- O catálogo para o encarregado (escolher o item na solicitação).
- Mais de dois níveis de aprovação; limite por obra ou por categoria.
- Impedir o criador de aprovar a própria compra (decisão 6).
- Restringir o acesso por obra.

## 8. Para o auditor

1. Situação da solicitação **calculada** a partir dos vínculos das linhas (só `OPEN`/`REFUSED`/`CLOSED`/`CANCELED`
   gravados), para cancelar ou apagar a compra acertar tudo sem sincronizar.
2. `requestItemId @unique` + trava por solicitação no "Gerar compra"; o `cancel` zera os vínculos na mesma transação.
3. Aprovadores como `String[]` na política (precedente: `AccessTemplate.screens`), conferidos contra os membros na
   gravação e na leitura, no lugar de uma tabela de ligação.
4. O limite conferido em cada aprovação, com a configuração do momento, e não congelado no envio.
5. Os dois status novos contam como compra em aberto em todos os leitores listados na §3.
6. "Encerrada" (`CLOSED`) não estava no desenho aprovado: acrescentada na escrita da spec para o caso de parte das
   linhas comprada e o resto desistido. Sem ela, a solicitação ficaria "Em compra" para sempre.
7. Atividade com solicitação bloqueada como a atividade com avanço (`has_progress` estendido), em vez de `SetNull`.
8. A migration do 5a com `ALTER TYPE ... ADD VALUE` dentro do `BEGIN/COMMIT` do SQL Editor.

**Parecer do auditor sobre 31acdb5 (04/12/2026): aprovada com 7 ajustes**, todos incorporados acima. Os pontos 1 a 5 e
8 foram aceitos (o 2 com os ajustes 1b e 3; o 3 com o 7; o 5 com o 6), o 7 com os ajustes 4 e 5 (e fica aceito que a
solicitação cancelada também bloqueia a atividade), e o 6 com o OK do Eduardo (decisão 8). Os ajustes:
1. **Editar a compra com segurança, e sem perder o vínculo:** (a) transação com `updateMany` condicional (`DRAFT` +
   versão) antes de trocar as linhas; (b) o vínculo copiado da linha antiga de mesmo id, nunca vindo do cliente (§2 e
   §3), com caso no ponta a ponta do 5b.
2. **`version + 1` também ao receber e ao lançar no Financeiro**, na mesma transação condicional (§3).
3. **A trava da solicitação em toda mudança nela**, não só em "Gerar compra" (§1).
4. **A atividade conferida sob a trava da obra**, e a ordem fixa: obra antes da solicitação (§1).
5. **`has_requests`** com mensagem própria, no lugar de estender o `has_progress` (§5).
6. **`PURCHASE_OPEN_STATUSES`**, constante única para todos os leitores, incluindo `plataforma.ts`, `purchase-detail.tsx`
   e o filtro da lista (§3).
7. **Aprovador só entre quem tem a tela `supplies`**, na gravação e na leitura (§3).

Nits incorporados: o "preciso até" conferido só quando a data muda (§1); `REFUSED`, `CLOSED` e `CANCELED` não reabrem
(§1); a exceção ao "só o id, sem FK" registrada (§5); a posição dos valores novos no enum conferida (§3).
