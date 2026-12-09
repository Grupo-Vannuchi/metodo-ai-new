# Painel: período de/até, lista das ganhas e serviços ganhos por região

Data: 09/12/2026. Pedido da direção, repassado pelo Eduardo. O pacote é **global**: é do Painel do CRM, sem nada
de obra. Vai antes do Orçamentos, em 3 PRs pequenos, e nenhum deles muda o banco.

## Decisões (Eduardo, pela caixa, 09/12)

| Pergunta | Decisão |
|---|---|
| O que é o "serviço" de uma venda ganha | O Produto/serviço da **própria oportunidade** (um por venda). Sem ele, a venda entra em "Sem serviço". |
| "Tipo de serviço" | Cada item do catálogo. Sem categoria nova. |
| "Região" | **Cidade/UF da empresa cliente** (`Company.address`). Sem empresa ou sem cidade, a venda entra em "Sem cidade". |
| Ordem do ranking | Pelo **valor ganho**, com a quantidade ao lado. |
| Metas e tendência com período livre | **Ficam como estão**: as metas seguem no mês atual e a tendência nos últimos 6 meses, com um aviso quando o período for outro. |
| Onde abre a lista das ganhas | Na tela **Fechadas** (`/app/crm/closed`), filtrada. |
| Forma do ranking por região | **Por cidade, com os 3 serviços principais dentro**. |
| Cartões "mais orçados" e "cidades" | **Ficam**, com uma legenda do que contam. |

## 1. Período de/até (PR 1)

**Na tela.** Os botões Mês, 30 dias, Ano e Tudo continuam. Ao lado entra "Personalizado", que abre o calendário de
intervalo que o quadro do CRM já usa (`src/components/crm/date-range-picker.tsx`). Com um intervalo escolhido, o botão
mostra as datas ("01/12 – 09/12"). Clicar num botão fixo apaga o intervalo.

**Na URL.** `?period=MONTH|30D|YEAR|ALL` como hoje, ou `?from=AAAA-MM-DD&to=AAAA-MM-DD`. Um resolvedor puro e
compartilhado (`src/lib/dashboard-period.ts`) transforma os parâmetros num intervalo:

- `from` e `to` válidos (`isDay`, data que existe, `from <= to`) viram o intervalo personalizado:
  - início: `brasiliaDayStart(from)`, a meia-noite de Brasília, inclusiva;
  - fim exclusivo: `brasiliaDayStart(to) + 1 dia`, então o dia "até" conta inteiro, até 23:59:59.999 de Brasília.
- Só um dos dois, data inexistente (31/02), `from > to` ou texto qualquer: o resolvedor cai no padrão da tela, sem erro.
  O Painel cai em Mês; a tela Fechadas cai em Tudo (o comportamento de hoje dela).
- Os botões fixos mantêm a regra de hoje: Mês e Ano de Brasília, 30 dias corridos até agora, e Tudo sem limite.
- Sem teto de intervalo. "Tudo" já existe, e as consultas que varrem linhas já têm o teto `RANKING_SCAN`.

**Nas consultas.** O intervalo `{ gte?, lt? }` passa a ser a entrada de `getDashboardInsights`, `getSalesReport`,
`getSalesLeaderboard`, `getTopProducts` e `getTopLocations`, no lugar do `SalesPeriod`:
- ganhas, perdidas, canceladas e declinadas: pelo `closedIn` (`closedAt`, ou o `updatedAt` das antigas), que já aceita
  `{ gte, lt }`;
- "mais orçados": pelo `createdAt` da proposta;
- "cidades": pelo `createdAt` da oportunidade.

O Copiloto (`get_pipeline_summary`) continua com os 4 botões fixos e converte o botão em intervalo pelo mesmo
resolvedor.

**A mistura de datas fica escrita na tela.** Cada cartão ganha uma legenda curta:
- "mais orçados": "propostas criadas no período";
- "cidades": "oportunidades criadas no período";
- os ganhos contam pela data de fechamento.

Assim, um período livre não faz parecer que os números são da mesma base.

**Metas e tendência.** Não seguem o período. Com um período que não seja Mês, aparece uma linha: "As metas são do mês
atual e a tendência, dos últimos 6 meses."

## 2. Valor pelo preço do produto (PR 1)

Vale para `new-opportunity-form.tsx` e `opportunity-form.tsx`:
- escolher um produto com preço > 0 preenche o Valor só quando o Valor está **vazio ou zero**;
- o cadastro rápido segue a mesma regra com o preço digitado (`pPrice`), porque também escolhe o produto;
- um valor já digitado **nunca** é trocado, e o Valor continua editável;
- trocar de produto depois que o Valor foi preenchido pelo primeiro não troca o Valor de novo (ele não está mais vazio).

O `MoneyInput` não é controlado: o valor novo aparece remontando o campo com `key` e `defaultValue`, o mesmo jeito que
o cadastro rápido já usa (`pPriceKey`). A regra fica numa função pura (`valueFromProduct(atual, preço)`), testada no
check.

## 3. A lista das ganhas na tela Fechadas (PR 2)

- O cartão **"Ganhos no período"** do Painel vira um link para
  `/app/crm/closed?status=WON&<o mesmo período>&pipeline=<o funil do Painel>`.
- A tela Fechadas passa a ler `period`/`from`/`to` (pelo mesmo resolvedor) e `pipeline`:
  - o funil só filtra se for desta empresa (`findFirst` no `tenantDb`, como o `resolveDashboardFunnel`); um id de fora é
    ignorado;
  - o filtro de período usa o mesmo `closedIn` do Painel, então a quantidade da lista bate com a do cartão.
- Uma linha mostra o período e o funil ativos, com "limpar". Os botões de situação (Todas, Perdidas, …) mantêm o
  período e o funil.
- Colunas novas: **Serviço** (nome do produto/serviço da oportunidade, ou "—") e **Cidade** (Cidade/UF da empresa
  cliente, ou "—"). Os cartões do celular também mostram as duas.
- **Paginação** de 50 por página (`?page=`), com o total. Hoje a tela corta em 200 sem avisar.

**Quem vê.** O Painel exige a tela CRM (`canUseScreen(ctx, "crm")`), e a Fechadas exige a mesma (`guardArea(ctx, "crm")`).
O CRM não esconde oportunidades entre membros ("Minhas" é só um filtro), então a lista não mostra a ninguém algo que
o Painel e o quadro já não mostrem. Todas as leituras passam pelo `tenantDb`.

## 4. Serviços ganhos por região (PR 3)

- Cartão novo no bloco de rankings do Painel: **"Serviços ganhos por região"**, com a legenda "vendas ganhas no período,
  pela cidade do cliente".
- Consulta nova `getWonByRegion(org, intervalo, funil)` em `dashboard-extra.ts`:
  - as ganhas do intervalo (`closedIn`) e do funil, com o teto `RANKING_SCAN`;
  - agrupa por cidade, com a mesma chave e o mesmo rótulo de `getTopLocations`; dentro de cada cidade, por
    `productServiceId`;
  - devolve as 6 cidades de maior valor, cada uma com o total, a quantidade e os 3 serviços de maior valor (nome do
    catálogo, mesmo inativo; "Sem serviço" quando não há).
- Na tela, cada cidade é uma linha com a barra do valor, e embaixo vão os 3 serviços: "Reforma R$ 80.000,00 · 2".
  O cartão segue o `@container` dos rankings atuais, para não estourar em cartão estreito.

## 5. Testes e conferências

Antes de cada commit rodam os 5 checks de sempre, mais o `check:obras` e o `check:page-guards`.

| PR | Conferência |
|---|---|
| 1 | Check puro do resolvedor: datas inválidas, `from > to`, 31/02, só um lado, início 03:00Z e fim 03:00Z do dia seguinte; `valueFromProduct`. Check de banco: uma ganha às 23:30 de Brasília do dia "até" entra, e uma à 00:00 do dia seguinte fica fora, em todas as consultas do Painel. Os testes de `check-dashboard-funnel-db.ts` continuam passando. |
| 2 | Check de banco: a quantidade da lista = a quantidade do cartão, no mesmo intervalo e funil; uma ganha de outra empresa nunca aparece; um funil de outra empresa é ignorado; a paginação não repete nem perde linhas. |
| 3 | Check de banco: agrupamento por cidade e serviço, "Sem serviço", "Sem cidade", ordem por valor, os limites de 6 e 3. |

Cada PR tem as mutações no alvo, cada uma derrubando o seu teste. Tem também a conferência na tela local, no Chrome de
automação com o OK do Eduardo, e, depois do merge, o teste em produção numa empresa de teste, nunca numa empresa com dados reais.

## 6. Fora deste pacote

- Categoria de serviço no catálogo, ou regiões definidas pela empresa: só se a direção pedir. Aí entra migration, e o
  guia 03 vale.
- Endereço próprio da oportunidade (o local do serviço, diferente da sede do cliente).
- Período livre nas metas e na tendência.
- Itens da proposta aceita como "serviço ganho".
