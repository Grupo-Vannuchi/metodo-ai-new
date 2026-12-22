# Obras, etapa 5, parte 1: o contrato do cliente (design)

Data: 22/12/2026. Base: main em a2f5416. Fontes: o roteiro da etapa 1 (§Roteiro, item 5), as decisões E1–E12 do
dono do produto e os ajustes P1–P13 do auditor sobre a prévia. As outras duas partes da etapa 5 (relatórios em tabela dinâmica
com relatórios salvos; painel de indicadores) terão specs próprias, depois desta.

## 1. Decisões

| # | Decisão |
|---|---|
| E1 | A etapa 5 começa pelos contratos |
| E2 | Só o contrato do cliente (a receita), um por obra. Empreiteiros e fornecedores ficam para depois |
| E3 | Cada contrato escolhe como recebe: por data ou por medição |
| E4 | Sem retenção, sem reajuste por índice e sem impostos retidos. O reajuste entra como aditivo de valor, à mão; os impostos retidos vêm com a nota fiscal (etapa 8) |
| E5 | Aditivo de valor e/ou de prazo, com histórico. OWNER/ADMIN registram, e ele vale na hora, sem aprovação |
| E6 | Financeiro automático: a parcela por data vira conta a receber ao salvar o contrato; a medição, ao ser fechada. A baixa continua no Financeiro |
| E7 | Aditivo de valor positivo num contrato por data ganha parcelas próprias; as antigas não mudam |
| E8 | Proposta aceita opcional: escolhida, preenche o valor e o cliente, e tudo continua editável |
| E9 | A medição é por atividade, em formato de boletim: % anterior, % atual e valor do período, ajustável linha a linha |
| E10 | O aditivo de prazo oferece a caixa "atualizar também o término da obra", que vem DESMARCADA |
| E11 | O PDF do boletim entra, no padrão do PDF do RDO |
| E12 | A medição divide o valor do contrato pelo VALOR de cada atividade. Atividade sem valor fica com parte 0. Sem nenhuma atividade com valor, a obra não mede, e a tela avisa. Nunca se usa a divisão por dias |

## 2. Os PRs

| PR | O que entra | Migration |
|---|---|---|
| 8a | A migration de todas as tabelas; o contrato **por data** com as parcelas e as contas a receber; o `contractValue` derivado e travado; a trava no Financeiro; a aba Contrato | Sim |
| 8b | Os aditivos (valor e prazo) | Não |
| 8c | As medições: o tipo "por medição" passa a ser oferecido, o boletim e a trava do cronograma | Não |
| 8d | O PDF do boletim, se o 8c ficar grande (senão, entra no 8c) | Não |

**O 8a não oferece "por medição" (P10).** O enum já nasce com `MEASUREMENT`, mas o zod do 8a só aceita `DATES`, e a
tela não mostra a escolha. O 8c abre o tipo.

## 3. Modelo (tudo na migration do 8a)

Todas as tabelas novas têm `organizationId`, entram pelo `tenantDb` e ficam no `check:isolation` (§9).

### 3.1 Tabelas

**`obra_contracts`** (`ObraContract`)

| Campo | Tipo | Regra |
|---|---|---|
| `obraId` | String, **único** | FK para `obras`, **Restrict**: obra não se apaga (só se arquiva), e a FK garante isso também no banco |
| `kind` | `ObraContractKind` (`DATES` \| `MEASUREMENT`) | Fixo depois de criado. Para trocar, apaga-se o contrato (quando pode, §5.6) e cria-se outro |
| `signedAt`, `startDate`, `endDate` | Date, opcionais | `startDate` ≤ `endDate` quando os dois existem. Datas entre 2000-01-01 e 2100-12-31, as mesmas do cronograma |
| `originalValue` | Decimal(14,2) | > 0 e ≤ `CONTRACT_VALUE_MAX` (999.999.999.999), o mesmo teto da obra |
| `proposalId` | String?, **único** | FK para `proposals`, **SetNull** (o CRM apaga propostas, `deleteProposal`). Único: uma proposta serve a um contrato só (P8) |
| `paymentDays` | Int? | Só por medição (8c): 0 a 365. Vencimento da medição = corte + N dias |
| `notes` | String? | Até 2.000 caracteres |
| `version` | Int, default 0 | Sobe em toda escrita no contrato, nas parcelas, nos aditivos e nas medições (P9) |
| `createdById` | String? | Só o id, como no Financeiro |

**`obra_contract_amendments`** (`ObraContractAmendment`), os aditivos, usados a partir do 8b

| Campo | Tipo | Regra |
|---|---|---|
| `contractId` | FK **Cascade** | O aditivo só sai junto com o contrato |
| `number` | Int | 1, 2…, único por contrato (`@@unique([contractId, number])`) |
| `date` | Date | |
| `reason` | String | 1 a 500 caracteres |
| `valueDelta` | Decimal(14,2), default 0 | Pode ser negativo (supressão). 0 quando o aditivo só mexe no prazo |
| `newEndDate` | Date? | O novo término do contrato |
| `obraEndUpdated` | Boolean, default false | Guarda a escolha da caixa da E10, para o histórico |
| `createdById`, `createdAt` | | |

Um aditivo nunca se edita nem se apaga sozinho: um engano se corrige com outro aditivo.

**`obra_contract_installments`** (`ObraContractInstallment`), as parcelas por data

| Campo | Tipo | Regra |
|---|---|---|
| `contractId` | FK **Cascade** | |
| `amendmentId` | String?, FK **Cascade** | null = parcela do contrato original. Cascade e não Restrict: o aditivo só sai com o contrato, e um Restrict poderia disparar no meio da cascata, conforme a ordem em que o Postgres apaga |
| `number` | Int | Único por contrato. Dado na criação (o maior + 1) e nunca reusado. A tela ordena pelo vencimento |
| `dueDate` | Date | |
| `amount` | Decimal(12,2) | > 0 e ≤ 99.999.999,99, o teto do Financeiro (a coluna é a mesma do `FinanceEntry`) |
| `financeEntryId` | String?, **único** | A conta a receber. Só o id, sem FK entre módulos |

**`obra_measurements`** (`ObraMeasurement`), usadas a partir do 8c

| Campo | Tipo | Regra |
|---|---|---|
| `contractId` | FK **Cascade** | |
| `number` | Int | Único por contrato |
| `cutoffDate` | Date | |
| `status` | `ObraMeasurementStatus` (`DRAFT` \| `CLOSED`) | |
| `total` | Decimal(12,2), default 0 | |
| `dueDate` | Date? | Preenchido ao fechar |
| `financeEntryId` | String?, **único** | Só o id |
| `closedAt`, `closedById` | | |

**`obra_measurement_lines`** (`ObraMeasurementLine`)

| Campo | Tipo | Regra |
|---|---|---|
| `measurementId` | FK **Cascade** | |
| `activityId` | FK para `obra_activities`, **Restrict** | Uma atividade medida não se apaga. Índice `[organizationId, activityId]` para a recusa `has_measurements` |
| `share` | Decimal(14,2) | A parte da atividade no valor vigente (§7.1) |
| `prevPercent`, `percent` | Int, 0 a 100 | Inteiros, como o `RdoProgress.percent` |
| `amount` | Decimal(12,2) | O valor do período. Pode ser negativo: é a glosa (§7.2) |
| `adjusted` | Boolean | true quando quem mede mudou o % ou o valor da linha |

`@@unique([measurementId, activityId])`.

**`finance_entries`** ganha `obraContractId String?`, só o id (como `obraId` e `purchaseOrderId`), com índice
`[organizationId, obraContractId]`. Ele nasce com a conta e nunca muda: só o contrato cria contas com ele, e o Financeiro
não tem caminho que o grave.

As relações de volta: `Obra.contract`, `Proposal.obraContract` e `ObraActivity.measurementLines`.

**As datas (Q5).** Toda coluna marcada "Date" nas tabelas acima é `@db.Date`: `signedAt`, `startDate`, `endDate`,
`date`, `newEndDate`, `dueDate` (da parcela e da medição) e `cutoffDate`. As conversões usam os helpers que já existem
em `src/lib/obras/dates.ts` (`dayToDate` e `dateToDay`, os mesmos que o cronograma importa): o dia "aaaa-mm-dd" vira a
meia-noite UTC daquele dia. O `dueDate` da conta a receber continua à meia-noite UTC, como o Financeiro grava hoje.
`createdAt`, `updatedAt` e `closedAt` são carimbos de hora comuns.

### 3.2 A fonte da verdade entre a parcela e a conta (P8)

- **A fonte da verdade é o `financeEntryId` da parcela (ou da medição).** É ele que diz qual conta pertence a qual
  parcela.
- O `obraContractId` do lançamento só marca a conta como "do contrato", para a trava do §6 e para a etiqueta no
  Financeiro.
- Os dois são gravados na mesma transação.
- O `check:contratos:db` confere a coerência depois de cada cenário:
  - todo `financeEntryId` aponta para uma conta que tem o `obraContractId` do contrato e o `obraId` da obra, é do tipo
    INCOME e tem o valor e o vencimento da parcela;
  - toda conta com `obraContractId` é apontada por exatamente uma parcela ou medição.

### 3.3 Os tetos (P2, P13)

| O quê | Teto | Mensagem |
|---|---|---|
| Valor original | > 0 e ≤ 999.999.999.999 | a da obra ("valor alto demais") |
| Valor original **por data** (Q6) | ≤ 11.999.999.998,80 (120 × 99.999.999,99) | "Um contrato por data vai até R$ 11.999.999.998,80: 120 parcelas de R$ 99.999.999,99, o teto do Financeiro". Acima disso a Σ das parcelas nunca fecharia |
| Parcela | > 0 e ≤ 99.999.999,99 | "Cada parcela vai até R$ 99.999.999,99, o teto do Financeiro" |
| Parcelas do contrato original | 1 a 120, como no Financeiro | "Até 120 parcelas" |
| Parcelas de um aditivo (8b) | 1 a 120 | idem |
| Parcelas do contrato, somadas | até 1.000 | "O contrato chegou a 1.000 parcelas" |
| Aditivos por contrato (8b) | até 50 | "Até 50 aditivos por contrato" |
| Variação de um aditivo (8b) | 0 < \|Δ\| ≤ 99.999.999,99, ou Δ = 0 com um novo prazo | "Um aditivo varia até R$ 99.999.999,99" |
| Valor vigente (8b) | > 0 e ≤ 999.999.999.999 | a da obra |
| Medições por contrato (8c) | até 200 | "Até 200 medições por contrato" |
| Linhas de uma medição (8c) | até 500 (herdam o `SCHEDULE_MAX_ITEMS`) | — (o cronograma já não passa disso) |
| Total de uma medição (8c) | > 0 e ≤ 99.999.999,99 | "Uma medição vai até R$ 99.999.999,99, o teto do Financeiro" |
| `paymentDays` (8c) | 0 a 365 | |

Os tetos ficam no zod, e os do contrato inteiro (1.000 parcelas, 50 aditivos, 200 medições) são contados no server,
dentro da trava (§5.1).

## 4. O cliente e o `contractValue` (P1, P4)

### 4.1 Onde mora o cliente (P1)

- **O cliente mora na obra** (`obras.companyId` e `obras.contactId`). O contrato não guarda cliente.
- A proposta (E8) preenche o cliente da obra **só quando a obra não tem nem empresa nem contato**. Nesse caso, grava os
  dois da proposta, na mesma transação que cria o contrato. Ela nunca sobrescreve: se a obra tem empresa ou contato,
  o cliente da obra fica como está, e a tela mostra isso antes de salvar.
- A oportunidade da obra não muda (a origem fica, como no `updateObra` de hoje).
- A conta a receber leva o `companyId` e o `contactId` que a obra tem no momento em que a conta é criada. O
  `opportunityId` da conta fica null.
- Mudar o cliente da obra depois não reescreve as contas já criadas. Esses campos são livres no Financeiro (§6).

### 4.2 O `contractValue` derivado (P4)

Com contrato, `obras.contractValue` = o valor vigente (o original + Σ das variações dos aditivos). Ele é gravado na
mesma transação de toda mudança que altera o vigente. Sem contrato, nada muda. Apagar o contrato (§5.6) deixa o último
valor gravado na obra, que volta a ser livre.

**`updateObra` RECUSA, com o erro `has_contract`.**
- A obra com contrato e o `contractValue` enviado diferente do gravado (comparado em centavos; null conta como
  diferente) dá `has_contract`, com a frase "O valor do contrato agora vem da aba Contrato".
- O valor enviado igual ao gravado passa, mas o campo não é gravado.
- Prefiro recusar a ignorar: uma aba aberta antes do contrato que mudou o valor saberia que ele não foi salvo.
- Para isso, o `updateObra` passa a rodar numa transação. Ela pega primeiro a trava do contrato da obra (§5.1) e só
  então lê se há contrato e o valor gravado.

**No formulário da obra**, com contrato, o campo aparece **somente leitura**, com "vem do contrato" e o link para a aba.
Ele continua mandando o valor atual. Não pode ser `disabled`, porque campo `disabled` não vai no envio.

**No 7e (`budgetToObra` com `setContract`)**
- Depois do `replaceObraSchedule`, a transação pega a trava do contrato e recusa com `has_contract` quando a obra tem
  contrato. Nada é gravado: nem o cronograma, nem o elo.
- A tela do 7e esconde a caixa "Trocar o valor do contrato" quando a obra tem contrato. O server resolve isso e passa
  como prop.
- "Criar obra a partir do orçamento" cria uma obra nova, que ainda não tem contrato, e não muda.

## 5. O contrato por data (8a)

### 5.1 Travas e concorrência (P9)

- **A trava do contrato** é `lockObraContract(tx, org, obraId)`: um `pg_advisory_xact_lock` com a chave
  `obra_contract:<org>:<obraId>`, no molde do `lockObraSchedule`. O `obraId` vem sempre do banco, nunca do cliente.
- **Quem pega a trava:** toda escrita no contrato (criar, editar, apagar, "Lançar no Financeiro"), o `updateObra` e o
  `budgetToObra` com `setContract`.
- **A ordem, quando um caminho precisa das duas travas:** primeiro a do cronograma, depois a do contrato. É o caso do
  `budgetToObra`, e será o das medições do 8c. Nenhum caminho pega na ordem inversa.
- **O version:** o formulário do contrato manda o `version` que leu. Dentro da trava, o server compara; se diferente,
  recusa com `stale` ("O contrato mudou; recarregue"). A transação termina com `version + 1`.
- **Duplo clique:**
  - em "Criar contrato": o segundo clique espera a trava e encontra o contrato, e recebe `exists`. O `obraId` único
    segura no banco, como defesa.
  - em "Salvar": o segundo clique recebe `stale`.
  - em "Lançar no Financeiro": a conta só se cria para a parcela com `financeEntryId = null`, por um `updateMany`
    guardado por essa condição. Se a contagem der 0, a transação desfaz a conta criada.
  Nenhum duplo clique cria duas contas.
- **Contra a baixa simultânea no Financeiro**, toda mudança numa conta do contrato é um `updateMany`/`deleteMany`
  guardado por `status: PENDING`. Se a contagem não bater com o esperado (uma parcela foi recebida no meio), a transação
  inteira desfaz e recusa com `received` ("A parcela N foi recebida agora; recarregue").
- **A ordem dentro da transação:** a trava, depois o contrato, depois as parcelas, e por fim as contas.

### 5.2 Criar

Quem: OWNER/ADMIN (`hasRole(ctx.role, "ADMIN")`), com a tela `obras` e o módulo Obras. A action confere tudo de novo
(guia 04): ela é chamável pelo id.

Na obra ARCHIVED, o contrato é só leitura (recusa `closed`). Na obra DONE, o contrato continua editável: o cliente pode
pagar depois do fim da obra.

O formulário vem preenchido:
- **o valor:** o `contractValue` atual da obra; com uma proposta escolhida, o `total` dela;
- **as datas:** `startDate` e `endDate` da obra; com proposta, `signedAt` = o dia de Brasília do `decidedAt` dela;
- **as propostas oferecidas:** só com o módulo CRM (o server resolve `hasModule` e passa como prop). São as `ACCEPTED`
  da oportunidade da obra; sem oportunidade, as `ACCEPTED` da empresa da obra. Ficam fora as que já servem a outro
  contrato. O server confere de novo que a proposta é desta empresa, está `ACCEPTED` e está livre. Se outro contrato
  pegou a mesma proposta ao mesmo tempo, o único dela barra no banco, e a resposta é `proposal_taken`.

**As parcelas:**
- O usuário digita as parcelas ou usa "Dividir em N". O "Dividir" pede N (1 a 120), a data da primeira e o intervalo em
  meses (1 a 12).
- A data repete o dia da primeira e, quando o mês não tem esse dia, cai no último dia do mês (31/01 → 28/02 → 31/03).
- **A regra dos centavos (P13):** centavos = valor × 100; cada parcela recebe ⌊centavos ÷ N⌋, e a sobra vai inteira
  para a **última** parcela, como no Financeiro.
  - Exemplo: R$ 100,00 em 3 vezes dá 33,33 + 33,33 + 33,34.
- A divisão é uma função pura, conferida no `check:contratos`.
- **Ao salvar, Σ das parcelas = o valor vigente, ao centavo.** Se não fechar, a resposta é `sum_mismatch`, e a tela mostra
  a diferença. O server confere de novo e nunca ajusta sozinho.

Numa transação, sob a trava:
1. cria o contrato e as parcelas;
2. grava `obras.contractValue` = o valor;
3. com proposta e com a obra sem cliente, grava o cliente (§4.1);
4. com o Financeiro ativo, cria as contas (§5.4) e grava o `financeEntryId` de cada parcela;
5. registra `audit` (`obra.contract.created`).

### 5.3 Editar

O formulário manda o cabeçalho e a lista inteira das parcelas: as existentes com o id, as novas sem id.

O server compara com o que está gravado:
- **Parcela recebida** (com a conta `SETTLED`): não muda nem sai. Se ela vier diferente ou faltar, a resposta é
  `received`. A tela já a mostra só para leitura.
- **Parcela pendente** (com a conta `PENDING`) ou **sem conta:**
  - pode mudar o valor e o vencimento. A conta acompanha (só `amount` e `dueDate`, guardado por `PENDING`).
  - pode sair. A conta sai antes, por `deleteMany` guardado por `PENDING`; depois sai a parcela.
- **Parcela nova:** ganha número, e ganha conta se o Financeiro estiver ativo.
- **Σ das parcelas = o valor vigente**, ao centavo (`sum_mismatch`).
- Mudar o valor original grava o novo `contractValue` na obra.
- Version, trava e `audit` (`obra.contract.updated`).

A descrição da conta não é reescrita depois de criada (§5.4).

### 5.4 A conta a receber (P11)

| Campo | Valor |
|---|---|
| `type` / `status` | `INCOME` / `PENDING` |
| `description` | "Contrato da obra 0001/26 · parcela 2". Na parcela de aditivo (8b): "Contrato da obra 0001/26 · parcela 7 (aditivo 1)". Na medição (8c): "Contrato da obra 0001/26 · medição 3" |
| `amount` | o da parcela (ou o total da medição) |
| `dueDate` | a data da parcela à meia-noite UTC: o mesmo que o Financeiro grava hoje com `new Date("aaaa-mm-dd")` |
| `method` / `categoryId` | null / null. Quem dá baixa escolhe o método no Financeiro |
| `companyId` / `contactId` | os da obra no momento (§4.1) |
| `obraId` / `obraContractId` | a obra / o contrato |
| `activityId` | null |
| `installmentGroupId/No/Total` | null. O grupo do Financeiro diria "2/10", e esse total muda com edições e aditivos (E7). Por isso a descrição leva só o número, que não muda |
| `createdById` | quem salvou |

### 5.5 Sem o Financeiro (P5)

"Financeiro ativo" é o mesmo teste do Financeiro: `hasFeatureByModules(ctx.modules, "finance")`, resolvido no server.

- **Sem o Financeiro ao salvar:** o contrato e as parcelas funcionam, sem contas. A aba avisa que as parcelas ainda não
  são contas a receber.
- **O Financeiro instalado depois:** a aba mostra "Lançar no Financeiro", que cria as contas das parcelas com
  `financeEntryId` null (§5.1).
- **O Financeiro desinstalado depois (DORMANT):**
  - as contas que já existem continuam sincronizadas: editar ou apagar uma parcela pendente ainda mexe na conta dela;
  - nenhuma conta nova é criada, e a parcela nova fica sem conta;
  - "Lançar no Financeiro" não aparece.
  O DORMANT não apaga nada, como em todo módulo.

### 5.6 Apagar o contrato

Só OWNER/ADMIN, e só quando:
- nenhuma conta do contrato está `SETTLED`;
- não há medição `CLOSED`;
- não há aditivo.

Um contrato com aditivo é um contrato real; apagar é para o contrato criado por engano. A recusa diz o motivo:
`has_receipts`, `has_measurements` ou `has_amendments`.

Na transação, sob a trava:
1. as contas pendentes saem, por `deleteMany` guardado por `PENDING`. Se a contagem não bater, a transação desfaz com
   `received`;
2. sai o contrato; as parcelas, o rascunho de medição (se houver) e as linhas dele vão por Cascade.

O `contractValue` da obra fica com o último valor (§4.2). Registra `audit` (`obra.contract.deleted`).

### 5.7 A aba Contrato

- **Onde:** `?tab=contrato`, ao lado das outras abas da obra. A página já chama o `guardArea` de obras; a aba aparece
  só com `showValue` (ADMIN ou a tela `finance`), a mesma regra do dinheiro na obra.
- **Quem vê e quem edita:** quem tem `showValue` lê. Só OWNER/ADMIN criam, editam e apagam; os outros veem sem botões.
- **O que mostra:**
  - o resumo: valor original, valor vigente, recebido e a receber, somados das contas do contrato;
  - as parcelas, com o estado de cada uma: "Pendente", "Recebida em dd/mm" ou "Sem conta no Financeiro";
  - o link para a conta no Financeiro, para quem tem a tela `finance`.
- **Obra sem contrato:** OWNER/ADMIN veem "Criar contrato"; os outros veem só o aviso.
- **Leituras:** pela DAL nova (`src/lib/queries/obra-contracts.ts`), pelo `tenantDb`, sem N+1. As contas são lidas numa
  consulta só, por `id in`.

## 6. A trava no Financeiro (P3)

Quem barra é o server. O formulário só mostra.

**Na conta com `obraContractId`:**
- **`updateEntry`** recusa mudar `type`, `amount`, `dueDate`, `obraId` e `activityId`, com o erro `contract` e a frase
  "Esta conta vem do contrato da obra 0001/26; altere pelo contrato".
  - A comparação é contra o gravado: valor em centavos, data como aaaa-mm-dd.
  - O resto continua livre: a descrição, a categoria, o cliente (`contactId`, `companyId`), a oportunidade, o método, as
    notas, e o `status`/`settledAt` (a baixa pelo formulário).
  - A gravação leva **só os campos livres**. Ela nunca regrava o valor ou a data, para não desfazer uma mudança que o
    contrato fez entre a leitura e a escrita.
  - O `where` leva o `obraContractId` lido, como defesa.
- **`deleteEntry`** recusa com `contract`. Ele lê o `obraContractId` antes de tudo, inclusive antes de soltar a compra.
  O `obraContractId` é imutável (§3.1), então ler e depois agir é seguro.
- **`settleEntry`** fica livre, para dar baixa e para desfazer a baixa. Desfeita a baixa, a parcela volta a ser editável
  no contrato.

**Os outros caminhos que gravam lançamentos** (conferidos na main a2f5416):

| Caminho | O que faz | Por que não precisa de trava |
|---|---|---|
| `crm/merge-records.ts:134` e `:180` | Na fusão do CRM, troca `contactId`/`companyId` | Os campos do cliente são livres (P3) |
| `purchases.ts:634` | Ajusta o valor da conta da compra, ao fechar uma compra parcial | O id vem da compra (`purchaseOrder.financeEntryId`), e uma conta do contrato nunca é de compra |
| `purchases.ts:703`, `payroll.ts:262`, `assistant/writes.ts:492`, `automation/engine.ts:268` | Só criam contas | Nenhum deles grava `obraContractId` |

**Na tela:**
- No formulário do Financeiro, a conta do contrato mostra os cinco campos **somente leitura** (não `disabled`), com
  "vem do contrato da obra 0001/26".
- Na lista, ela ganha a etiqueta "Contrato", com o link para a aba da obra para quem tem a tela `obras`.
- O server resolve o código da obra e passa como prop.

## 7. A medição (8c)

Este capítulo fixa as regras agora; o plano do 8c detalha a tela.

### 7.1 A parte de cada atividade (E12, P13)

- **Quem entra:** as folhas com data do cronograma (a mesma regra do `isDatedActivity`).
- **O peso** de cada uma é o seu `budget`, e ela entra com peso só se o `budget` for > 0. Sem valor, a parte é 0.
- **A divisão por dias do `activityWeights` não é usada aqui.**
- **Sem nenhuma atividade com valor**, a medição é recusada com `no_values`, e a tela diz: "Dê valor às atividades do
  cronograma para medir".
- **Com parte das atividades sem valor**, a tela avisa: "N atividades sem valor ficam fora da medição".
- **Folha com valor e sem data (Q3):** ela não entra na Σ, e o contrato se divide entre as folhas com data. Ao lado do
  aviso anterior, a tela mostra: "N atividades com valor e sem data ficam fora da medição".
- **A parte:** `share_i` = o valor vigente × `budget_i` ÷ Σ `budget`, em centavos.
  - Cada parte recebe o piso.
  - Os centavos que faltam vão um a um para os **maiores restos**.
  - No empate, vence a ordem do cronograma (a ordem em que a árvore é lida).
  - Assim, Σ `share` = o valor vigente, ao centavo, sempre. A conta é feita em inteiros (centavos), sem ponto flutuante.

### 7.2 O valor de cada linha e a glosa (P6, P7)

- **O % da linha:** `percent_i` = o % oficial da atividade na data de corte.
  - A data de corte entra na conta: chama-se `officialProgress` com `before` = corte + 1 dia, porque ele exclui
    `day >= before`.
  - Só RDO `APPROVED` conta, como na curva S.
- **O já medido:** `medido_i` = Σ dos `amount` da atividade nas medições `CLOSED`.
- **O valor da linha:** `amount_i` = arred(`share_i` × `percent_i` ÷ 100) − `medido_i`. O arredondamento é meio para
  cima, em centavos.
- **As shares são recalculadas a cada medição**, com o valor vigente e os valores das atividades daquele momento. Se os
  pesos mudaram (entrou uma atividade ou mudou um valor), a linha pode dar negativa: é a glosa, o que foi medido a mais
  nela.
- **As linhas** são as folhas com data com `share` > 0, mais toda atividade com `medido` ≠ 0. Assim, a atividade que
  perdeu o valor ou virou grupo aparece para glosar.
- **Os limites:** cada linha fica entre −`medido_i` e `share_i` − `medido_i`. O total fica > 0 e ≤ o saldo (vigente −
  Σ medido).
- **A 100% em tudo**, Σ das linhas fecha exatamente no saldo.
- **Medição só de glosa (Q4):** com o total ≤ 0, a medição não fecha (`not_positive`). A glosa não se perde: a linha
  continua aparecendo (o `medido` dela é ≠ 0) e é descontada na próxima medição que tiver avanço. A tela mostra: "O
  total precisa ser maior que zero para fechar. A glosa de R$ X continua na lista e será descontada na próxima
  medição com avanço".

**Exemplo (P6).** Contrato de R$ 100.000. A atividade A vale 60 e B vale 40, então as shares são 60.000 e 40.000.

| | A | B | C | Total |
|---|---|---|---|---|
| Medição 1 (A em 50%, B em 0%) | 50% × 60.000 = 30.000 | 0 | — | **30.000** |
| Entra C, que vale 25. Novas shares (Σ dos valores = 125) | 48.000 | 32.000 | 20.000 | 100.000 |
| Medição 2 (A em 50%, B em 50%, C em 0%) | 24.000 − 30.000 = **−6.000** (glosa) | 16.000 | 0 | **10.000** |

Medido até aqui: 40.000 = 50% de 48.000 + 50% de 32.000. O saldo é 60.000.

### 7.3 Rascunho, ajuste, fechar e reabrir

- **Quem:** todas as escritas da medição (rascunho, ajuste, fechar e reabrir) são de OWNER/ADMIN, como as do contrato.
- **Um rascunho por contrato.** Ele escolhe a data de corte: depois da medição anterior e até hoje (dia de Brasília).
- **O ajuste (E9):** quem mede pode mudar o % (inteiro, 0 a 100) ou o valor de cada linha, dentro dos limites do §7.2. A
  linha fica `adjusted`.
- **Fechar**, sob a trava do cronograma e depois a do contrato (§5.1):
  - recalcula as shares, os % e o já medido;
  - se algo mudou desde o rascunho, recusa com `stale`, e a tela traz o rascunho recalculado, mantendo os ajustes das
    linhas que continuam;
  - grava `status = CLOSED`, `total`, `dueDate` (corte + `paymentDays`) e, com o Financeiro ativo, a conta (§5.4).
- **Descartar rascunho (Q1):** OWNER/ADMIN, sob a trava do cronograma e depois a do contrato. Apaga o `DRAFT` e as
  linhas dele (Cascade). Um rascunho nunca tem conta, então nada sai do Financeiro. Sobe o `version`.
- **Reabrir:** só a última medição `CLOSED`, e só com a conta pendente ou sem conta. A conta sai, guardada por
  `PENDING`.
  - **Com um rascunho aberto depois dela, RECUSA** com `draft_open`: "Há um rascunho de medição aberto; descarte-o
    antes de reabrir a medição N". Recusar, e não descartar sozinho, para não perder os ajustes do rascunho sem aviso.
- **Sem o Financeiro:** vale o §5.5, igual às parcelas.

### 7.4 A trava do cronograma (8c)

- A FK Restrict vale para as linhas de **qualquer** medição, inclusive as de um `DRAFT`. Por isso as recusas contam as
  linhas de rascunho também (Q1); sem isso, trocar o cronograma com um rascunho aberto estouraria a FK, um 500.
- O `replaceObraSchedule` (pela planilha ou pelo 7e) recusa, ao lado de `has_progress`, `has_requests` e `has_costs`:
  - com `has_measurements` quando alguma linha de medição `CLOSED` aponta para uma atividade da obra: "A obra já tem
    medição fechada; o cronograma não pode ser trocado";
  - senão, com `measurement_draft` quando só há linhas de rascunho: "Há um rascunho de medição aberto; descarte-o na
    aba Contrato para trocar o cronograma".
- Apagar uma atividade à mão recusa do mesmo jeito, com os mesmos dois erros.
- A FK Restrict é a defesa no banco.

### 7.5 O PDF do boletim (E11, 8d ou 8c)

Uma página de impressão no molde do PDF do RDO: `?format=pdf` abre o diálogo de impressão. Ela tem a mesma porta da aba
Contrato (a tela `obras`, o módulo e `showValue`). A rota nova entra no guia 05.

## 8. O aditivo (8b)

Este capítulo também fixa as regras agora.

- **Os campos:** número, data, motivo, Δ do valor e/ou o novo término. OWNER/ADMIN registram, e o aditivo vale na hora
  (E5). Ele sobe o `version` e grava o `contractValue` derivado.
- **Por data, Δ > 0 (E7):** o aditivo ganha de 1 a 120 parcelas próprias, com Σ = Δ e o mesmo "Dividir em N" do §5.2.
  Elas viram contas. As parcelas antigas não mudam.
- **Por data, Δ < 0 (supressão):** na mesma tela, o usuário escolhe quanto tirar de cada parcela pendente, até somar
  |Δ|.
  - Uma parcela que chega a 0 sai, com a conta dela.
  - Se as pendentes não cobrem |Δ|, a resposta é `not_enough_pending`.
- **Por medição:** o Δ só muda o valor vigente. A próxima medição já mede sobre ele. Se a supressão deixar o vigente
  abaixo do já medido, a resposta é `below_measured`.
- **O prazo (E10):** o novo término muda o `endDate` do contrato e tem de ser ≥ o `startDate` dele. A caixa "atualizar
  também o término da obra" vem **desmarcada**. Marcada, grava `obras.endDate` na mesma transação e fica registrada no
  aditivo (`obraEndUpdated`).
  - **Marcada, confere também a regra da obra (Q2):** com a obra tendo `startDate`, o novo término tem de ser ≥ ele.
    Senão, recusa com `obra_end_before_start`: "O novo término fica antes do início da obra (dd/mm/aaaa)". A
    conferência vem antes de qualquer gravação, na mesma transação: nada do aditivo fica gravado pela metade.
- **O histórico:** fica na aba Contrato, em ordem de número.

## 9. Validações e documentação (P12)

**`check:contratos`, puro:**
- o "Dividir em N", com o resto na última parcela e a data no último dia do mês;
- Σ = valor e o `sum_mismatch`;
- as shares pelo maior resto, com o desempate;
- o teto do original por data (Q6);
- o exemplo do §7.2;
- os limites das linhas;
- a decisão da trava do `updateEntry` (o que muda e o que é livre).

**`check:contratos:db`, no Postgres local:**
- criar, editar e apagar contra transações reais;
- a coerência do §3.2 depois de cada passo;
- o Financeiro ativo e o DORMANT;
- duplo clique e baixa simultânea;
- a recusa `has_contract` do `updateObra` e do 7e.

**As mutações, cada uma derrubando o check:**
- tirar a recusa do `deleteEntry`;
- deixar o `updateEntry` gravar o valor da conta do contrato;
- tirar a guarda `PENDING` da edição da parcela;
- tirar a trava do contrato da criação (duas contas);
- trocar a sobra para a primeira parcela;
- tirar o `has_contract` do `updateObra`.

**A limpeza das empresas de teste:** o `obraContract.deleteMany` entra **antes** de `obraActivity` e de `obra` (as linhas
têm Restrict para a atividade, e o contrato, para a obra). Os scripts que apagam obras hoje:
- `check-orcamentos-db.ts:327`;
- `check-isolation.ts:933`;
- `measure-budget.ts:557`.
O plano confere de novo com um grep.

**O `check:isolation`** cobre as 5 tabelas no molde dos itens 24 e 25: cria na empresa A e confere que, com o filtro da
empresa B, a contagem dá 0 e o `updateMany` afeta 0. O `obraContractId` do lançamento vai num item próprio.

**Os guias, no mesmo commit:**
- **guia 03:** a DAL nova, a trava do contrato e a ordem das travas (cronograma, depois contrato), e a trava no
  Financeiro;
- **guia 06:** as duas checagens novas;
- **guia 05:** só com a rota do PDF (8d ou 8c);
- **guia 04:** não muda, porque nenhuma tela ou permissão nova entra (a aba usa a tela `obras` e o `showValue`).

**A paridade do i18n** (pt e en) vale em cada PR.

**A migration do 8a** vai em arquivos .sql com BEGIN/COMMIT e passo 0. O dono do produto aplica no SQL Editor antes do merge,
como nos PRs anteriores.

## 10. Fora desta parte

- Contratos de empreiteiros e de fornecedores (E2).
- Retenção, reajuste por índice e impostos retidos (E4).
- Aprovação de aditivo (E5).
- Mais de um contrato por obra.
- Trocar o tipo de um contrato existente (apaga-se e cria-se outro, quando pode).
- Medição sem cronograma com valor (E12): a tela avisa.
- A categoria das contas no contrato (uma categoria INCOME opcional, usada ao criar as contas, para o DRE). Fica para
  depois: até lá, a categoria de cada conta é livre no Financeiro (§6). Quando entrar, falta decidir se mudar a
  categoria no contrato reescreve as contas pendentes.
- Reescrever as contas já criadas quando o cliente da obra muda (§4.1).
