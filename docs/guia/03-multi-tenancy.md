# Multi-tenancy: isolamento por organização

Este é o erro de maior risco neste código: o único capaz de vazar dado de uma organização
para outra. Antes de escrever qualquer trecho que leia ou grave numa tabela de negócio —
inclusive se você é uma sessão do Claude sem nenhum contexto anterior deste repositório —
leia isto.

A arquitetura geral (conta, empresas, módulos) está descrita no
[README.md](../../README.md), seção "3.1 Multi-tenancy (isolamento por empresa)" — este guia
não repete aquilo. O foco aqui é outro: qual mecanismo de código garante o isolamento,
exatamente o que ele cobre, exatamente o que ele **não** cobre, e qual padrão usar para não
cair na lacuna.

## O mecanismo: `tenantDb(orgId)`

Toda leitura ou escrita em tabela de negócio deve passar por `tenantDb(organizationId)`,
exportado de [src/lib/tenant-db.ts](../../src/lib/tenant-db.ts). A função recebe o id da
organização ativa e devolve o mesmo client Prisma cru de
[src/lib/prisma.ts](../../src/lib/prisma.ts), envolvido num `$extends` que intercepta
`$allOperations`: toda chamada, em qualquer model, passa por essa função antes de chegar no
banco.

A interceptação só age sobre os models listados na constante `TENANT_MODELS` — **114 hoje**
(é a contagem das entradas do array; cresce conforme o schema cresce). A lista mora em
[src/lib/tenant-models.ts](../../src/lib/tenant-models.ts), sem `server-only`, para o `check:isolation`
poder ler. Para qualquer model fora dessa lista, o extends devolve a query sem tocar nela:

```ts
if (!TENANT_MODELS.has(model)) return query(args);
```

Ou seja, entrar em `TENANT_MODELS` não é automático — um model de negócio novo só ganha o
filtro se alguém adicionar o nome dele nessa lista. Esquecer esse passo deixa o model tão
desprotegido quanto se `tenantDb` nem existisse.

**A trava do schema** (desde 03/12/2026): antes dos casos de banco, o `check:isolation` lê os models do
schema (`Prisma.dmmf`) e falha se algum model com campo `organizationId` não estiver em `TENANT_MODELS` nem
em `NOT_TENANT_SCOPED` (as exceções, cada uma com o motivo: `Membership`, `Invitation`, `WebhookEvent`, lidas
pelo prisma cru com a empresa ou o token explícito), ou se a lista tiver um nome que não é model. Ela existe
porque os casos de banco do `check:isolation` montam o filtro à mão e não passam pelo `tenantDb`: de 22/06 a
03/12/2026 a `FinanceCategory` ficou fora da lista sem nenhum teste notar. Model novo com `organizationId`:
entra numa das duas listas no mesmo commit, senão o CI fica vermelho.

## O que o extends cobre

Para os models em `TENANT_MODELS`, o comportamento muda por operação:

| Operação | O que o extends faz |
|---|---|
| `create` | injeta `organizationId` em `data` |
| `createMany` | injeta `organizationId` em cada item de `data` |
| `findMany`, `findFirst`, `findFirstOrThrow`, `count`, `aggregate`, `groupBy`, `updateMany`, `deleteMany` | injeta `organizationId` em `where` |

Essas últimas oito são exatamente a constante `WHERE_OPS` no código — nem uma a mais.

## O que o extends NÃO cobre — e por quê

`findUnique`, `findUniqueOrThrow`, `update`, `delete`, `upsert`, `createManyAndReturn` e
`updateManyAndReturn` **não estão em `WHERE_OPS`** nem nos ramos `create`/`createMany` da função —
são **7**, não 5. Chamando qualquer uma delas num model de `TENANT_MODELS`, nenhum dos
`if`/`else if` bate, e a query segue pro banco exatamente como foi escrita — **sem nenhum filtro
de organização**.

`createManyAndReturn` e `updateManyAndReturn` merecem atenção à parte porque a própria estrutura
deste guia empurra pra lá: a seção acima ensina "nunca `update`, use `updateMany`" e depois nota
que `updateMany` não devolve as linhas alteradas. O próximo passo óbvio, pra quem precisa do dado
de volta, é alcançar `updateManyAndReturn` — que parece a versão "Many" seguindo o mesmo padrão
recomendado, mas **não está em `WHERE_OPS`** e cruza organização em silêncio. Hoje nada em `src/`
usa `updateManyAndReturn`, e `createManyAndReturn` tem um uso só: a importação de contatos do
WhatsApp ([src/lib/crm/whatsapp-import-contacts.ts](../../src/lib/crm/whatsapp-import-contacts.ts)),
que precisa dos ids dos contatos novos para criar os vínculos com a pasta. Lá o `organizationId` vai
**à mão** no `data` de cada contato e de cada vínculo — o extends não põe nada nessa operação —, e o
`check:folders:db` confere que os dois saem com a organização certa. Fora desse caso, continua sendo
exatamente o tipo de escolha que este guia, seguido pela metade, induziria.

O comentário no topo do arquivo já registra o motivo
([src/lib/tenant-db.ts:12-16](../../src/lib/tenant-db.ts#L12-L16)):

```ts
 * It does NOT auto-scope `findUnique` / `update` / `delete` / `upsert` (those
 * take a *unique* selector where injecting org is invalid). The DAL must use
 * `findFirst` + `updateMany` / `deleteMany` with an explicit `{ id }` filter for
 * by-id work so the extension can add the tenant constraint. This is a backstop,
 * not a replacement for the DAL passing `organizationId` — defence in depth.
```

Leitura minha a partir disso, não conhecimento herdado: essas cinco operações recebem um
seletor cujo contrato é "ache a UMA linha que esta chave identifica" — o `id`, ou uma chave
composta `@@unique`. O `where` das outras oito é um filtro: somar `AND organizationId = X`
não muda o que a operação significa, só restringe o conjunto. O `where` de um seletor único
não é um filtro nesse sentido, e o extends não tenta forçar a semântica — ele simplesmente
não mexe. Para quem escreve código aqui, o motivo exato importa menos que a consequência:
nessas cinco operações, o `organizationId` que você não passar à mão não entra em lugar
nenhum.

`upsert` merece uma nota à parte: diferente de find/update/delete, ele não tem uma "versão
*Many*" dentro de `WHERE_OPS` — o Prisma nem oferece um `upsertMany`. Se um fluxo de negócio
precisa de upsert de verdade, o filtro de organização tem que entrar manualmente no `where`;
não existe atalho seguro para esse caso.

## O padrão correto para trabalho por id

O exemplo real, de
[src/app/actions/companies.ts:65-71](../../src/app/actions/companies.ts#L65-L71):

```ts
const db = tenantDb(ctx.organizationId);
// updateMany so the tenant filter (org injected by the extension) applies;
// count === 0 means the row isn't in this org.
const res = await db.company.updateMany({
  where: { id },
  data: toData(parsed.data),
});
```

`updateMany` está em `WHERE_OPS`, então o extends soma `organizationId` ao `where` por trás
dos panos — a query que de fato chega no banco filtra por `{ id, organizationId:
ctx.organizationId }`, não só por `{ id }`.

O ponto que não é óbvio para quem vê isso pela primeira vez: **`res.count === 0` é a
checagem de autorização, não um detalhe de implementação.** Se o `id` existe mas pertence a
outra organização, o `where` com `organizationId` somado não encontra a linha, `updateMany`
roda sobre zero registros, e `count` vem `0` — é assim que o código descobre "esse id não é
desta organização" e devolve erro em vez de silenciosamente não fazer nada. Remover essa
checagem (ou trocar `updateMany` por `update`) não quebra a compilação nem o caminho feliz —
só abre a brecha.

Prova disso: troque `updateMany` por `update` nesse mesmo trecho —
`db.company.update({ where: { id }, data: toData(parsed.data) })` — e o código continua
compilando e continua funcionando no teste óbvio (editar uma empresa da própria
organização). O que muda é o caminho que ninguém testa manualmente: um `id` de outra
organização passa igual, porque `update` não devolve `count` pra checar e não tem filtro de
organização pra barrar a linha errada.

Para leitura por id vale o mesmo raciocínio: o par é `findFirst({ where: { id } })`, nunca
`findUnique`. Exemplo real em
[src/lib/queries/crm.ts:113](../../src/lib/queries/crm.ts#L113):
`db.pipeline.findFirst({ where: { id: pipelineId } })`. `findFirst` está em `WHERE_OPS`;
`findUnique` não.

## Onde cada coisa vive

- **Leitura:** DAL em [src/lib/queries/](../../src/lib/queries/) — 75 arquivos, um por
  domínio, mais a pasta `mcp/` (abaixo). Os mais novos são os do módulo Orçamentos:
  [sinapi.ts](../../src/lib/queries/sinapi.ts) (as tabelas e o painel de envio), [budgets.ts](../../src/lib/queries/budgets.ts)
  (a lista e o detalhe), [budget-tree.ts](../../src/lib/queries/budget-tree.ts) (a árvore de uma versão, com os
  totais), [budget-search.ts](../../src/lib/queries/budget-search.ts) (a busca no SINAPI, em SQL cru, na lista das
  exceções abaixo) e [budget-inputs.ts](../../src/lib/queries/budget-inputs.ts) (a lista de insumos de uma versão,
  calculada pela receita só quando a página pede, `?insumos=1`). Todos menos a busca leem só por `tenantDb`, e o id
  de um orçamento ou de uma versão de outra empresa dá `null`. Antes deles, o mais novo era
  [contact-emails.ts](../../src/lib/queries/contact-emails.ts): os envios em massa de um contato, para a seção
  "E-mails" da ficha (`listContactBroadcasts`, por `tenantDb`). O destinatário aponta para o contato sem chave
  estrangeira, e quem veio de planilha nem tem `contactId`, então a busca é pelo id OU pelo endereço. Os
  e-mails da caixa da empresa, na mesma seção, vêm das caixas (`listInboxFrom` e `listImapInboxFrom`), que
  leem a conta pela empresa, e só quando a pessoa clica em "Ver e-mails recebidos" (`?caixa=1`): cada leitura
  é um login IMAP novo, e o provedor pode bloquear a conta, que costuma ser a mesma do envio em massa. Antes
  dele, o mais novo era
  [whatsapp-group-add.ts](../../src/lib/queries/whatsapp-group-add.ts): o acompanhamento de uma rodada de
  "Adicionar a grupo do WhatsApp" (`getGroupAddRunView`, com o motivo da pausa, a espera e o `lastError`) e
  o registro no contato (`listContactGroupAdds`, com a data e a situação da rodada), os dois com
  `tenantDb`. Um `id` de rodada de outra empresa dá `null`, não um erro. A tela de acompanhamento também
  pede ao serviço a previsão de término (`forecastGroupAddRun`, que lê a rodada por `tenantDb` e só do
  executor a conta do dia do número).
- **SQL cru (`$queryRaw` e `$executeRaw`): a lista das exceções.** O `tenantDb` não intercepta SQL cru: cada
  consulta abaixo leva `"organizationId" = ${...}` escrito à mão. Sempre template marcado, nunca
  `$queryRawUnsafe`, `$executeRawUnsafe` ou `Prisma.raw` com dado. Fora desta lista, SQL cru só aparece nas travas de
  transação (`pg_advisory_xact_lock(...)` e, na fatia do SINAPI, `pg_try_advisory_xact_lock(...)`), que não leem nem
  gravam tabela. Quem criar uma exceção nova põe a linha aqui, com o porquê e o check que a prova. A lista em
  21/12/2026:
  - **Comparar só os dígitos de CNPJ e telefone**, o que o Prisma não sabe fazer:
    - [duplicates.ts](../../src/lib/queries/duplicates.ts): a janela "Mesclar duplicados" (Empresas e Contatos) e o
      aviso "Já existe" do cadastro rápido da "Nova oportunidade". Os registros são relidos por `tenantDb`, a segunda
      barreira;
    - `resolveContactId`, em [whatsapp/ingest.ts](../../src/lib/whatsapp/ingest.ts): o contato da mensagem de
      WhatsApp recebida (webhook do WhatsApp comum e do oficial);
    - o CNPJ repetido da importação por planilha ([import-csv.ts](../../src/app/actions/import-csv.ts)).

    O `check:crm-matches` prova, contra o Postgres, que os dois primeiros não devolvem registro de outra empresa.
    Nesse SQL, a classe dos dígitos é `[^0-9]`, nunca `\D`: o `$queryRaw` recebe o template já interpretado pelo
    JavaScript, e o `'\D'` chega ao Postgres como `'D'`, que não tira nada (conferido em 18/11/2026). Até essa data,
    os quatro lugares usavam `'\D'` e só reconheciam o que estava escrito exatamente do mesmo jeito (a busca do
    WhatsApp criava um contato repetido a cada conversa nova). O `check:crm-matches` falha se algum
    `regexp_replace` em `src/` voltar a usar `'\D'`.
  - **Conferir se a pessoa é membro da empresa**, na automação (a ação `set_owner` e `isMember`, em
    [automation/engine.ts](../../src/lib/automation/engine.ts)): lê `memberships` pela empresa e pelo usuário.
  - **Numerar o quadro de tarefas num comando só** (`UPDATE ... FROM (SELECT row_number() ...)`, em vez de um
    comando por cartão): `moveTaskOnBoard` e `deleteTaskBoardColumn`, em
    [task-board.ts](../../src/app/actions/task-board.ts), e `ensureTaskBoard`, em
    [tasks/board.ts](../../src/lib/tasks/board.ts). A empresa vai no `WHERE` do `UPDATE` e no da subconsulta. Nenhum
    check contra o Postgres: o `check:tasks` cobre só as regras puras.
  - **As linhas do arquivo do SINAPI** (Orçamentos), só em [bulk-insert.ts](../../src/lib/sinapi/bulk-insert.ts): o
    cadastro, os preços e a receita vão por `INSERT ... SELECT FROM unnest(...)`, uma matriz por coluna, em vez de
    `createMany`. O porquê: o Prisma 6.19.3 guarda as últimas 100 entradas do log de depuração mesmo com o log
    desligado, cada uma com o plano inteiro da consulta, e o plano de um `createMany` leva todas as linhas. Com 1.000
    linhas por comando, eram uns 150 MB presos (medido em 11/12/2026). As garantias:
    - a empresa, a importação e o mês entram como parâmetros escalares do `SELECT`, nunca como coluna das matrizes:
      nenhuma linha leva outra empresa;
    - o preço acha a tabela por um `JOIN` em `sinapi_tables` pela empresa, pela importação, pela UF e pelo regime,
      nunca por um id vindo do código;
    - cada comando confere que gravou exatamente as linhas que recebeu; se não, lança erro e a fatia inteira volta
      atrás (o `JOIN` nunca perde uma linha em silêncio);
    - os decimais vão como `numeric[]`, a partir do texto da leitura, nunca por `float8`.

    Junto vai a contagem da receita já gravada no mês (o caso "republicado", em
    [import.ts](../../src/lib/sinapi/import.ts)), um `$queryRaw` com a empresa à mão. O `check:orcamentos:db`
    ([guia 06](06-antes-de-commitar.md)) prova cada garantia e a isolação contra o Postgres.
  - **O recálculo do orçamento num comando só** (Orçamentos), `writeNodeMoney` em
    [budget/nodes.ts](../../src/lib/budget/nodes.ts): grava, num `UPDATE ... FROM unnest(...)` só, as linhas do
    orçamento cujo custo unitário, "sem custo", PU, custo ou preço mudou num recálculo (o custo unitário e o "sem
    custo" mudam só nas linhas que um ajuste de insumo recalcula, plano do 7c-3a). O porquê: uma troca de BDI com
    5.000 linhas seriam 5.000 `updateMany`, 5.000 idas ao banco. A conta é feita em JS (decimal.js); o SQL só grava. O
    `WHERE` leva o `organizationId`, o `versionId` e `id = ANY(...)`, os ids vêm dos nós lidos na mesma transação, e o
    número de linhas gravadas tem de ser o enviado (senão, `BudgetWriteMismatch` e rollback). O `check:orcamentos:db`
    prova a contagem com o nó de outra empresa e o de outra versão.
  - **A cópia das linhas de uma versão** (Orçamentos), `copyVersion` em
    [budget/versions.ts](../../src/lib/budget/versions.ts): a nova versão copia as até 5.000 linhas da última num
    `INSERT ... SELECT` só, com o mapa dos ids novos (gerados no JS) por `unnest`, uma vez para o id e outra para o
    `parentId`. O porquê: 5.000 `create` seriam 5.000 idas ao banco. O `organizationId` vai à mão no `INSERT` e no
    `WHERE`, com a versão de origem, lida pelo `tenantDb` na mesma transação; o número de linhas gravadas tem de ser o
    lido (senão, `BudgetWriteMismatch` e rollback). O `check:orcamentos:db` compara todas as colunas de cada linha (a
    lista vem do `information_schema`) e o pai remapeado, numa árvore de 3 níveis.
  - **A troca de mês: o nome, a unidade e o "não encontrado" num comando só** (Orçamentos), `writeNodeCatalog` em
    [budget/nodes.ts](../../src/lib/budget/nodes.ts): "Atualizar para outro mês" (`changeTable`, em
    [budget/versions.ts](../../src/lib/budget/versions.ts)) grava o nome e a unidade do mês novo, ou o "não encontrado",
    das até 5.000 linhas SINAPI num `UPDATE ... FROM unnest(...)` só. O `WHERE` leva o `organizationId`, o `versionId`,
    o id e os tipos SINAPI (nunca uma etapa nem o item livre); os ids vêm das linhas lidas na mesma transação, e o
    número de linhas gravadas tem de ser o enviado (senão, `BudgetWriteMismatch` e rollback). O `check:orcamentos:db`
    prova a contagem com a linha de outra empresa, a de outra versão e uma etapa.
  - **A busca do orçamento no SINAPI** (Orçamentos), `searchSinapi` em
    [budget-search.ts](../../src/lib/queries/budget-search.ts): procura no cadastro do mês da tabela da versão, sem
    acento (`translate`, que o Prisma não tem). A tabela e o mês saem da versão da empresa (lida pelo `tenantDb`), nunca
    do cliente; o `organizationId` está no `WHERE` do cadastro e no `ON` do preço; os curingas do termo vão escapados; o
    código exato vem primeiro, depois a descrição que começa com a primeira palavra, depois o tipo e o código em ordem
    numérica (pelo tamanho e depois pelo texto; a ordem é total, e vale também na escolha das 30); 30 resultados no
    máximo. O `check:orcamentos:db` prova a versão de outra empresa (`null`), o mês, os curingas e a ordem.
  - **Fora do isolamento:** a busca de usuário por e-mail ([user-email.ts](../../src/lib/user-email.ts)) lê `users`,
    tabela global, sem `organizationId` (README §3.2).
- **Leitura do servidor MCP** ([src/lib/queries/mcp/](../../src/lib/queries/mcp/)): contexto de
  sistema. Quem chama é o portador da chave `MCP_API_KEY` ([guia 05](05-rotas-e-jobs.md)), não um
  usuário com sessão, então não existe organização ativa: ela chega como argumento de cada
  ferramenta, é conferida (`getOrganizationRef`) e vai explícita para `tenantDb(organizationId)`.
  Prisma cru só nos modelos globais (`Organization`, `OrganizationModule`, `Membership`, `User`),
  sempre com o id filtrando. Só leitura e só com `select` explícito — o `check:mcp` falha se aparecer
  escrita ou SQL cru nessa pasta ou em `src/lib/mcp/`.
- **Escrita:** actions em [src/app/actions/](../../src/app/actions/).
- **Prisma cru** ([src/lib/prisma.ts](../../src/lib/prisma.ts), sem `tenantDb`): só em
  contexto de sistema — webhook, job, cron — nunca no caminho de uma request de usuário.
  Nesses contextos não existe "organização ativa" vinda de sessão, então todo filtro de
  `organizationId` precisa ser passado à mão, explicitamente, em cada query.
- **Executor das rodadas de grupo do WhatsApp**
  ([src/lib/whatsapp/group-add/runner.ts](../../src/lib/whatsapp/group-add/runner.ts)): contexto de
  sistema, com Prisma cru. Roda em segundo plano (`after()`, job da fila ou cron), sem sessão: a
  organização vem da própria rodada e vai explícita em cada query, e a conexão da Evolution é
  buscada dentro dessa organização **antes** de decifrar as credenciais (`loadEvoCredsById` não filtra
  por organização, então não serve sozinho). A promoção da fila (`promoteQueuedRuns`,
  `findDueGroupAddRuns`) e a conta do teto do dia (`countUsedToday`) cruzam empresas de propósito: o teto de
  100 por dia e a regra de uma rodada por vez valem por **número do celular** (`senderKey`), e o mesmo
  celular pode estar ligado a duas empresas; a pausa de 30 a 90 s entre as pessoas também (a rodada que
  começa ou recomeça espera a última tentativa do número, de qualquer empresa). Só leem contagens, ids, a
  data dessa última tentativa (um `max`) e a organização da rodada que vão tocar, nunca contato, telefone
  ou texto. O que o executor lê de contato é o opt-out, só dentro da empresa da rodada, na vez de cada
  pessoa. A promoção e a retomada de uma rodada pausada rodam numa transação com `pg_advisory_xact_lock`
  por número. Quem usa a tela
  ([service.ts](../../src/lib/whatsapp/group-add/service.ts)) lê e grava as tabelas com `tenantDb`; do
  executor só chama o que cruza empresas (a conta do dia, a fila do número, a retomada), sempre com a
  rodada e a organização que ele mesmo já leu por `tenantDb`.

## Como se prova

O repositório não tem suíte de testes unitários — `npm run check:isolation`
([scripts/check-isolation.ts](../../scripts/check-isolation.ts)) é a única rede
automatizada que existe para isolamento. (`npm run check:node` é outra checagem do projeto,
mas verifica compatibilidade de versão do Node — não tem relação com isolamento de dado.)

**O que o script prova, com precisão — não mais que isso.** Ele importa só `PrismaClient` +
`PrismaPg`, nunca `tenantDb` nem nada de [src/lib/queries/](../../src/lib/queries/): cria duas
organizações reais no Postgres local, popula cada uma com dado próprio (membro, empresa, conexão
de integração, campanha, job de extração, conversa, envio de e-mail, destinatário, bloqueio de e-mail, domínio de envio, coluna do quadro de tarefas, assinatura de e-mail, rodada de adição a grupo do WhatsApp, item da rodada e conta de envio de e-mail, com uma Microsoft, uma Google e uma SMTP na mesma empresa, além de pasta de contato, contato, vínculo de contato com pasta e conversa do WhatsApp oficial, e uma obra com RDO, ocorrência, vínculos, cronograma e avanço no RDO) e roda **54 asserções**, todas com
`where: { organizationId: ... }` escrito à mão contra o client **cru** — inclusive um
`updateMany` com filtro de organização trocado, que precisa afetar zero linhas. Isso prova que o
Postgres honra o filtro de organização quando a query o inclui. **Não prova que o código da
aplicação inclui esse filtro.** Você poderia esvaziar o `$extends` de `tenantDb` inteiro, ou
trocar todo `updateMany` de [src/app/actions/](../../src/app/actions/) por `update`, e este
script continuaria verde — porque ele nunca passa pelo `$extends`, pela DAL nem pelas actions.

A direção que importa é a vermelha: **se `check:isolation` falhar, alguma coisa está mesmo
quebrada** (o próprio Postgres, a chave `organizationId_userId`, ou a asserção que você acabou de
mexer). Verde não é evidência de que `tenantDb`, a DAL ou as actions estão corretos — só de que o
Postgres faz o que se espera dele.

## Resumo

- Tabela de negócio (está em `TENANT_MODELS`?) → sempre via `tenantDb(orgId)`, nunca
  `prisma` cru.
- Ler por id: `findFirst({ where: { id } })`. Nunca `findUnique`/`findUniqueOrThrow`.
- Escrever por id: `updateMany`/`deleteMany` com `{ id }` no `where`, e **cheque
  `count === 0`** como erro de autorização. Nunca `update`/`delete` direto.
- `upsert`, `createManyAndReturn`, `updateManyAndReturn` em tabela de negócio: sem atalho — some
  `organizationId` ao `where` (ou ao `data`) à mão. Nenhuma das três está em `WHERE_OPS`.
- `create` aninhado (ex.: `folderLinks: { create: { ... } }` dentro de `contact.create`) não passa
  pelo extends, que só injeta no nível de cima: ponha o `organizationId` do registro aninhado à mão.
- O mesmo vale para a leitura: `include`/`select` aninhado de uma tabela de negócio vem pela relação, sem o filtro do
  extends. Em consulta nova, ponha `where: { organizationId }` nele (ex.: `labor`, `equipment` e `progress` em
  `getRdoView` e `getRdoPeriod`, de [src/lib/queries/rdos.ts](../../src/lib/queries/rdos.ts), e no `include` da
  aprovação do RDO, em [src/app/actions/rdo.ts](../../src/app/actions/rdo.ts)), para uma linha com o
  `organizationId` errado não vazar pelo registro de cima. Outras consultas antigas ainda não têm.
- As linhas de avanço do RDO (`RdoProgress`) são gravadas no `saveRdo` com o `organizationId` à mão no `createMany`
  e apagadas com ele no `deleteMany`. A leitura do cronograma (`readProgressEntries`, em
  [src/lib/queries/obra-activities.ts](../../src/lib/queries/obra-activities.ts)) filtra a linha, o RDO e a
  atividade pela empresa e pela obra.
- A política de aprovação de compras (`PurchaseApprovalPolicy`) tem **uma linha por empresa** (`organizationId
  @unique`). A gravação é `findFirst` + `create`/`updateMany`, nunca `upsert`; duas primeiras gravações ao mesmo
  tempo esbarram no `@unique`, e a segunda recebe `conflict`
  ([src/app/actions/purchase-approvals.ts](../../src/app/actions/purchase-approvals.ts)). Os aprovadores são
  `String[]` de userIds, conferidos contra os membros com a tela `supplies` na gravação e na leitura (`supplyMembers`,
  em [src/lib/queries/purchase-approvals.ts](../../src/lib/queries/purchase-approvals.ts), com `prisma` cru porque
  `Membership` não está em `TENANT_MODELS`).
- As mudanças da compra rodam numa transação que começa por um `updateMany` condicional (`{ id, organizationId,
  status, version }`, com `version + 1`): editar, receber e lançar no Financeiro. Os status passam pelo
  `transition()` (`entity: "PurchaseOrder"`). Dentro da transação, o `organizationId` vai à mão em todo `where`.
- A solicitação de compra (`PurchaseRequest`, com as linhas em `PurchaseRequestItem`) tem FK para a obra e para a
  atividade (RESTRICT): a atividade com solicitação não se apaga, nem cancelada. Toda mudança toma a trava da
  solicitação (`lockPurchaseRequest`, `pg_advisory_xact_lock`, em
  [src/lib/queries/purchase-requests.ts](../../src/lib/queries/purchase-requests.ts)) antes de ler; quem também mexe
  na atividade toma antes a trava da obra (`lockObraSchedule`), sempre nessa ordem.
- O vínculo entre a linha pedida e a linha comprada fica em `PurchaseOrderItem.requestItemId` (`@unique`, FK
  RESTRICT): uma linha pedida vai para uma compra só, e o banco segura mesmo se a conferência falhar. A linha
  comprada é lida por `purchaseOrderItem.findMany` com `requestItemId in` (`boughtLineIds`), pelo `tenantDb`. A
  compra de cada linha também é lida à parte (`purchaseOrder.findMany` com `id in`, no `getPurchaseRequest`): um
  `select` aninhado to-one não aceita o filtro da empresa (a mesma lição do `getRdoView`).
- A compra com linha de solicitação não troca de obra nem de atividade: a edição recusa com `invalid`.
- O código da compra (`purchase_orders.code`) e o da solicitação são `@@unique([organizationId, code])`, com o
  maior número do ano de Brasília + 1 (`nextYearCode`), lido sob a trava do código da empresa
  (`purchase_code:<org>`, dentro do `nextPurchaseCode`; na solicitação, `purchase_request_code:<org>`). Essa trava
  vem sempre por **último** (obra, depois solicitação, depois código), para nunca haver espera cruzada. O índice e
  o laço de 3 tentativas no P2002, **fora** da transação (o P2002 aborta a transação inteira), ficam como segunda
  rede.
- O número da oportunidade (`opportunities.code`, "0007/26") é **por funil** e por ano de Brasília (pedido de
  08/12/2026; antes era um só por empresa, no ano do UTC): o maior do funil no ano + 1, tirado por
  `takeOpportunityNumbers` ([src/lib/crm/opportunity-code.ts](../../src/lib/crm/opportunity-code.ts), sobre o helper
  comum `takeYearlyNumber` de [src/lib/crm/yearly-number.ts](../../src/lib/crm/yearly-number.ts)) dentro da
  transação que cria, depois da trava do funil (`opp_code:<org>:<funil>`). Todos os caminhos que criam usam esse
  helper: a "Nova oportunidade" e o Copiloto (os dois por `createOpportunityFor`), o "Enviar ao funil" (`sendContactsToFunnel`, que numera o lote
  `first + i` sob a mesma trava) e o robô do WhatsApp (`insertBotOpportunity`). **Sem índice único, de propósito:** o
  mesmo código existe em dois funis (a busca devolve os dois), e trocar de funil não renumera. O código vai junto, e o
  funil de destino segue do maior, contando o número que chegou: o destino estava em 0629, recebe a 0635, e a próxima
  dele é 0636. A cada ano, cada funil começa em 0001. Prova: `check:opp-code` e `check:opp-code:db` (guia 06).
- O número da proposta (`proposals.code`, "PROP-0007/26") é por empresa e por ano de Brasília: o maior da empresa no ano
  + 1, tirado por `takeProposalNumber` ([src/lib/crm/proposal-code.ts](../../src/lib/crm/proposal-code.ts), sobre o
  mesmo `takeYearlyNumber`) dentro da transação que cria, depois da trava da empresa (`prop_code:<org>`). Os dois
  caminhos de hoje (a "Nova proposta" e a "a partir de um modelo", em `actions/proposals.ts`) usam esse helper, e o
  "Gerar proposta" do Orçamentos tem de usar também. **Com índice único**, ao contrário da oportunidade:
  `@@unique([organizationId, seqYear, seqNumber])` (desde 09/12/2026), porque a proposta nunca muda de sequência. Um
  caminho futuro que esqueça a trava recebe P2002 em vez de repetir número. As propostas antigas sem `seqYear` (NULL)
  não entram na conta nem colidem. Prova: `check:proposal-code:db` (guia 06).
- O histórico de preços ([src/lib/queries/purchase-prices.ts](../../src/lib/queries/purchase-prices.ts)) lê
  `purchaseOrderItem` pelo `tenantDb`, com o filtro montado em `priceLinesWhere`
  ([src/lib/supplies/price-history.ts](../../src/lib/supplies/price-history.ts)): a empresa vai na linha **e** no
  filtro de relação (`purchaseOrder: { is: { organizationId, … } }`). A compra, o fornecedor, a obra e o item são
  lidos à parte, com `id in`; o menor, o maior e a contagem saem de um `aggregate` com o mesmo `where`. Índice
  `purchase_order_items(organizationId, itemId)`.
- A ordem dos estágios de um funil e a dos funis ficam em [src/lib/crm/stages.ts](../../src/lib/crm/stages.ts) (bug de
  08/12/2026). Antes, o novo nascia com `order = count`: depois de apagar um do meio, o próximo repetia uma ordem, as
  setas pulavam o gêmeo ou diziam "já está na ponta", e a lista podia trocar os dois de lugar a cada leitura. Agora:
  - o novo nasce com o maior + 1 (`createStageInFunnel` e `nextPipelineOrder`);
  - mover renumera o funil 0..n-1 na ordem exibida e troca os dois (`moveStageInFunnel`). Isso conserta no primeiro
    clique um funil que já tinha gêmeos, sem migration;
  - criar e mover tomam a trava do funil (`stage_order:<org>:<funil>`), com o `organizationId` à mão na transação;
  - toda leitura ordenada desempata por criação e id (`STAGE_ORDER`, `PIPELINE_ORDER`), para a tela de funis, o
    quadro, os relatórios e o robô mostrarem a mesma ordem.

  Prova: `check:stages:db` (guia 06).
- A criação de uma oportunidade fica em `createOpportunityFor`
  ([src/lib/crm/create-opportunity.ts](../../src/lib/crm/create-opportunity.ts)), que serve a "Nova oportunidade" e o
  Copiloto (`create_opportunity`). A etapa, a empresa, o contato e o produto são conferidos pelo `tenantDb`
  (`existsInOrg`). O responsável é conferido entre os membros desta empresa (`resolveOwner`, com `prisma` cru e o
  `organizationId` explícito, porque `Membership` não está em `TENANT_MODELS`), e um MEMBER é sempre o responsável.
  O que não é desta empresa tem dois destinos:
  - a tela (`strict: false`) descarta em silêncio, como sempre fez;
  - o Copiloto (`strict: true`) recusa sem criar nada, para gravar exatamente o que o usuário confirmou no cartão.

  A lista de membros do Copiloto (`memberRoster`, em
  [src/lib/queries/organizations.ts](../../src/lib/queries/organizations.ts)) devolve só o id, o nome e o papel, nunca
  o e-mail, o telefone ou o documento. Prova: `check:assistant-opp:db` (guia 06).
- O funil do Painel (`/app`) chega pela URL (`?funnel=`) ou pelo cookie `dashboard_funnel`, e **nenhum dos dois
  vira filtro cru**: `resolveDashboardFunnel` ([src/lib/queries/insights.ts](../../src/lib/queries/insights.ts)) lê os
  funis da empresa pelo `tenantDb` e só devolve um id que esteja entre eles; o resto ("all", id de outra empresa,
  lixo) é "Geral" (`null`). A página e a rota da pizza (`/api/dashboard/pie`) passam pela mesma função, e as
  consultas (`getDashboardInsights`, `getFunnelChart`, `dashboardPie`, `getSalesLeaderboard`, `getMonthlyTrend`,
  `getTopProducts`, `getTopLocations`, `getWonByRegion`) recebem só o id resolvido. O `getSalesReport`, que o
  Copiloto também chama, confere o id ele mesmo (`findFirst` no `tenantDb`) antes de filtrar. A lista Fechadas
  (`/app/crm/closed?pipeline=`, aberta pelo cartão "Ganhos no período") faz o mesmo no `listClosedOpportunities`
  ([src/lib/queries/crm.ts](../../src/lib/queries/crm.ts)): um id de outra empresa é ignorado, e a lista conta todos
  os funis. "Fechou no período" é uma regra só, `closedIn`
  ([src/lib/crm/closed-in.ts](../../src/lib/crm/closed-in.ts)): o Painel, o relatório, a lista Fechadas, as metas e o
  conector (`mcp/crm.ts`) a usam. Prova: `check:dashboard-funnel:db` (guia 06).
- A atividade da compra e do lançamento (`purchase_orders.activityId` e `finance_entries.activityId`, etapa 4) é só
  o id, sem FK, como o `obraId` desses dois modelos. A guarda é a gravação: uma atividade nova é conferida dentro da
  transação que grava, **depois** da trava da obra (`resolveCostActivity`, em
  [src/lib/queries/obra-activities.ts](../../src/lib/queries/obra-activities.ts)), e a trava da obra vem antes da do
  código. A atividade já gravada passa sem conferência e é limpa quando a obra muda (`activityStep`, em
  [src/lib/obras/cost-activity.ts](../../src/lib/obras/cost-activity.ts)). O cronograma não apaga nem vira grupo a
  atividade com compra ou lançamento (`has_costs`), e a importação conta por `activityId in` (os ids das atividades
  da obra), nunca pelo `obraId` da compra ou da despesa. Índice `(organizationId, activityId)` nas duas tabelas.
- O custo da obra ([src/lib/queries/obra-cost.ts](../../src/lib/queries/obra-cost.ts)) lê o cronograma, as compras e
  as despesas da obra pelo `tenantDb`, cada modelo à parte (o fornecedor por `id in`), sem `take` no dinheiro. A conta
  é pura ([src/lib/obras/cost.ts](../../src/lib/obras/cost.ts)) e manda para "Sem atividade" o valor cujo
  `activityId` não é de um item sem filhos do cronograma desta obra: o id de outra obra, de outra empresa ou de um
  grupo nunca soma numa linha.
- As Tabelas SINAPI do módulo Orçamentos (7b; [spec](../superpowers/specs/2026-12-08-orcamentos-design.md) §2 e §6):
  `SinapiImport`, `SinapiItem`, `SinapiRecipeLine`, `SinapiTable`, `SinapiPrice` e `BudgetSettings`, todas com
  `organizationId` e em `TENANT_MODELS`. Entre elas vai só o id, sem FK: as linhas em massa (o cadastro e a receita do
  mês) são gravadas em lotes e, se a importação falhar, limpas pelo `importId`. Fora disso, o cadastro e a receita
  ficam, porque servem a todas as tabelas do mês. A exceção à falta de FK é o preço → tabela (`Cascade`: apagar a
  tabela leva os preços dela). A tabela usada por um orçamento não se apaga: a FK `RESTRICT` de `budget_versions`
  recusa, a transação desfaz tudo e a action responde `table_in_use`. O preço tem o próprio `organizationId` e é sempre lido pelo `tenantDb`, nunca só
  pelo `tableId`. A tabela só aparece com `ready`, que liga junto com o READY da importação; a lista é
  `listSinapiTables` ([src/lib/queries/sinapi.ts](../../src/lib/queries/sinapi.ts)). A importação
  ([src/lib/sinapi/import.ts](../../src/lib/sinapi/import.ts)) e a exclusão de tabela
  ([src/lib/sinapi/tables.ts](../../src/lib/sinapi/tables.ts)) usam o `tenantDb`, menos as linhas do arquivo e a
  contagem da receita, que estão na lista das exceções de SQL cru (acima). O id dessas linhas é um UUID gerado pelo
  Postgres. Três travas de transação
  ([src/lib/sinapi/locks.ts](../../src/lib/sinapi/locks.ts)), sempre nesta ordem: a da fatia, global e `try`
  (`sinapi_slice`, uma fatia por vez no servidor inteiro, só para limitar a memória; quem não pega responde
  "aguarde"); a do mês (`sinapi_month:<empresa>:<AAAA-MM>`), que a fatia, a limpeza da importação que falhou e a
  exclusão de tabela tomam na mesma transação; e a do envio (`sinapi_upload:<empresa>`, uma importação em andamento
  por empresa). Depois delas, a linha da importação, "reivindicada" por um `updateMany` que só casa com o status
  esperado. Os lotes nunca usam `skipDuplicates`: o índice único é a segunda rede, e a violação (no SQL cru, P2010
  com o código 23505 do Postgres) vira erro da importação, com a aba e as linhas do lote. Provas: caso 28 do
  `check:isolation` e o `check:orcamentos:db` ([guia 06](06-antes-de-commitar.md)), que compara as linhas gravadas
  coluna a coluna e prova que outra empresa não vê, não roda e não apaga.
- **O orçamento (Orçamentos 7c):** `budgets`, `budget_versions`, `budget_nodes` e `budget_input_prices`, todas com
  `organizationId` no `TENANT_MODELS`. Dentro do módulo, as FKs seguem a regra de sempre (versão → orçamento, linha e
  preço ajustado → versão, linha → linha mãe, em `Cascade`), e `budget_versions.sinapiTableId` → `sinapi_tables` é
  `RESTRICT`: é ela que impede apagar a tabela em uso. A FK da linha para a linha mãe é `Cascade` e tem o índice
  `budget_nodes(parentId)` (7c-3b-1): sem ele, cada linha apagada varria a tabela inteira atrás das filhas. Os elos com
  o CRM (`opportunityId`, `companyId`, `contactId`) não têm FK, pela convenção: a gravação confere cada id por
  `tenantDb(org).<modelo>.findFirst` e recusa o de fora, e a leitura também busca o nome por `tenantDb`, mostrando
  "removida" quando o elo não resolve (caso 29 do `check:isolation`). O que apontar para `budget_versions` depois (a
  proposta, a obra) será `Restrict` ou `SetNull`, nunca `Cascade`. As versões (7c-3b-1): toda escrita de versões (nova
  versão, aprovar, apagar o rascunho, apagar o orçamento) lê o orçamento pelo `tenantDb` e só então toma
  `pg_advisory_xact_lock(hashtext('budget_draft:<budgetId>'))`; dentro da trava, a nova versão confere que não há
  rascunho (no máximo um por orçamento, sem índice parcial), e a aprovação e a exclusão do orçamento nunca se cruzam. A
  troca de mês (7c-3b-2) toma a mesma trava, e todas as recusas vêm antes da cópia da versão aprovada.
- **A proposta gerada (Orçamentos 7d):** `proposals.budgetVersionId` é FK para `budget_versions`, `ON DELETE NO
  ACTION`, com índice único: a exceção à convenção sem FK entre módulos, porque sustenta a trava (o `saveProposal`, em
  `src/lib/proposals/save.ts`, não regrava itens, desconto e totais da gerada) e o segundo clique (o único devolve a
  primeira). SetNull destravaria a proposta em silêncio. Nem `proposals` nem `budgets` têm FK para `organizations`:
  quem limpa uma empresa apaga as propostas antes dos orçamentos (o `wipe` do `check:orcamentos:db`, a medida). A
  proposta nasce numa transação do `tenantDb` com o `takeProposalNumber` (a mesma trava da "Nova proposta"); os elos
  com o CRM vêm do orçamento conferidos por `tenantDb(org).<modelo>.findFirst`, e o que sumiu sai com o aviso.
- **O previsto da obra (Orçamentos 7e):** `obras.budgetVersionId` é FK para `budget_versions`, `ON DELETE RESTRICT`,
  com índice não único: a outra exceção à convenção sem FK entre módulos, porque guarda o elo informativo, que não pode
  ficar órfão. Nem `obras` nem `budgets` têm FK para `organizations`: quem limpa uma empresa apaga (ou solta) as obras
  antes dos orçamentos (o `wipe` do `check:orcamentos:db`, o `check:isolation`, a medida). O cronograma que vem do
  orçamento e o da planilha passam pela mesma `replaceObraSchedule` (`src/lib/obras/schedule-replace.ts`), sob a trava
  da obra; a planilha solta o elo na mesma transação. A versão é lida pelo `tenantDb` antes; a obra também.
- **O contrato do cliente (Obras, etapa 5):** as cinco tabelas (`obra_contracts`, `obra_contract_amendments`,
  `obra_contract_installments`, `obra_measurements`, `obra_measurement_lines`) passam pelo `tenantDb`; as leituras são
  de `src/lib/queries/obra-contracts.ts` e as escritas, de `src/lib/obras/contract.ts`. Toda escrita no contrato, a
  edição da obra (`updateObraRow`, em `src/lib/obras/obra-update.ts`) e o 7e com a troca do valor tomam
  `pg_advisory_xact_lock(hashtext('obra_contract:<org>:<obraId>'))`, com o `obraId` lido do banco. Quem precisa das
  duas travas toma a do cronograma antes (o 7e; as medições do 8c), e nenhum caminho toma na ordem inversa. Dentro da
  transação: a trava, o contrato, as parcelas e por fim as contas. Toda mudança numa conta do contrato é guardada por
  `status: PENDING` e pelo `obraContractId` no WHERE, e a contagem errada desfaz tudo (`received`). As escritas por
  linha (as parcelas e as contas mudadas na edição, os elos do "Lançar no Financeiro") vão num comando só, por SQL cru
  (`UPDATE … FROM (VALUES …)`): só `Prisma.sql` com `Prisma.join`, todo valor como parâmetro, nunca `$executeRawUnsafe`
  nem concatenação, e o `organizationId` e o contrato escritos à mão no WHERE, porque o SQL cru não passa pelo
  `tenantDb`; o `"updatedAt"` vai à mão também. O `check:contratos:db` vigia o driver e falha se algum UPDATE ou DELETE
  nessas tabelas ou em `finance_entries` sair sem o `organizationId` no WHERE. `obra_contracts.obraId` é FK RESTRICT
  para `obras`, e `obra_measurement_lines.activityId`, FK RESTRICT para `obra_activities`: quem limpa uma empresa apaga
  os contratos antes do cronograma e das obras (o `wipe` do `check:orcamentos:db`, o `check:isolation`, as medidas).
  `finance_entries.obraContractId` é só o id, gravado pelo contrato ao criar a conta e nunca mudado. Com ele, o
  Financeiro recusa mudar tipo, valor, vencimento, obra e atividade (`updateEntry`) e apagar (`deleteFinanceEntry`, em
  `src/lib/finance/delete-entry.ts`), com o erro `contract`; a baixa (`settleEntry`) é livre.
- Compra e despesa na mesma transação travam sempre a linha da compra antes da da despesa: lançar no Financeiro,
  encerrar com o recebido e apagar a despesa de uma compra. Apagar a despesa limpa primeiro o `financeEntryId` da
  compra (`updateMany` pela empresa e pelo `financeEntryId`, com a versão + 1) e só depois apaga.
- `createMany` numa tabela de vínculo (ex.: `ContactFolderLink`) injeta o `organizationId`, mas não
  confere de quem são o `contactId` e o `folderId`: filtre antes pelos ids que são da organização
  (`ownContactIds` e `findFirst` da pasta, em
  [src/lib/crm/contact-folder-links.ts](../../src/lib/crm/contact-folder-links.ts)).
- Árvore numa tabela só, com o pai em RESTRICT (o cronograma da obra, `ObraActivity.parentId`): apagar um pai que
  ainda tem filho é barrado, mas o Postgres aceita apagar a árvore inteira num `deleteMany` só (provado no local).
  Mesmo assim, por defesa, `importSchedule`
  ([src/app/actions/obra-activities.ts](../../src/app/actions/obra-activities.ts)) e a limpeza do `check:isolation`
  cortam o pai antes (`updateMany({ parentId: null })` no mesmo filtro) e só depois apagam. Um item com filhos não
  se apaga sozinho (`has_children`).
- Mudança que decide em cima do estado de vários registros (o cronograma: mover, reordenar, importar): toma a trava da
  obra **antes** de ler, `lockObraSchedule(tx, org, obraId)` de
  [src/lib/queries/obra-activities.ts](../../src/lib/queries/obra-activities.ts) (`pg_advisory_xact_lock`, solta no
  fim da transação), com o `obraId` **lido no banco**, nunca o texto mandado pelo cliente. Depois da trava, lê com
  `readActivityRecords(tx, org, obraId)`, que põe `organizationId` no filtro à mão. Sem a trava, duas pessoas movendo
  A para dentro de B e B para dentro de A ao mesmo tempo fariam um ciclo. O mesmo molde do `lockTaskBoard`. O
  `saveRdo` com linhas de avanço toma a mesma trava **antes** de conferir as atividades (no RDO, a trava da obra vem
  antes da linha do RDO; nenhum caminho faz o contrário). Sem ela, um admin virando a atividade em grupo enquanto o
  RDO salva deixaria o avanço apontando para um grupo.
- Model de negócio novo: adicione em `TENANT_MODELS` ([src/lib/tenant-models.ts](../../src/lib/tenant-models.ts)),
  senão o extends passa direto por ele (e a trava do schema no `check:isolation` fica vermelha).
- Id de vínculo vindo de formulário (contato, empresa, oportunidade, categoria, obra): confira com `ownRef` de
  [src/lib/queries/org-refs.ts](../../src/lib/queries/org-refs.ts) (id de outra empresa vira `null`). Na **edição**,
  use `editedLink`: campo ausente do formulário mantém o valor atual, presente e vazio limpa, igual ao atual passa sem
  consultar. Uma action que recebe JSON em vez de `FormData` (a compra) usa o núcleo dela, `editedValue`, com
  `Object.hasOwn(input, "<campo>")` como "presente". Uma tela que não mostra o campo nunca apaga o vínculo; e o select de vínculo põe o valor atual entre as
  opções com `withCurrentOption` ([src/lib/forms/with-current-option.ts](../../src/lib/forms/with-current-option.ts)),
  senão o navegador manda "" quando o atual não está na lista (oportunidade ganha, lista cortada em 1000).
- Vínculo com outro módulo (a obra numa tarefa, num lançamento ou numa compra): além do `ownRef`, a action confere a
  tela do outro módulo (`canUseScreen(ctx, "obras")`). Sem ela, o id recebido conta como ausente: a criação grava
  `null` e a edição mantém o atual. Assim, quem não tem a tela não liga nem solta o vínculo mandando o campo à mão.
- `check:isolation` verde prova que o Postgres respeita o filtro que a query já traz — não que
  `tenantDb`, a DAL ou as actions estão passando esse filtro. Só o vermelho é garantia de algo.
