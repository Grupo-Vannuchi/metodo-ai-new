# Módulo Orçamentos (etapa 4, parte 2 de Obras) — design

Data: 08/12/2026. Segunda parte da etapa 4 do roteiro de Obras ([spec da etapa 1](2026-12-01-obras-etapa-1-design.md)).
A parte 1, o custo da obra, está no ar desde 08/12/2026 (#342 e #344). A §8 dela deixou para esta parte "o orçamento
com composições, catálogo de recursos, SINAPI e o previsto por insumo e quantidade"
([spec da parte 1](2026-12-07-obras-etapa-4-custo-design.md)).

A forma mudou no desenho: em vez de um catálogo dentro de Obras, é um **módulo próprio, Orçamentos**, que alimenta a
Proposta do CRM e o previsto da obra. Nas palavras do Eduardo: "esse módulo de orçamento de civil deve ser em separado
como módulo pois não é para toda empresa a e específico de civil".

**Nome:** o módulo é **Orçamentos**. O ERP de referência não é citado em código, i18n, commit ou PR.

**Parecer do auditor (08/12, sobre `15742ee`): APROVADA COM 5 AJUSTES, já incorporados.** Os ajustes:
- o código do orçamento (§3);
- o teto de linhas, decidido pelo Eduardo: 5.000 (§3);
- a memória e o tempo de cada fatia (§2);
- os elos sem FK com o CRM (§3 e §6);
- a trava ao apagar o mês (§2).
Também entraram os nits: o regime obrigatório em cada orçamento, o registro das duas FKs entre módulos no guia 03 e a
numeração da proposta anotada para a fila. Os pontos da §10 foram aceitos. Cada seção já tinha passado por ele
durante o desenho.

**Atualização de 10/12:** a numeração da proposta foi corrigida no #355 (09/12), e o "Gerar proposta" usa a mesma
função da "Nova proposta" (§4). A nota da fila saiu da §9.

## Como é hoje

- **O previsto da obra mora no cronograma:** `ObraActivity.budget` (Decimal 14,2) fica na folha, e o grupo soma os
  filhos ([schedule.ts:194](../../../src/lib/obras/schedule.ts)). A folha sem as duas datas é "undated", e ela **não
  guarda valor**. Isso aparece em quatro lugares:
  - o `buildSchedule` devolve `budget: null` para ela (schedule.ts:150-170);
  - o `datesOf` zera o valor sem datas ([actions/obra-activities.ts:82](../../../src/app/actions/obra-activities.ts));
  - o zod recusa valor sem data de início ([validations/obra-activity.ts:24](../../../src/lib/validations/obra-activity.ts));
  - a importação de planilha exige as duas datas na folha (`dateMissing`,
    [schedule-import.ts](../../../src/lib/obras/schedule-import.ts)).
- **Os limites do cronograma** são 500 itens, 4 níveis e 160 caracteres no nome (schedule.ts:11-13).
- **O `importSchedule`** (actions/obra-activities.ts:312) é só de admin:
  - recusa a importação com `has_progress`, `has_requests` e `has_costs`;
  - pede `replace` (`needs_confirm`) quando a obra já tem cronograma;
  - toma o `lockObraSchedule` e grava um `createMany` por nível.
- **A aba Custos (6b)** compara o previsto das folhas ([cost.ts:91](../../../src/lib/obras/cost.ts)) com o
  comprometido e o gasto. A curva S financeira ([scurve.ts](../../../src/lib/obras/scurve.ts)) usa o valor das
  atividades. O `activityWeights` pondera o avanço físico pelo valor quando todas as atividades têm valor.
- **A obra** tem `contractValue` e `opportunityId`, a origem no CRM, gravada só na criação. O `createObra` é só de
  admin.
- **A Proposta do CRM** ([actions/proposals.ts](../../../src/app/actions/proposals.ts)):
  - tem itens planos e sem unidade, com `quantity` e `unitPrice` em Decimal(14,2);
  - o `computeTotals` arredonda a quantidade e o preço a 2 casas (`money()`, linha 60);
  - o `updateProposal` apaga e recria **todos** os itens a cada salvar;
  - o zod limita a 100 itens;
  - o [document.ts](../../../src/lib/proposals/document.ts) imprime Item | Qtd. (até 2 casas) | Valor unit. | Total;
  - o detalhe mostra a quantidade crua (`proposals/[id]/page.tsx:166`);
  - o "mais orçados" do painel lê as 20.000 linhas mais recentes (`getTopProducts`, dashboard-extra.ts:88 e :109);
  - a IA recebe todos os itens no texto (`ai-scope.ts:84`);
  - o formulário oferece preencher os itens por IA (`proposal-form.tsx`, campo `items`).
- **Não existe** SINAPI nem orçamento no sistema.
- **Módulo em prévia:** a flag `preview` em [modules.ts](../../../src/config/modules.ts), com as empresas em
  `PREVIEW_MODULES_ORG_IDS`, como Obras.

### O arquivo SINAPI (conferido no arquivo real de 10/2026)

- **Formato.** Desde 2025, a Caixa publica **um arquivo nacional por mês**, `SINAPI_Referência_AAAA_MM.xlsx`
  (13,8 MB), sem escolha de estado.
- **As abas:**
  - **ISD, ICD e ISE:** os insumos sem desoneração, com desoneração e sem encargos. São 5.038 linhas de dados com as
    colunas Classificação, Código, Descrição, Unidade, Origem do preço (C ou CR) e uma coluna por UF.
  - **CSD, CCD e CSE:** as composições, 10.710 linhas, com Grupo, Código, Descrição, Unidade e, para cada UF, Custo
    e %AS.
  - **Analítico:** as receitas. São 10.710 cabeças, sem "Tipo Item", cada uma seguida dos seus itens: 34.821
    composições-filhas e 22.275 insumos. As colunas são Grupo, Código da composição, Tipo Item, Código do item,
    Descrição, Unidade, Coeficiente e Situação.
  - **Menu e Busca:** não são usadas.
- **As linhas:**
  - linha 3: "Mês de Referência: | 10/2026";
  - linha 4: o rótulo "(SEM DESONERAÇÃO)" ou "(COM DESONERAÇÃO)", conferido em ISD/CSD e ICD/CCD;
  - linha 10: o cabeçalho (nas abas de composição, a sigla da UF fica na linha 9);
  - linha 11 em diante: os dados.
- **O código da composição** em CSD e CCD vem numa fórmula HYPERLINK **sem valor guardado**. O código é o último
  argumento do texto da fórmula.
- **Os números:** o coeficiente tem até 7 casas, o preço tem 2 casas, e a receita dentro de receita chega a 5 níveis.
  Em SP, nenhum insumo vem sem preço nas abas de preço. Em outras UFs, alguns vêm vazios.
- **O custo publicado não sai igual pela receita.** Em SP sem desoneração, com as filhas pelo custo publicado:
  1.283 composições batem, 2.395 diferem em 1 centavo e 4.839 diferem em até R$ 1. A Caixa calcula com casas que não
  publica.
- **Composições sem custo:** em SP, **2.194 de 10.710 composições têm custo publicado zero**, nos dois regimes. Elas
  usam um dos 1.330 insumos "SEM PREÇO", que só existem no Analítico. Conferido: nelas o publicado é 0, e não o custo
  sem o insumo.
- **Os outros três arquivos** do pacote (famílias e coeficientes, manutenções, mão de obra) não são usados.

### Medições (arquivo real, SP, os dois regimes)

- **Leitura**, medida pelo auditor:
  - inteira (`wb.xlsx.load`, o único modo do exceljs no navegador): 11,8 s, com pico de 2.542 MB;
  - em partes (`WorkbookReader`, que só existe no Node): 6,7 s, com pico de 263 MB;
  - na minha medição, com a extração: 6,8 s, com pico de 317 MB.
  - O `dist/exceljs.js` 4.4.0 não tem `WorkbookReader`.
- **Gravação** no Postgres local, em tabelas temporárias, com lotes de 1.000 linhas:
  - 15.748 itens em 0,8 s;
  - 31.496 preços em 0,8 s;
  - 57.096 linhas de receita em 1,6 s;
  - total de 3,2 s, com o pior lote em 91 ms.
  - No Supabase, soma-se a latência de rede de uns 100 lotes. O plano fixa o tamanho da fatia com folga.
- **A fatia, medida no 7b-2** (11/12/2026; arquivo real, 27 estados, os dois regimes; Postgres local no Windows;
  `npm run measure:sinapi`):
  - 20 s por fatia: 3 fatias, a maior com 20,2 a 20,5 s (três rodadas); 5 s por fatia: 10 fatias, as mesmas linhas;
  - gravado: 54 tabelas, 17.078 itens, 57.096 linhas de receita e 850.392 preços;
  - pico de 561 a 592 MB de RSS no processo (três rodadas), até uns 490 MB acima da base; a leitura sozinha passa
    de 250 MB, porque cada fatia relê o arquivo do começo (as abas lidas têm de 5,6 a 23,4 MB de XML descompactado);
  - a limpeza de uma importação que falhou no último passo: de 1,5 a 3,8 s;
  - no banco (dados e índices, `pg_total_relation_size`, a partir das tabelas vazias e compactadas): a importação
    inteira ocupa uns 268 MB, sendo 241,9 MB de preços (4,5 MB por estado e regime), 7,9 MB de cadastro e 18,5 MB de
    receita (os dois, uma vez por mês: 26,4 MB). O limite do plano do banco entra na conta do PR do 7b-2;
  - são números do Windows local, não da Hostinger. A conta com o limite de memória da conta está no plano do 7b-2.
- A gravação por `createMany` prendia a memória (pico de 1,1 GB): o Prisma 6.19.3 guarda as últimas 100 entradas do
  log de depuração, cada uma com o plano inteiro da consulta. As linhas do arquivo vão por `INSERT ... SELECT FROM
  unnest(...)` (plano do 7b-2, D22).

## Decisões do Eduardo (08/12/2026)

Saíram da caixa de perguntas e do chat, seção a seção. Cada uma foi repassada ao auditor, que devolveu ao Eduardo a
"auditoria" do que entra e de como funciona, pela regra que o Eduardo deu em 08/12.

1. **Origem:** "Os orçamentos e pela Sinapi e últilizamos de São Paulo mas precisa ter essa escolha para cada estado e
   a opção de ser onerada e desonerada". Cada empresa sobe a sua tabela, e nada é exclusivo da Vannuchi.
2. **Módulo próprio**, separado de Obras.
3. **"Antes da obra":** o orçamento nasce na fase comercial. Aprovado, ele gera a Proposta (com CRM) e vira o previsto
   (com Obras).
4. **1ª versão "Básico primeiro":**
   - entra: subir o SINAPI, montar com os serviços do SINAPI, ajustar o preço de um insumo, BDI único, gerar a
     Proposta e virar o previsto;
   - fica para depois: composições próprias completas, BDI por etapa e custo por quantidade.
5. **Impostos em % separado do BDI.** Quem orça na empresa piloto: "É isso mesmo, só que o BDI e o imposto tem que ser ajustável por mim,
   entendeu? Porque isso pode alterar." Então há um padrão por empresa, ajustável em cada orçamento.
6. **Cada orçamento fica no mês dele.**
7. **O custo da composição é o publicado pela Caixa** ("Usar o da Caixa").
8. **A composição "sem custo"** fica marcada na busca, a pessoa informa o preço que falta, e o orçamento não é aprovado
   enquanto houver uma ("Pode ser assim").
9. **A tabela:** um arquivo nacional por mês; a pessoa marca os estados e os regimes; a leitura é no servidor; o
   arquivo é apagado no fim; o "sem encargos" fica fora ("Está certo").
10. **A Proposta:** com a coluna "Un." ("Coluna Un."). Só o orçamento aprovado gera, no nível que a pessoa escolhe, ao
    centavo e travada ("Está certo").
11. **O previsto da obra é o custo** ("O custo"), e a Seção 5 inteira foi aprovada ("Está certo").
12. **Três respostas da correção da Seção 5:**
    - a atividade sem datas pode ter previsto ("Permitir valor sem datas");
    - a obra nova recebe o preço de venda como valor do contrato ("Sim, preço de venda");
    - a proposta ganha a aba "Orçamento" só de leitura ("Aba só de leitura").
13. **O item livre entra** ("Entra"). A Seção 6, os testes e as 5 partes também foram aprovados ("Está certo").
14. **Sem regime padrão:** o regime vem da tabela escolhida em cada orçamento, porque quem orça na empresa piloto usa
    os dois.
15. **O teto de linhas por versão:** "deixa 5.000". O limite conta linhas (etapas, subetapas e serviços), não
    caracteres, e vale para qualquer obra. O Eduardo perguntou se o limite podia variar pelo porte da obra. Não
    entrou, porque um limite menor não deixa nada mais rápido.

## 1. O módulo e quem usa

- **O módulo:** `orcamentos`, "Orçamentos", **em prévia** (`preview: true`) como Obras. Até ficar pronto, só as
  empresas de `PREVIEW_MODULES_ORG_IDS` o veem. O preço na Loja fica para a saída da prévia.
- **Funciona sozinho**, sem CRM e sem Obras. O server resolve o `hasModule(...)` e passa por prop:
  - com o CRM, aparecem "Gerar proposta" e a aba "Orçamento" da proposta;
  - com Obras, aparece "Virar previsto da obra".
- **Duas telas gateáveis:**
  - `orcamentos`: a lista e o orçamento;
  - `sinapi`: "Tabelas SINAPI".
  - Cada página chama o `guardArea` logo depois do `requireOrgContext` (o `check:page-guards` cobra).
- **Quem faz o quê:**
  - montar e editar um rascunho: quem tem a tela `orcamentos`;
  - apagar o rascunho e apagar o orçamento que nunca teve versão aprovada: quem tem a tela `orcamentos`, com
    confirmação (decisão do auditor, 15/12: quem edita o rascunho já pode apagar todas as linhas dele);
  - aprovar, subir uma tabela e apagar uma tabela: OWNER/ADMIN, como criar obra e aprovar RDO;
  - gerar a proposta: quem tem as telas `orcamentos` e `proposals`;
  - virar o previsto: OWNER/ADMIN, com a tela `obras`, a mesma porta do `importSchedule` e do `createObra`.
- **O padrão da empresa:** BDI % e Impostos %, definidos por OWNER/ADMIN na tela Orçamentos. Eles vêm preenchidos em
  todo orçamento novo.

## 2. A tabela SINAPI

### Como sobe

1. **A escolha.** Na tela "Tabelas SINAPI", só OWNER/ADMIN. A pessoa escolhe o arquivo do mês e marca os estados e os
   regimes:
   - "Onerado (sem desoneração)" = ISD/CSD;
   - "Desonerado (com desoneração)" = ICD/CCD.
   A tela lembra a última escolha da empresa.
2. **O envio.** O arquivo vai a uma **rota nova** em `src/app/api/`, e o guia 05 vale inteiro. A rota copia o padrão
   de [obras/[id]/files/route.ts](../../../src/app/api/obras/[id]/files/route.ts):
   - `getOrgContext`;
   - a tela `sinapi` com o módulo, e OWNER/ADMIN;
   - o `declaredTooLarge` antes de ler o corpo, com teto de 30 MB;
   - só .xlsx: o tipo declarado e a assinatura ZIP ("PK");
   - o `putPrivate`.
   Ela cria o registro da importação.
3. **As fatias.** O processamento anda em fatias, que o cliente chama (server action). Cada fatia faz trabalho
   limitado e a tela mostra o progresso: enviado → lendo → pronta/erro.
   - A fatia lê o arquivo do armazenamento privado (`readPrivateBytes`) e grava em lotes.
   - Como a leitura em partes não pula linhas, cada fatia relê até a aba e a linha de retomada.
   - **Uma fatia por vez no servidor inteiro.** Cada fatia soma uns 490 MB ao processo Node que atende todas as
     empresas (medido no Windows local, ver "Medições").
     - A fatia toma `pg_try_advisory_xact_lock(hashtext('sinapi_slice'))`.
     - Quem não pega a trava responde "aguarde", e o cliente tenta de novo em alguns segundos.
     - Assim, duas empresas importando juntas não dobram o pico.
   - **Tempo por fatia:** a fatia para com folga antes do limite de request do Passenger e grava onde parou.
   - O plano do 7b-2 mediu o RSS do processo durante a fatia (ver "Medições").
4. **A validação, na 1ª fatia.** O arquivo é recusado, com o motivo, se:
   - faltar uma das abas ISD, ICD, CSD, CCD ou Analítico;
   - o cabeçalho da linha 10 não for o esperado;
   - o rótulo da linha 4 de alguma aba não bater com o regime;
   - o mês não estiver na linha 3. O mês é lido do arquivo, nunca digitado.
5. **Só vale inteira.** Até a importação ficar pronta, as linhas gravadas ficam presas ao registro e invisíveis para o
   orçamento. Se der erro, elas são apagadas.
6. **O arquivo é apagado no fim**, com sucesso ou erro (`deleteMedia`). Só ficam os preços, os custos e as receitas.
7. **A importação abandonada.** Depois de 2 h sem fatia nova, ela vira "erro (abandonada)", e as linhas e o arquivo
   são apagados. A conferência acontece ao abrir a tela e ao começar uma importação da empresa, sem cron novo.
8. **Duas importações ao mesmo tempo.**
   - Cada fatia toma um `pg_advisory_xact_lock` por empresa + mês, e o índice único (empresa, mês, UF, regime) é a
     segunda rede.
   - Uma importação do mesmo mês em andamento é recusada, com aviso.
   - Num mês já importado, só se marcam os pares estado + regime que faltam. Os que já existem aparecem marcados e
     travados, e o cadastro e a receita do mês não são regravados (§10, item 1).
     - Na 1ª fatia, o sistema confere se o arquivo é do mesmo mês e se o Analítico tem o mesmo número de composições
       do que já está gravado.
     - Se divergir (a Caixa republicou o mês), a importação é recusada com aviso.
   - Para substituir um par, apaga-se o antigo antes, e só sem orçamento usando.
9. **O arquivo vem de fora.**
   - A fórmula é lida como texto e nunca avaliada.
   - Uma célula fora do formato é erro da importação, com a aba e a linha, nunca uma linha pulada em silêncio.
   - Os textos são cortados no máximo do campo.

### O que se guarda

- **Por mês, da empresa:**
  - o cadastro dos itens: insumos e composições, com código, descrição, unidade e grupo;
  - a receita (o Analítico).
- **Por mês + UF + regime**, o que a tela chama de "uma tabela":
  - o preço de cada insumo, com vazio = sem preço;
  - o custo publicado de cada composição, com 0 = "sem custo".
- **A lista**, para cada tabela, mostra:
  - estado, mês e regime;
  - o número de insumos e de composições, e quantas estão "sem custo";
  - quem subiu e quando;
  - quantos orçamentos a usam.

### Regras

- A tabela é única por empresa + mês + UF + regime.
- Ela só pode ser apagada se nenhuma versão de orçamento a usa (FK `Restrict`).
- Apagar a última tabela de um mês apaga também o cadastro e a receita desse mês.
  - A exclusão toma a **mesma trava** da importação (empresa + mês), na mesma transação.
  - Sem isso, uma importação que completa um par do mês correria com a exclusão e ficaria com preços sem cadastro.
- O ISE/CSE e os outros três arquivos ficam fora.

## 3. O orçamento

### Cabeçalho

- **O código:** "0001/26", sequencial por empresa e ano de Brasília, pelo ajudante comum das numerações anuais
  (`takeYearlyNumber`, `src/lib/crm/yearly-number.ts`, o mesmo da oportunidade e da proposta):
  - o maior `seqNumber` do ano de Brasília (`seqYear`) + 1, nunca uma contagem;
  - sob `pg_advisory_xact_lock(hashtext('budget_code:<org>'))`, na transação que cria o orçamento;
  - `@@unique([organizationId, seqYear, seqNumber])` e `@@unique([organizationId, code])` como segunda rede, com nova
    tentativa no P2002, fora da transação.
- **O título.**
- **O cliente:**
  - com o CRM, a oportunidade, de onde vêm a empresa e o contato, ou a empresa e o contato direto;
  - sem o CRM, o nome do cliente em texto.
- **Os elos com o CRM** (`opportunityId`, `companyId`, `contactId`) são ids entre módulos, sem FK, pela convenção.
  Como a oportunidade, a empresa e o contato podem ser excluídos:
  - a leitura mostra "oportunidade removida" (ou "empresa removida", "contato removido"), sem quebrar;
  - "Gerar proposta" com o elo órfão gera a proposta sem o vínculo e avisa;
  - "Criar obra a partir do orçamento" grava `null` no `opportunityId` órfão;
  - há um caso no ponta a ponta.
- **A tabela do orçamento:** estado + mês + regime, escolhida entre as tabelas prontas da empresa. É obrigatória, e
  não há regime padrão: cada orçamento escolhe o seu.
- **BDI % e Impostos %:** vêm do padrão da empresa e podem ser editados. Os limites são 0 ≤ BDI ≤ 100% e
  0 ≤ Impostos ≤ 50%, validados no zod e testados no check. Com Impostos em 100%, a conta dividiria por zero.
- **O cabeçalho e as versões** (decisão de 14/12, plano do 7c-1): o título e o cliente ficam no orçamento e valem
  para todas as versões (a versão aprovada passa a mostrar o título novo); o BDI, os Impostos e a tabela são da
  versão. O cabeçalho só se edita com um rascunho aberto, numa transação: primeiro o rascunho, condicionado ao
  `version` (`conflict` se outra pessoa gravou antes), e só depois o título e o cliente.

### Estrutura

- **Os grupos** (etapas e subetapas) vão até 4 níveis, como o cronograma. Os serviços ficam nas pontas e podem chegar
  ao nível 5.
- **O teto é de 5.000 linhas por versão**, entre etapas, subetapas e serviços (`BUDGET_MAX_NODES`, decisão 15).
  - O plano do 7c mede o cálculo e a tela com 5.000 linhas.
  - Se a tela ficar lenta, ela abre com as etapas recolhidas.
- **Cada serviço** é de um destes três tipos:
  - uma **composição** SINAPI;
  - um **insumo** SINAPI;
  - um **item livre**.
- **A busca** procura pelo código ou pela descrição, na tabela do orçamento. A composição "sem custo" aparece marcada
  na busca, **antes** de a pessoa escolher.
- **A quantidade** é maior que zero, com até 3 casas.
- **O item livre** serve para projetos, taxas, mobilização e equipamento especial.
  - A descrição, a unidade e o custo unitário são digitados.
  - Ele não tem receita, então o ajuste de insumo e o "sem custo" não se aplicam.
  - O custo precisa ser maior que zero para aprovar.

### O custo unitário (a "foto")

- **A foto.** O custo unitário é guardado na linha quando o serviço entra. Ele só muda pelo ajuste de insumo ou pela
  atualização de mês, que gera uma nova versão.
- **A composição** usa o **custo publicado** da tabela. Com insumos ajustados no orçamento, a conta é: publicado +
  Σ (quantidade explodida do insumo na composição × (preço do orçamento − preço da Caixa na mesma UF e regime)).
  - A quantidade explodida é o produto dos coeficientes pelos níveis da receita.
  - A conta é feita em decimal (`Prisma.Decimal`), sem arredondar no meio, e o resultado é arredondado a 2 casas uma
    vez só, no fim.
- **A composição "sem custo"** (publicado 0) tem o custo calculado pela receita:
  - os insumos, pelo preço do orçamento (o da Caixa ou o ajustado);
  - as filhas com custo, pelo publicado delas, mais os ajustes;
  - as filhas "sem custo", pela própria receita, de forma recursiva e com detecção de ciclo.
  - Enquanto faltar o preço de algum insumo da receita, a linha continua "sem custo" e o orçamento não é aprovado.
- **O insumo SINAPI** como serviço usa o preço do orçamento (o da Caixa ou o ajustado). Sem preço naquela UF, ele fica
  "sem custo", com a mesma regra.

### Ajustar o preço de um insumo

- **A lista "Insumos do orçamento"** mostra cada insumo usado, tanto pelas receitas explodidas quanto pelos insumos
  diretos.
  - Para cada um: a quantidade total, o preço da Caixa e o preço do orçamento, em ordem de valor.
  - Os insumos sem preço aparecem em destaque.
- **Trocar o preço** marca o insumo como "ajustado" e recalcula só as linhas do orçamento que o usam. O cadastro da
  tabela nunca muda.

### As contas (ao centavo)

- custo da linha = round(qtd × custo unitário, 2).
- PU de venda = round(custo unitário × (1 + BDI) ÷ (1 − Impostos), 2).
- preço da linha = round(qtd × PU de venda, 2).
- grupo = Σ das linhas abaixo (custo e preço); total = Σ dos grupos.
- impostos = round(preço total × Impostos, 2); BDI em R$ = preço total − custo total − impostos.
- Os totais aparecem por grupo e no orçamento: custo, BDI, impostos e preço final.
- É a conta "por dentro": o imposto incide sobre o preço de venda. A conta "por fora" pode vir depois.
- Com o PU arredondado antes de multiplicar, a Proposta em qualquer nível fecha ao centavo (§4).

### Versões

- **O fluxo:** Rascunho → **Aprovar** (OWNER/ADMIN). A versão aprovada é imutável.
- **Aprovar exige:**
  - nenhuma linha "sem custo";
  - nenhuma linha "não encontrado";
  - o item livre com custo maior que zero;
  - ao menos um serviço;
  - nenhuma etapa ou subetapa sem serviço abaixo dela (resposta do Eduardo, 14/12: "Bloquear a aprovação"), com a
    mensagem "A etapa X está vazia: preencha ou apague".
- **A nova versão** é uma cópia da última versão, em rascunho, com os ajustes de insumo dela. Cada orçamento tem no
  máximo um rascunho aberto. O rascunho pode ser apagado; a versão aprovada, não.
- **Apagar o orçamento** (resposta do Eduardo, 14/12: "Pode, com confirmação"): só o que nunca teve versão aprovada,
  com confirmação. Ele some da lista; se era o último número do ano, o próximo reaproveita o número. Com uma versão
  aprovada, o que se apaga é o rascunho.
- **"Atualizar para outro mês"** troca a tabela (outro mês, estado ou regime). Com rascunho aberto, troca no próprio
  rascunho; sem rascunho, cria um a partir da última versão aprovada (resposta do Eduardo, 14/12: "Trocar no próprio
  rascunho"):
  - recalcula os custos pela tabela nova; o nome e a unidade das linhas vêm do mês novo (a foto é da tabela nova);
  - mantém os ajustes dos insumos que existem no cadastro do mês novo e avisa quais foram mantidos; o ajuste de um
    código que não existe no mês novo é removido e entra no aviso (decisão do auditor, 15/12). Voltar ao mês antigo
    traz as linhas de volta, mas não esses ajustes;
  - a composição ou o insumo que não existe na tabela nova fica "não encontrado em <mês>", o que bloqueia a aprovação
    e entra no aviso.
- **Sem desconto** na 1ª versão: a margem se ajusta pelo BDI.
- **Edição simultânea:** a versão tem um campo `version`, e cada gravação usa `updateMany` condicionado a ele. Quem
  salvou com a versão velha recebe `conflict`, como na compra e no RDO.

## 4. Gerar a Proposta

- **Quando aparece.** "Gerar proposta" só existe em versão **aprovada**, com o CRM instalado e para quem tem as telas
  `orcamentos` e `proposals`. Cada versão gera uma proposta. Depois de gerada, o botão vira "Abrir proposta". Se a
  proposta for apagada, dá para gerar de novo.
- **O nível**, escolhido na hora: etapas, subetapas ou serviços.
  - Cada nó do nível escolhido vira uma linha. Um serviço mais raso que o nível entra como está.
  - O nome leva o código ("1.2 Estrutura").
  - Uma etapa ou subetapa entra com quantidade 1 e o preço total do nó.
  - Um serviço entra com a quantidade, a unidade e o PU de venda.
- **A proposta nasce em rascunho**, ligada à oportunidade, à empresa e ao contato do orçamento.
  - O código vem do `takeProposalNumber` ([proposal-code.ts](../../../src/lib/crm/proposal-code.ts), #355), o mesmo
    da "Nova proposta": o ano de Brasília, o maior do ano + 1, sob a trava `prop_code:<org>`, na mesma transação do
    insert, com o índice único (empresa, ano, número) como segunda rede.
- **Ao centavo:** Σ qtd × PU da proposta = total do orçamento, em qualquer nível (§3, as contas).
- **Travada no servidor:**
  - `Proposal.budgetVersionId` (FK com `onDelete: NoAction`, índice único) marca a proposta gerada. Com ele
    preenchido, o `updateProposal` **ignora** os itens e o desconto da entrada e mantém os guardados, sem `deleteMany`
    e sem `createMany`.
  - O formulário, no lugar do editor de itens, mostra o aviso "Gerada pelo orçamento X vN", a contagem, o total e o
    link para o detalhe (plano 7d, D6: carregar milhares de linhas no formulário só para ler pesa); e sem o campo de
    itens da IA. O detalhe mostra até 200 itens; o documento, todos (a prova da Task 5 do 7d: com 4.890 itens, o
    HTML do detalhe levou 20,8 s no dev).
  - Continuam editáveis: título, texto, cliente, validade, layout e status. O envio e o aceite seguem como hoje,
    inclusive a automação `proposal_accepted`.
  - O desconto fica 0.
  - Com a FK, uma versão (ou um orçamento) que gerou proposta só pode ser apagada depois que apagarem a proposta.
    Com `SetNull`, a proposta seria destravada em silêncio, e o `money()` arredondaria 12,345 para 12,35. `NoAction`
    (e não `Restrict`) confere no fim do comando (plano 7d, P1). Nem `proposals` nem `budgets` têm FK para
    `organizations`: quem limpa uma empresa apaga as propostas antes dos orçamentos.
- **Sem o limite de 100 linhas:** quem escreve a proposta gerada é o módulo, não o formulário, e a trava impede a
  regravação.
- **A unidade:** `proposal_items.unit`, opcional. O documento mostra a coluna **"Un."** só quando algum item tem
  unidade, então as propostas feitas à mão não mudam.
- **A quantidade com 3 casas:**
  - `proposal_items.quantity` passa a DECIMAL(15,3), uma mudança que alarga a coluna sem perder dado (o (14,3)
    estreitaria a parte inteira de 12 para 11 dígitos; plano 7d, D9);
  - o documento e o detalhe mostram até 3 casas: o detalhe pelo idioma da tela; o documento em pt-BR (o detalhe hoje
    mostra o número cru, e "12.345" se leria doze mil);
  - o `money()` da proposta feita à mão não muda.
- **A aba "Orçamento"** da proposta gerada é só de leitura:
  - mostra a versão e a situação para quem tem a proposta;
  - **com a tela `orcamentos`**, mostra também o total de custo e de venda, o BDI, os impostos e o link "Abrir
    orçamento X vN".
  - A margem é resolvida no servidor e nem é enviada a quem não tem a tela.
- **O "mais orçados" do painel** deixa de contar as propostas geradas (`proposal: { budgetVersionId: null }` no
  `getTopProducts`). Senão, elas tomariam o ranking e a janela de leitura.
- **A IA da proposta gerada** recebe só as linhas do nível de etapa, até 50, e depois delas "e mais N itens".

## 5. Virar o previsto da obra

### 5.1 Mudança de regra do cronograma (etapa 2)

A regra nova é que **a folha sem datas pode ter valor previsto**. É uma mudança explícita na regra da etapa 2, entregue
sozinha no PR 7a.

- O `buildSchedule` passa a levar o `r.budget` da folha undated, e o grupo soma.
- A aba Custos conta esse valor desde o primeiro dia (`obraCost`).
- A curva S continua só com as atividades datadas, e ganha o aviso "R$ X ainda sem datas, fora da curva".
- O `activityWeights` não muda, porque só olha as atividades com datas.
- Sai o refine de `validations/obra-activity.ts:24`, e o `datesOf` deixa de zerar o valor sem datas.
- O formulário do item aceita valor sem datas.
- A importação de planilha segue a regra nova:
  - folha sem as duas datas = undated, que pode ter valor;
  - folha com uma só das datas continua sendo erro.
- Virar grupo (`CLEARED`) continua limpando as datas e o valor.
- Compra e lançamento continuam ligados só a atividade **com** datas (o 6a não muda). Os custos entram depois das
  datas.
- **Quem lê o valor do undated hoje:**
  - `schedule.ts`: o `buildSchedule` e a soma do grupo;
  - `cost.ts`: o previsto;
  - `scurve.ts`: a financeira e o `withoutBudget`;
  - `schedule-view.tsx` e `schedule-item-form.tsx`;
  - `actions/obra-activities.ts`: o `datesOf`;
  - `schedule-import.ts`;
  - `queries/obra-activities.ts`.
  O plano confere cada um.

### 5.2 O botão

- **Quando aparece.** "Virar previsto da obra" só existe em versão **aprovada**, com Obras instalado e para
  OWNER/ADMIN com a tela `obras`.
- **O destino:**
  - uma obra existente, com as obras da mesma oportunidade do orçamento primeiro;
  - ou **"Criar obra a partir do orçamento"**, que preenche nome, empresa, contato, `opportunityId` e **o valor do
    contrato = o preço de venda** do orçamento. Ela abre o formulário da obra já preenchido, como o "Criar obra" da
    oportunidade ganha: a pessoa completa endereço, datas e responsáveis, e ao salvar a obra e o cronograma nascem
    juntos, numa transação (E1 do Eduardo, 21/12, no plano 7e).
  - Numa obra existente, o sistema mostra a diferença entre o valor do contrato e o preço do orçamento, e a pessoa
    decide se troca.
  - Na versão aprovada, "Previsto em <obra>" lista as obras que ela virou previsto, para quem tem a tela `obras`
    (E2 do Eduardo, 21/12).
- **O que vira atividade:**
  - a estrutura vira atividades **sem datas**, e as datas vêm depois, em Planejamento;
  - o nome é "código + descrição", cortado em 160 caracteres com "…";
  - **o previsto de cada folha = o custo da linha**, sem BDI e sem impostos: é o que a obra compara com as compras e
    as despesas.
  - O previsto passa a ponderar a curva S física quando todas as atividades têm datas e valor.
- **As travas são as mesmas do `importSchedule`**, com a checagem e o `lockObraSchedule` reaproveitados, sem cópia:
  - `has_progress`, `has_requests`, `has_costs`;
  - `needs_confirm` para substituir um cronograma que já existe.
  - Depois que a obra começou, o orçamento não substitui mais o cronograma. Atualizar no lugar fica fora (§9).
- **O limite de 500 itens e 4 níveis:**
  - se o orçamento couber, vira 1:1;
  - senão, a pessoa escolhe o nível de corte (o padrão é o mais fundo que cabe), e o nó desse nível vira folha com
    previsto = Σ do custo abaixo dele, com aviso;
  - o serviço do nível 5 é sempre cortado no 4.
- **O elo:** `Obra.budgetVersionId`, informativo ("Previsto do orçamento X vN"), com `onDelete: Restrict`.
  - A atividade não aponta para a linha do orçamento na 1ª versão.
  - O índice não é único: uma versão pode ser o previsto de mais de uma obra (plano 7e).
  - Importar uma planilha depois solta o elo, porque o cronograma deixa de vir do orçamento; criar, editar, mover e
    apagar atividade à mão o mantém (plano 7e, D5).

## 6. Dados e isolamento

Esboço. O plano de cada PR fixa os nomes.

```prisma
enum SinapiRegime { ONERADO DESONERADO }                  // ISD/CSD e ICD/CCD
enum SinapiImportStatus { UPLOADED READING READY FAILED }
enum SinapiItemKind { INPUT COMPOSITION }

// Importação: a fila das fatias. fileRef = "private:…", apagado no fim.
model SinapiImport { organizationId, month @db.Date, ufs String[], regimes SinapiRegime[], status, fileRef?,
                     cursor Json?, error?, lastSliceAt, createdById }
// Por mês da empresa: o cadastro e a receita.
model SinapiItem { organizationId, month, kind, code, description @db.Text, unit, group?, importId
                   @@unique([organizationId, month, kind, code]) }
model SinapiRecipeLine { organizationId, month, compositionCode, kind, itemCode, coefficient Decimal(18,7)
                         @@index([organizationId, month, compositionCode]) }
// Por mês + UF + regime: "uma tabela" e os preços dela.
model SinapiTable { organizationId, month, uf, regime, importId, ready Boolean, inputCount, compositionCount,
                    noCostCount, createdById  @@unique([organizationId, month, uf, regime]) }
model SinapiPrice { organizationId, tableId (Cascade), kind, code, value Decimal(14,2)?  @@unique([tableId, kind, code]) }

model Budget { organizationId, code, title, opportunityId?, companyId?, contactId?, clientName?, createdById
                @@unique([organizationId, code]) }
model BudgetVersion { organizationId, budgetId, number, status (DRAFT|APPROVED), sinapiTableId (Restrict),
                      bdi Decimal(5,2), tax Decimal(5,2), totalCost, totalPrice, version Int, approvedById?, approvedAt?
                      @@unique([budgetId, number]) }
model BudgetNode { organizationId, versionId, parentId?, position, kind (GROUP|COMPOSITION|INPUT|FREE), code?,
                   name, unit?, quantity Decimal(14,3)?, unitCost Decimal(14,2)?, noCost, notFound,
                   unitPrice Decimal(14,2)?, totalCost, totalPrice }
model BudgetInputPrice { organizationId, versionId, code, price Decimal(14,2)  @@unique([versionId, code]) }
model BudgetSettings { organizationId @unique, bdi, tax, lastUfs String[], lastRegimes SinapiRegime[] }

// CRM: Proposal.budgetVersionId String? @unique (NoAction); ProposalItem.unit String?; ProposalItem.quantity → Decimal(15,3)
// Obras: Obra.budgetVersionId String? (Restrict)
```

- Toda tabela nova carrega `organizationId`, entra em `TENANT_MODELS` e é lida pelo `tenantDb` (guia 03). O
  `check:isolation` passa a cobri-las.
- **As travas:**
  - a da importação e a de apagar o mês (`pg_advisory_xact_lock`) levam a empresa e o mês na chave;
  - a do código do orçamento leva a empresa;
  - a da fatia é global (`pg_try_advisory_xact_lock`), só para limitar a memória.
- **As duas FKs entre módulos** (`Proposal.budgetVersionId`, com `NoAction` desde o plano 7d, e `Obra.budgetVersionId`,
  com `Restrict`) são exceção à
  convenção sem FK, como o `requestItemId` do 5b, e ficam registradas no guia 03 com o motivo:
  - na proposta, a FK sustenta a trava;
  - na obra, ela guarda o elo informativo, que não pode ficar órfão.
- **Os elos com o CRM** do orçamento (`opportunityId`, `companyId`, `contactId`) seguem a convenção sem FK, com a
  leitura tolerante ao órfão (§3).
- **O volume:** SP com os dois regimes dá cerca de 15,7 mil itens, 31,5 mil preços e 57 mil linhas de receita por mês,
  por empresa. Apagar uma tabela que nenhum orçamento usa libera o espaço.
- **A rota nova** (§2) segue o guia 05.
- **As migrations** de 7b a 7e são aplicadas pelo Eduardo no Supabase antes do merge (`db execute` +
  `migrate resolve --applied`, guia 07).

## 7. Testes

- **`check:orcamentos`** (novo, sem banco; o guia 06 registra):
  - a leitura do arquivo: o rótulo da linha 4 de cada aba conferido com o regime, num arquivo sintético com os
    rótulos reais; o código tirado da fórmula HYPERLINK; o mês da linha 3; o arquivo recusado por aba faltando ou
    cabeçalho trocado;
  - o custo:
    - numa receita de 3 níveis escrita no teste, com ajuste de insumo, a quantidade explodida sem arredondamento no
      meio;
    - o "sem custo" recursivo, com ciclo;
    - o insumo sem preço;
  - as contas: o centavo nos três níveis da proposta (Σ qtd × PU = total); os limites de BDI e impostos (100% de
    impostos é recusado);
  - o corte em 500 itens e 4 níveis, e o serviço do nível 5;
  - o "atualizar para outro mês": os ajustes mantidos e o "não encontrado".
- **`check:obras`**, com casos novos da regra do 7a:
  - o undated com valor soma no grupo e entra no previsto da aba Custos;
  - ele fica fora do `activityWeights` e da curva S, com o aviso;
  - o `CLEARED` limpa o valor.
- **Ponta a ponta**, com o servidor local e os dados só no Postgres local, apagados no fim:
  - **importação:**
    - feita com um **xlsx sintético** no mesmo layout, gerado pelo teste: o arquivo da Caixa nunca vai para o
      repositório;
    - a abandonada vira erro e o arquivo é apagado;
    - duas importações do mesmo mês: uma só;
    - um par já importado aparece travado;
    - apagar uma tabela em uso é recusado;
  - apagar o mês enquanto uma importação completa um par dele espera a trava e não deixa preço sem cadastro;
  - um arquivo do mesmo mês com outro número de composições (republicado) é recusado;
  - **orçamento:**
    - aprovar com "sem custo", com "não encontrado" ou com item livre de custo 0 é recusado;
    - na edição simultânea, quem salva com a versão velha recebe `conflict`;
  - dois orçamentos criados ao mesmo tempo recebem códigos diferentes;
  - com a oportunidade excluída, a tela mostra "oportunidade removida", e a proposta e a obra saem sem o vínculo;
  - a versão com 5.000 linhas abre, e a de 5.001 é recusada;
  - **proposta:**
    - a soma fecha ao centavo nos três níveis;
    - salvar a proposta gerada não muda os itens, e o desconto é ignorado;
    - a coluna "Un." aparece;
    - apagar uma versão com proposta é recusado;
    - **sem a tela `orcamentos`, nenhum custo no HTML** da proposta;
    - o "mais orçados" não conta a proposta gerada;
  - **previsto:**
    - as quatro travas;
    - o corte no nível com aviso;
    - a obra nova com o valor do contrato preenchido;
    - o previsto aparece na aba Custos sem datas;
  - **isolamento:** a tabela, o orçamento e a proposta de outra empresa nunca aparecem.
- **Mutações** em cada PR, como no 6b. Cada mutação precisa cair no caso que deveria pegá-la.
- **A medição** com o arquivo real, local, foi feita antes do plano (ver "Medições"). O plano do 7b mede de novo a
  fatia.

## 8. Entrega em 10 PRs

Cada um segue: plano → auditor → código → ponta a ponta + mutações → PR em rascunho → auditor → o Eduardo junta.

- **7a — valor sem datas no cronograma** (§5.1): só Obras, sem migration. Pode ir ao ar antes, porque é útil sozinho.
- **7b — o módulo e as Tabelas SINAPI** (§1 e §2), em dois PRs, por sugestão do auditor (10/12):
  - **7b-1:** o módulo em prévia, as telas e guardas, a migration de todas as tabelas do SINAPI e a lista das
    tabelas. Com migration.
  - **7b-2:** a rota de envio, as fatias, as travas, a importação abandonada e a exclusão de tabela. Sem migration.
- **7c — o orçamento** (§3), em três PRs, por sugestão da Dev e com o OK do auditor (14/12):
  - **7c-1:** a migration de todas as tabelas do orçamento, a tabela SINAPI em uso protegida (`Restrict`), criar
    com o código, o cabeçalho (título, cliente, tabela, BDI e Impostos), a lista e o padrão da empresa. Com
    migration.
  - **7c-2:** montar e calcular: a árvore, a busca, os três tipos de serviço, o motor, os totais e a medida com
    5.000 linhas. Sem migration.
  - **7c-3:** ajustar o insumo, aprovar, as versões e "Atualizar para outro mês", em três PRs:
    - **7c-3a:** ajustar o insumo e a ordem da busca. Sem migration.
    - **7c-3b-1** (divisão do auditor, 15/12): a nova versão, aprovar, apagar o rascunho e o orçamento, ver uma versão
      antiga, a quantidade da lista de insumos e a busca pelo código em ordem numérica. Com migration: só o índice
      de `budget_nodes.parentId`, que a exclusão em cascata das linhas precisa.
    - **7c-3b-2:** "Atualizar para outro mês" e o "não encontrado" na tela. Sem migration.
- **7d — gerar a Proposta** (§4): a migration no CRM, a trava no `updateProposal`, a coluna "Un.", a aba "Orçamento",
  o "mais orçados" e a IA.
- **7e — virar o previsto da obra** (§5.2): `Obra.budgetVersionId`, a criação da obra e o corte. Com migration.

**A documentação vai no mesmo PR de cada parte:**
- guia 03: as tabelas novas, as travas e as duas FKs entre módulos, com o motivo;
- guia 04:
  - o módulo, as telas e quem faz o quê;
  - a regra nova do cronograma;
  - a proposta travada;
  - o "mais orçados" sem as propostas geradas;
- guia 05: a rota de envio;
- guia 06: o `check:orcamentos`;
- README §7 e §8: as migrations;
- o texto em `modules.ts`;
- a contagem do i18n no `CLAUDE.md`.

## 9. Fora desta parte

- Composições próprias com receita (a empresa montar a sua).
- BDI por etapa, a conta dos impostos "por fora" e o desconto.
- Custo por quantidade (previsto × comprado × usado por insumo), que depende de estoque por obra.
- O regime "sem encargos" (ISE/CSE) e os outros três arquivos da Caixa.
- Atualizar o previsto de uma obra que já começou (aditivo). Por enquanto, o ajuste é feito à mão em Planejamento.
- Exportar o orçamento à parte (Excel ou PDF). O documento para o cliente é a Proposta, que no nível de serviços já
  sai com Un., Qtd., Valor unit. e Total.
- Trazer os orçamentos do sistema atual: fica para a migração de dados no fim de Obras, como combinado na etapa 1.
- O preço na Loja: na saída da prévia.

## 10. Para o auditor

Os 6 pontos foram aceitos no parecer de 08/12. O 1 entrou com a conferência do mês republicado (§2), o 2 foi
decidido pelo Eduardo, e o 6 virou a trava global e o tempo por fatia (§2).

1. **Mês já importado:** proponho completar só os pares que faltam, reaproveitando o cadastro e a receita do mês, em
   vez de recusar qualquer segunda importação do mesmo mês. A recusa fica para a importação em andamento.
2. **Teto de linhas por versão:** o Eduardo decidiu 5.000 (decisão 15).
3. **Quem gera a proposta:** quem tem as telas `orcamentos` e `proposals`, e não só OWNER/ADMIN, porque é um ato
   comercial sobre uma versão já aprovada.
4. **O custo da linha** é arredondado: round(qtd × custo unitário, 2). Assim, o custo do grupo é a soma de valores em
   centavos, como o preço.
5. **A lista de insumos** é calculada sob demanda pela receita do mês da tabela. Ela existe enquanto a versão a usa,
   por causa do `Restrict`. Só os ajustes (`BudgetInputPrice`) e o custo da linha são guardados.
6. **A fatia no Supabase:** o tamanho fica para o plano do 7b, com folga sobre a medição local, porque cada fatia
   relê o arquivo até a retomada.
