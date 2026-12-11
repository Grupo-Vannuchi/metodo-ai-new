# Orçamentos 7b-2: o envio do arquivo SINAPI e a importação em fatias — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** OWNER/ADMIN sobe o arquivo mensal do SINAPI na tela "Tabelas SINAPI", marca os estados e os regimes, e a
importação anda em fatias até as tabelas ficarem prontas; dá para apagar uma tabela. Sem migration: as seis tabelas
já estão no ar desde o 7b-1 (#363).

**Architecture:**
- **Leitura pura** em `src/lib/sinapi/`: `layout.ts` (o layout do arquivo e o parser de uma célula), `zip-order.ts`
  (põe as entradas do zip na ordem que o leitor em partes precisa, sem copiar nem descompactar), `cursor.ts` (os
  passos e o cursor da retomada, com zod) e `read.ts` (`validateWorkbook` e `readSlice` sobre o `WorkbookReader` do
  exceljs). Nada disso toca o banco: o `check:orcamentos` testa tudo com um xlsx sintético, sem banco, no CI.
- **Banco** em `src/lib/sinapi/`: `locks.ts` (as três travas), `import.ts` (criar, rodar uma fatia, falhar, expirar a
  abandonada), `bulk-insert.ts` (as linhas do arquivo por `INSERT ... SELECT FROM unnest(...)`, D22) e `tables.ts`
  (apagar tabela e lembrar a última escolha). Só o `bulk-insert.ts` e a contagem da receita gravada (`$queryRaw` no
  `import.ts`) usam SQL cru, com o `organizationId` à mão; todo o resto passa pelo `tenantDb`. O
  `check:orcamentos:db` prova no Postgres local.
- **Entrada:** a rota `POST /api/sinapi/imports` (guia 05) recebe o arquivo e cria a importação; a server action
  `runSinapiSlice` roda uma fatia por chamada; `deleteSinapiTable` apaga. O cliente chama as fatias em laço, com o
  progresso na tela.

**Tech Stack:** Next.js 16 (route handler + server actions), Prisma 6.19 com `engineType = "client"` e `PrismaPg`,
exceljs 4.4.0 (`stream.xlsx.WorkbookReader`, só no Node), zod 4, next-intl, lucide-react. Sem dependência nova.

## Global Constraints

- Spec: [2026-12-08-orcamentos-design.md](../specs/2026-12-08-orcamentos-design.md), §2, §6, §7 e §8. Plano anterior:
  [2026-12-10-orcamentos-7b1-modulo-tabelas.md](2026-12-10-orcamentos-7b1-modulo-tabelas.md), seção "A divisão do 7b
  e o que fica para o 7b-2".
- Da spec, literal (§2):
  - "O arquivo vai a uma rota nova em `src/app/api/`, e o guia 05 vale inteiro."
  - "a tela `sinapi` com o módulo, e OWNER/ADMIN; o `declaredTooLarge` antes de ler o corpo, com teto de 30 MB; só
    .xlsx: o tipo declarado e a assinatura ZIP ("PK"); o `putPrivate`."
  - "Uma fatia por vez no servidor inteiro. [...] A fatia toma `pg_try_advisory_xact_lock(hashtext('sinapi_slice'))`.
    Quem não pega a trava responde 'aguarde', e o cliente tenta de novo em alguns segundos."
  - "Tempo por fatia: a fatia para com folga antes do limite de request do Passenger e grava onde parou."
  - "Só vale inteira. Até a importação ficar pronta, as linhas gravadas ficam presas ao registro e invisíveis para o
    orçamento. Se der erro, elas são apagadas."
  - "O arquivo é apagado no fim, com sucesso ou erro (`deleteMedia`)."
  - "Depois de 2 h sem fatia nova, ela vira 'erro (abandonada)', e as linhas e o arquivo são apagados. A conferência
    acontece ao abrir a tela e ao começar uma importação da empresa, sem cron novo."
  - "Cada fatia toma um `pg_advisory_xact_lock` por empresa + mês, e o índice único (empresa, mês, UF, regime) é a
    segunda rede."
  - "Uma célula fora do formato é erro da importação, com a aba e a linha, nunca uma linha pulada em silêncio."
  - "Apagar a última tabela de um mês apaga também o cadastro e a receita desse mês. A exclusão toma a mesma trava da
    importação (empresa + mês), na mesma transação."
- Notas do auditor para o 7b-2 (parecer de 10/12 sobre `72023a4`), literal:
  - "(a) `BudgetSettings` tem `organizationId @unique`. A gravação de `lastUfs`/`lastRegimes` não usa `upsert` (guia
    03): usa `findFirst` + `updateMany` ou `create`, com nova tentativa no P2002."
  - "(b) A exclusão de tabela não limpa `SinapiItem`/`SinapiRecipeLine` pelo `importId`: o cadastro e a receita do mês
    são da 1ª importação e servem às outras tabelas do mês. Pelo `importId`, só quando a importação falha."
  - "(c) As gravações em lote contam com os índices únicos como 2ª rede: o plano diz como o lote reage ao P2002
    (`skipDuplicates`, ou erro com a aba e a linha)."
- Exigências do auditor sobre a ordem do zip (11/12), literal:
  1. "LOCALIZE AS ENTRADAS PELO DIRETÓRIO CENTRAL, não percorrendo os cabeçalhos locais [...] Recuse, como 'não é a
     planilha da Caixa': criptografia (bit 0), zip64, mais de um disco, nome duplicado e a falta de workbook.xml,
     workbook.xml.rels ou sharedStrings.xml. [...] Sobre a flag 3: decida no plano entre aceitar (com um caso no
     check) e recusar com mensagem clara. Não deixe implícito."
  2. "NO CHECK, FAÇA O CAMINHO RUIM ESTOURAR [...] troque o `tmp.file` do módulo `tmp` (o mesmo que o exceljs
     carrega) por um que lança erro durante o caso. Mutação obrigatória: sem a reordenação, o caso tem de falhar por
     esse erro. Mais um caso de parar no meio (break) com a mesma armadilha armada."
  3. "ESCREVA NO PLANO QUE ISSO DEPENDE DO COMPORTAMENTO INTERNO DO exceljs 4.4.0 (a condição da linha 110) e que é o
     check que protege numa troca de versão. Não mexa na versão do exceljs neste PR."
  4. "Depois de reordenar, confira as três primeiras entradas antes de entregar ao WorkbookReader (uma asserção barata)
     e devolva o erro de formato se não baterem."
- O arquivo real da Caixa: só leitura. **Nada dele vai para o repositório** (nem o xlsx, nem cópia, nem trecho com
  dado). Só entram no plano e no código os textos de cabeçalho, os rótulos e os valores de "Tipo Item", que são da
  Caixa. A medição (Task 5) lê o arquivo pelo caminho dado como argumento, sem copiar.
- O nome do ERP de referência não aparece em código, i18n, commit, PR nem plano.
- Não mexer na versão do exceljs (4.4.0).
- i18n: **52 chaves novas por idioma**, de 4418 para 4470, todas na Task 4, com o `CLAUDE.md` no mesmo commit.
- "Mexeu numa fonte de verdade, atualize o guia no mesmo commit" (CLAUDE.md): scripts do `package.json` → guia 06
  (Tasks 1 e 2); `lib/queries/`, travas e SQL cru → guia 03 (Task 2); `app/api/` → guia 05 (Task 3); quem faz o quê na
  tela → guia 04 (Task 4).
- Antes de cada commit, com `</dev/null`:
  `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel`, e, a partir da
  Task 1, `npm run check:orcamentos`; a partir da Task 2, `npm run check:orcamentos:db` (local). O `$S/cinco.sh` é
  um atalho do scratchpad da Dev para as cinco do `CLAUDE.md` (`typecheck`, `lint`, `build`, `check:isolation` e
  `check:node`, parando na primeira que falhar); sem ele, rode as cinco.
- Banco: só o Postgres local (`localhost:5433`). Nenhuma migration neste PR. Os scripts que gravam recusam outro host
  (`assertLocalDatabase`) e armazenamento fora do disco local (`assertLocalStorage`, novo).
- Branch `feature/orcamentos-7b2`, criada da `main` (`3fa53e6`, com o 7b-1 no ar) só depois do APROVADO do auditor.
  O plano é commitado nela em `docs/superpowers/plans/2026-12-11-orcamentos-7b2-envio-fatias.md`.
- PR sempre em rascunho; `gh pr ready` só com o APROVADO do auditor e o validate verde. Push, PR, navegador e dados de
  teste: com o "Pode" do Eduardo pela caixa, avisando o auditor antes de abrir a caixa.

## O achado de 11/12: o leitor em partes passava pelo disco

Conferido nos metadados do zip do arquivo real (e pelo auditor, de forma independente) e provado com planilhas
sintéticas:
- No arquivo da Caixa, a ordem das entradas é: `[Content_Types].xml`, `_rels/.rels`, `xl/_rels/workbook.xml.rels`,
  as 10 abas (`sheet1..sheet10`), `xl/workbook.xml`, o desenho, `xl/sharedStrings.xml`, `xl/styles.xml` e o resto.
  As abas somam 106 MB descompactados. Nenhuma entrada tem a flag 3 (descritor de dados), não há zip64, é um disco
  só, sem nome repetido, e o diretório central termina no EOCD.
- O exceljs 4.4.0 (`lib/stream/xlsx/workbook-reader.js`, a condição `this.sharedStrings && this.workbookRels` perto
  da linha 110) só lê uma aba direto do zip se já leu o `sharedStrings.xml` e o `workbook.xml.rels`; senão, grava a
  aba num arquivo temporário (`tmp.file`) e lê no fim. A linha 17 liga o `tmp.setGracefulCleanup()`: os temporários
  só somem quando o **processo** sai.
- Consequência: cada fatia gravaria até 106 MB em `/tmp` e, ao parar no meio (o que toda fatia faz, menos a última),
  deixaria o resto lá enquanto o processo do site vivesse. Os números da spec (263 MB e 6,7 s) passaram por esse
  caminho; a medição da Task 5 refaz com o caminho direto, e a spec é corrigida com ela.
- O zip que o próprio exceljs grava (`writeBuffer`) tem a **mesma** ordem ruim (abas antes do `sharedStrings.xml` e
  do `workbook.xml`) e também não usa a flag 3. Por isso o xlsx sintético dos checks exercita o mesmo caminho do
  arquivo real.
- A solução (`zip-order.ts`): antes do `WorkbookReader`, as entradas são reordenadas na memória (só `subarray` do
  mesmo Buffer), com `workbook.xml`, `workbook.xml.rels` e `sharedStrings.xml` na frente. Provado no protótipo
  sintético: nomes das abas certos, 0 temporário no caminho e 0 depois de parar no meio.
- **Isso depende do comportamento interno do exceljs 4.4.0** (a condição da linha 110). Quem protege numa troca de
  versão é o caso do `check:orcamentos` com o `tmp.file` armado para estourar (Task 1). A versão do exceljs não muda
  neste PR.

## O segundo achado de 11/12: o leitor de zip encerrava antes da hora

No protótipo, o `check:orcamentos:db` falhou às vezes com `missing_sheet` no CSD. Investigado até a causa:
- Reprodução sem banco: `readSlice` com a gravação (o `sink`) esperando N ms a cada lote. Com 0 e 1 ms, 0 falha em
  10; com 5 ms, 8 em 10; com 20, 50 e 200 ms, 10 em 10. Sempre `missing_sheet` na aba seguinte à que acabou.
- A causa, provada com um registro dentro do `unzipper` 0.10.14 (o leitor de zip que o exceljs 4.4.0 usa): o
  `Parse` emite `'end'` assim que lê o fim do zip (o `'finish'` no topo de `lib/parse.js`), mesmo com entradas ainda
  na fila, sem entrega. No registro: `EMIT end: unread=13`. O `lib/utils/iterate-stream.js` do exceljs para nesse
  `'end'`, e as 13 entradas (as abas de ICD em diante) nunca chegam.
- Quando acontece: o leitor do zip só corre na frente enquanto o resto do arquivo cabe nos buffers das streams, ou
  seja, quando as entradas que faltam são pequenas e o consumidor está parado esperando o banco. No xlsx sintético é
  sempre; no da Caixa, depois da última aba grande (as abas lidas têm de 5,6 a 23,4 MB de XML descompactado, muito
  acima dos buffers; tamanhos lidos do diretório do zip). No arquivo real o risco é pequeno, mas não é zero, e o
  check precisa ser estável.
- A correção (D18): uma entrada de guarda de 1 MiB, gravada sem compressão, depois da última entrada de verdade. O
  leitor do zip não passa dela antes de o exceljs ter pegado todas as anteriores, e o exceljs só a drena (nome que ele
  não lê). Com a guarda: 0 falha em 10 com 0, 1, 5, 20, 50 e 200 ms; o `check:orcamentos:db` passou 3 vezes seguidas.
- Mutação: sem a guarda, o caso novo do `check:orcamentos` (gravação lenta) falha sozinho, com `missing_sheet`.
- **Também depende de comportamento interno** (do `unzipper` 0.10.14, que vem com o exceljs 4.4.0). Quem protege
  numa troca é o caso da gravação lenta.

## Decisões deste plano

Marcadas **DESVIO** quando mudam o que a spec diz.

- **D1. Reordenar o zip na memória, pelo diretório central** (o achado acima e as 4 exigências do auditor). Recusas
  ("O arquivo não é a planilha .xlsx da Caixa", código `not_xlsx`): sem EOCD; mais de um disco; zip64; entrada
  criptografada (bit 0); **entrada com descritor de dados (bit 3): RECUSADA** (o arquivo da Caixa e o do exceljs não
  usam; aceitar exigiria confiar no leitor em partes para achar o fim de cada entrada, e não há como testar isso com o
  exceljs, que nunca grava a flag); nome duplicado; cabeçalho local fora do lugar que o diretório diz; diretório
  central que não termina no EOCD; EOCD que não termina o arquivo; entradas que não ficam encostadas uma na outra a
  partir do byte 0 (cada uma tem de terminar, pelo tamanho comprimido do diretório, onde a próxima começa); nome do
  cabeçalho local diferente do nome no diretório; falta de `xl/workbook.xml`, `xl/_rels/workbook.xml.rels` ou
  `xl/sharedStrings.xml`. Conferido no arquivo real (30 entradas, todas encostadas, EOCD no fim) e no do exceljs
  (17): a regra estrita não barra nenhum dos dois. Depois de reordenar, o nome das três primeiras entradas é
  conferido no cabeçalho local (a asserção pedida; com a conferência por entrada, ela é redundante por construção, e
  a mutação que tira só ela passa: está dito no código).
- **D2. As abas exigidas vêm na ordem do arquivo da Caixa** (ISD, ICD, CSD, CCD, Analítico, como saem do zip). A
  leitura em partes nunca volta: os passos seguem essa ordem, e um arquivo com outra ordem é recusado na 1ª fatia
  ("As abas não estão na ordem do arquivo da Caixa", `sheet_order`).
- **D3. Uma importação em andamento por EMPRESA** (mais rígido que a spec, que recusa só a do mesmo mês). O mês só é
  conhecido depois de ler o arquivo, e recusar depois de subir 14 MB é pior. A rota confere antes de gravar o
  arquivo, e a criação confere de novo sob a trava `sinapi_upload:<empresa>`. A recusa do mesmo mês continua na 1ª
  fatia (`month_in_progress`), como segunda rede.
- **D4. DESVIO (§2 item 8 e o caso "um par já importado aparece travado" da §7):** o par estado + regime que já
  existe no mês é **pulado e informado** ("Já existiam neste mês e foram mantidos: SP Onerado..."), em vez de aparecer
  marcado e travado antes do envio. Motivo: o mês vem do arquivo, e a tela só sabe qual é depois da 1ª fatia; travar
  antes exigiria uma pausa para confirmar no meio da importação. Se todos os pares marcados já existem, a importação
  falha com "Todos os estados e regimes marcados já existem neste mês" (`nothing_new`).
- **D5. Mês republicado: compara as composições E as linhas** do Analítico com o que está gravado (a spec fala só das
  composições). Mais rígido e de graça: as duas contagens saem da mesma passada.
- **D6. A 1ª fatia só confere e prepara**, numa transação curta: valida as 5 abas (mês da linha 3, rótulo da linha
  4, cabeçalho da linha 10, colunas dos estados), lê o Analítico inteiro (cada célula no formato e as contagens),
  toma a trava do mês, aplica D3/D4/D5, cria as tabelas com `ready: false` e grava o cursor. Nenhum preço. Os dados
  das abas de preço são conferidos célula a célula nas fatias seguintes; um erro ali limpa tudo pelo `importId`.
- **D7. A fatia:** orçamento de 20 s contados do **início da chamada** (com o download do arquivo), conferido depois
  de cada linha; transação com `{ maxWait: 5_000, timeout: 50_000 }`; lotes de 1.000 linhas da aba (até 27.000
  preços com 27 estados), gravados em comandos de 2.000 linhas (D22). A fatia sempre anda ao menos uma linha. Os
  20 s deixam folga para o proxy da Hostinger (cerca de 60 s, `src/app/api/realtime/route.ts`). Medido na Task 5
  (seção "A medição de 11/12"): a maior fatia teve 20,5 s na rodada do repositório (20,2 e 20,4 s no protótipo).
- **D8. Ordem das travas:** fatia (global, `pg_try_advisory_xact_lock`) → mês (`sinapi_month:<empresa>:<AAAA-MM>`) →
  linha da importação (o `updateMany` que "reivindica" a importação). A exclusão de tabela e a limpeza de uma
  importação que falhou tomam só a do mês e depois a linha. O envio toma só `sinapi_upload:<empresa>`. Ninguém pega a
  global esperando: ela é `try`. Na 1ª fatia o mês só aparece depois da leitura, e a linha só é tocada depois da
  trava do mês, então a ordem vale nela também.
- **D9. Lotes e o P2002 (nota c):** sem `skipDuplicates` em lugar nenhum. Dentro da fatia, o leitor recusa o código
  repetido com a linha exata (`duplicate_row`). Entre fatias, quem pega é o índice único: a violação (que o Prisma
  devolve no `$executeRaw` como P2010 com o código 23505 do Postgres, D22) vira `duplicate_rows`, com a aba e as
  linhas do lote. Nos dois casos, a importação falha e é limpa pelo `importId`.
- **D10. Os lotes e o cursor vão na mesma transação.** Uma fatia que cai antes do commit não deixa nada; a próxima
  recomeça do cursor gravado. Por isso a retomada é determinística. **Nada some em silêncio (ajuste do auditor):** na
  fatia, toda gravação por id confere a contagem. A reivindicação, o cursor gravado quando a leitura não acabou, cada
  tabela marcada pronta e a importação em READY exigem `count === 1`; se não, `SliceGone` e rollback. Sem isso, um
  cursor que não avança faria a próxima fatia regravar os lotes (e virar `duplicate_rows`), e uma importação poderia
  ficar "pronta" faltando tabela, ou com as tabelas prontas e ela em READING. Sob a trava do mês e depois da
  reivindicação, a contagem 0 é inalcançável hoje; a conferência mantém isso se um dia deixar de ser.
- **D11. O insumo que só existe no Analítico** (os 1.330 "SEM PREÇO" do arquivo de 10/2026) entra no cadastro do mês,
  com a descrição e a unidade da linha da receita, e **sem linha de preço** nas tabelas. O insumo com a célula de
  preço vazia num estado ganha a linha de preço com `value` nulo ("sem preço"), como diz o schema. O custo vazio de
  uma composição é erro (`bad_cell`): no arquivo, sem custo é 0.
- **D12. Números:** preço e custo com `toFixed(2)`, coeficiente com `toFixed(7)` (as casas das colunas). Texto, número
  negativo, infinito ou acima de 10^11 é `bad_cell`. Mais casas que a coluna não é erro (o arquivo de 10/2026 tem no
  máximo 2 e 7).
- **D13. Linha inteira vazia é ignorada** (não é célula fora do formato). Os textos são cortados em descrição 1.000,
  unidade 20 e grupo 200 (o arquivo de 10/2026 chega a 425, 6 e 91).
- **D14. A abandonada:** a conferência roda ao abrir a tela e no envio (spec). Além disso, a fatia de uma importação
  parada há 2 h ou mais falha como abandonada, em vez de continuar.
- **D15. Sem continuar sozinho ao abrir a tela.** Uma importação em andamento aparece com o botão "Continuar".
- **D16. O tipo declarado:** aceita o tipo do xlsx, ou vazio ou `application/octet-stream` com o nome terminando em
  `.xlsx` (alguns navegadores no Windows mandam assim). A prova de verdade é a assinatura "PK\x03\x04" e a ordem do
  zip (D1), conferidas na rota antes de gravar.
- **D17. A medição em script do repositório** (`scripts/measure-sinapi-slice.ts`): chama o `runSlice` real, com o
  arquivo lido do lugar dele a cada fatia (injeção de `readBytes`, sem cópia), numa empresa temporária do banco local,
  apagada no fim. Imprime só números.
- **D18. A entrada de guarda do zip** (o segundo achado): `streamOrderParts` devolve as entradas, depois a guarda
  (`metodoai-stream-guard`, 1 MiB de zeros, método 0, construída uma vez e só lida), depois o diretório central. O
  diretório não a lista: o leitor em partes só pula o diretório. Todas as partes menos a guarda continuam sendo
  `subarray` do Buffer do arquivo.
- **D19. A receita não confere as referências cruzadas.** Uma linha "COMPOSICAO" do Analítico que cita uma composição
  que não está no CSD não é erro: o orçamento (PR 8) resolve a composição pelo cadastro do mês e mostra o que faltar.
  Conferir exigiria guardar todos os códigos do CSD entre fatias.
- **D20. O cursor fica na importação pronta.** O `READY` mantém o `cursor` (com os pares pulados de D4), para a tela
  dizer o que foi mantido; o `fileRef` vira nulo, e o arquivo é apagado depois do commit.
- **D21. A limpeza tem transação própria e mais longa:** `failImport` e a exclusão de tabela com
  `{ maxWait: 5_000, timeout: 45_000 }`. A pior importação (27 estados e os dois regimes) grava 850.392 linhas de
  preço (5.038 insumos e 10.710 composições, vezes 27, vezes 2; a célula vazia também vira linha, D11), 57.096 de
  receita e uns 17 mil itens. Medido na Task 5: apagar 850.392 preços, 15.833 itens e 7.360 linhas de receita de
  uma importação que falhou no último passo levou 1,5 s (3,8 s numa rodada anterior; corte: 15 s), sem sobra.
- **D22. As linhas do arquivo vão por `INSERT ... SELECT FROM unnest(...)`, não por `createMany`** (o achado da
  memória, abaixo). Aprovada pelo auditor com seis exigências, todas no plano:
  1. **Um módulo só:** `src/lib/sinapi/bulk-insert.ts` (`insertSinapiItems`, `insertSinapiPrices`,
     `insertSinapiRecipeLines`). Template marcado do Prisma (`$executeRaw\`...\``); nunca `$executeRawUnsafe` nem
     `Prisma.raw` com dado. Um comando por 2.000 linhas (`SINAPI_INSERT_ROWS`), cada coluna numa matriz (o limite de
     65.535 parâmetros não pesa: são até oito por comando).
  2. **Empresa, importação e mês são parâmetros escalares do `SELECT`**, nunca coluna das matrizes: nenhuma linha
     consegue levar outra empresa. O `organizationId` vem da importação relida pelo `tenantDb` (`runSlice`), da
     mesma empresa do contexto.
  3. **O preço acha a tabela por `JOIN`**, nunca por um id vindo do código: `JOIN "sinapi_tables" t ON
     t."organizationId" = ${orgId} AND t."importId" = ${importId} AND t.uf = r.uf AND t.regime = r.regime`. Por
     isso a linha de preço da leitura (`PriceRow`) leva a UF e o regime, não mais o id da tabela. **Toda** escrita
     confere que o `$executeRaw` devolveu exatamente o tamanho do lote; se não, lança `SinapiWriteMismatch` (o
     `JOIN` não engole linha em silêncio). Esse erro não é do arquivo: a fatia inteira volta atrás, a importação
     fica onde estava, a action devolve `unknown` (a tela mostra o erro genérico) e, se ninguém mexer, a importação
     vira abandonada em 2 h.
  4. **Tipos:** `::text[]`, `::"SinapiItemKind"[]`, `::"SinapiRegime"[]` (o regime do `JOIN`), `::int[]` e
     `::numeric[]`. Os decimais vão como `numeric[]`, a partir do texto da leitura (`toFixed`, D12), **nunca por
     `float8`**. O id é `gen_random_uuid()::text`: a coluna é texto, e o `@default(cuid())` só vale no `create` do
     Prisma. Sem `skipDuplicates` (D9).
  5. **Guia 03:** o item "SQL cru numa request de usuário" (que dizia "`duplicates.ts` é a exceção") vira a lista de
     todas as exceções de SQL cru, no mesmo commit da Task 2: os dígitos de CNPJ e telefone (`duplicates.ts`,
     `whatsapp/ingest.ts`, `import-csv.ts`), a conferência de membro da automação (`automation/engine.ts`), a
     numeração do quadro de tarefas (`task-board.ts` e `tasks/board.ts`), as linhas do SINAPI (o porquê, com a versão
     do Prisma, as garantias e o check) e a busca por e-mail (`user-email.ts`, tabela global).
  6. **Fora do escopo** (só observação, sem mexer agora): a retenção dos 100 planos vale para qualquer `createMany`
     grande do app, como a importação de CSV do CRM (`import-csv.ts`) e o cronograma de Obras
     (`obra-activities.ts`); também os destinatários de campanha e de envio de e-mail em massa (`campaigns.ts`,
     `email-broadcasts.ts`) e a ida de contatos para o funil (`contacts-to-funnel.ts`). Um `createMany` grande isolado
     fica preso só até 100 entradas novas do log; pesa quando vêm muitos seguidos, como na importação.

  **As provas** (`check:orcamentos:db`, casos 1 e 14 a 16):
  - caso 1: o cadastro e a receita gravados, coluna a coluna (as colunas são ligadas por posição);
  - caso 14, a borda de arredondamento: o preço 2,675 (o double é 2,67499..., o `toFixed(2)` dá 2,67; o Postgres
    arredondaria 2,675 para 2,68) e um coeficiente de 8 casas com 17 dígitos (123456789,12345678), comparados com o
    que o `createMany` grava a partir do mesmo texto, lado a lado: 2,67 e 123456789,1234568;
  - caso 15, (i): uma tabela da empresa B com a mesma importação, UF e regime de uma tabela de A, criada direto no
    banco. A importação de A termina certa e a tabela de B fica com 0 preços;
  - caso 16, (ii): uma tabela da importação apagada entre duas fatias. Imita a exclusão de tabela do 7b-2 rodando
    durante a importação: no app isso não acontece, porque a exclusão só pega tabela pronta e toma a trava do mês,
    então o caso faz o papel de uma exclusão que escapou dessas regras (um defeito nela, ou alguém no banco). A fatia
    seguinte lança `SinapiWriteMismatch` **com rollback**: nenhum preço dela fica gravado (a outra tabela continua
    com os 2 preços da fatia anterior), e o cursor e o `lastSliceAt` da importação não mudam.

  **As mutações** (tabela B1 a B25 na Task 2; cada uma pega no caso esperado, conferido no protótipo, menos as
  equivalentes): a repetida que
  não vira `duplicate_rows` (B11), a descrição trocada com a unidade (B12), outra empresa nos preços, no cadastro e na
  receita (B13, B21 e B22), a posição deslocada (B14), sem a empresa no `JOIN` (B15: `SINAPI prices: 6 rows written of
  3`, caso 15), sem a empresa no `JOIN` e a contagem com `>=` (B16: a tabela de B recebe os preços, caso 15), sem a
  conferência da contagem (B18: a fatia passa sem a tabela, caso 16) e o coeficiente por `float8` (B19: grava
  123456789,123457 no lugar de 123456789,1234568, caso 14). **A contagem com `>=` sozinha (B17) é mutante
  equivalente**: com a empresa no `JOIN`, o índice único (empresa, mês, UF, regime) deixa uma tabela só por
  importação, UF e regime, e o `JOIN` nunca multiplica linha; ela só entra junto com "sem a empresa no `JOIN`" (B16).
  **O preço por `float8` (B20) também é equivalente**: depois do `toFixed(2)` e do teto de 10^11 (D12), um preço tem no
  máximo 13 dígitos, e o `float8` guarda 15. **As três conferências da D10 (B23 a B25) também são equivalentes**:
  a contagem 0 é inalcançável sob a trava do mês e depois da reivindicação, então não há caso que as derrube.

## As notas do auditor e os 6 pontos do 7b-1

- **(a)** `saveLastChoice` em `src/lib/sinapi/tables.ts`: `findFirst` → `updateMany` pelo id, ou `create`; no P2002,
  uma nova volta (que acha a linha e faz o `updateMany`). Caso 17 do `check:orcamentos:db` (duas gravações em
  paralelo, uma linha só).
- **(b)** `removeSinapiTable` apaga a tabela (os preços vão em cascata) e, só se não sobrar nenhuma tabela do mês
  (prontas ou não), o cadastro e a receita **do mês**. Pelo `importId`, só no `failImport`. Casos 11 e 9.
- **(c)** D9.
- **Rota pelo guia 05:** `getOrgContext` (401), tela `sinapi` com o módulo (403), OWNER/ADMIN (403),
  `declaredTooLarge` de 30 MB antes de ler o corpo, `file.size` de novo depois, tipo (D16), "PK" e a ordem do zip,
  `putPrivate`, e o `deleteMedia` se a criação falhar. O guia 05 vai no mesmo commit (Task 3).
- **Abandonada sem cron:** `expireAbandonedImports` na página e na rota; `failImport` com a condição
  `lastSliceAt < corte`, para não matar uma importação que acabou de andar. Caso 8.
- **Fatia medida e trava global documentada:** Task 5 (a seção abaixo) e guia 03 (Task 2).

## O achado de 11/12 (noite): a memória do `createMany`

A primeira medição com o arquivo real (27 estados, dois regimes) gravava por `createMany` em lotes de 1.000 linhas:
7 fatias, pico de **1,1 GB** de RSS e uma fatia de 23,2 s. A causa, provada com um heap snapshot e a cadeia de quem
segura a memória:
- O Prisma 6.19.3 guarda **sempre**, mesmo sem `DEBUG`, as últimas 100 chamadas do seu log de depuração num array do
  módulo (`node_modules/@prisma/client/runtime/client.js`: `Zt.push(...)`, limite `Xu=100`). Uma dessas chamadas é
  "query plan created", com o plano inteiro; no `createMany`, o plano leva o SQL e os valores de todas as linhas.
- Lotes de 1.000 linhas prendem uns 150 MB; de 5.000, uns 750 MB. Com o heap vivo maior, o V8 deixa o lixo crescer
  até 1,1 GB antes de coletar.
- As partes, medidas em separado: só a leitura (sem banco) teve pico de 351 MB, e reler o arquivo em 50 fatias não
  vaza (estável em ~260 MB); só a gravação, em lotes de 250, ficou estável em ~320 MB; o WebAssembly do Prisma ficou
  em 6 MB e não cresce.
- Alternativas no fluxo real, sem coleta forçada: `createMany` de 250 deu pico de 601 MB, mas 269 s e 13 fatias;
  `INSERT ... SELECT FROM unnest` (D22) deu pico de 592 MB, 48 s e 4 fatias.

## A medição de 11/12 (arquivo real, 27 estados, dois regimes, D22)

`npm run measure:sinapi`, na rodada do repositório (commit 5701ebf, Task 5), no Postgres local, numa empresa
temporária apagada no fim, com o `bulk-insert.ts` final (o `JOIN` e a conferência da contagem); entre parênteses, as
rodadas do protótipo (a primeira com o `JOIN`, a segunda com o `INSERT` sem o `JOIN`):

| | 20 s por fatia | 5 s por fatia |
|---|---|---|
| fatias | 3 (a 1ª, que confere o arquivo: 2,0 s) (protótipo: 3 e 4) | 10 |
| maior fatia | 20,5 s (20,2 e 20,4 s) | 5,9 s (5,9 e 5,8 s) |
| pico de RSS numa fatia | 552 MB (548 MB) | 568 MB (523 MB) |
| pico de RSS do processo (as três rodadas juntas) | 585 MB (561 e 592 MB) | |
| gravado | 54 tabelas, 17.078 itens, 57.096 linhas de receita, 850.392 preços | o mesmo |

- Limpeza de uma importação que falhou no último passo: 2,1 s (1,5 e 3,8 s) (D21), sem sobra. Temporários do
  exceljs: 0. A empresa temporária foi apagada (0 `sinapi-medir-%` no banco depois).
- **Cortes:** fatia ≤ 23 s e limpeza ≤ 15 s, como fixados antes de medir: passam. A memória: eu tinha fixado
  450 MB, a partir dos "~300 MB" da spec, que eram só da leitura. O medido é de 561 a 592 MB de RSS no local (Windows),
  com uns 100 MB de base do processo: a fatia soma até uns 490 MB (o pior das rodadas), e a trava global, que é do
  banco, garante uma fatia por vez mesmo com mais de um processo no servidor. A leitura sozinha já passa de 250 MB
  acima da base (as abas lidas têm de 5,6 a 23,4 MB de XML descompactado, e cada fatia relê o arquivo do começo). Os
  números são do Windows local, não da Hostinger.
- **O critério do auditor para a memória:** pico de produção + fatia medida ≤ 70% do limite de memória física da
  conta. Os números vieram do hPanel ("Uso de recursos", memória física, 7 dias), lidos em 11/12/2026:
  limite de 3.072 MB, pico de 545 MB e média de 313 MB.
  - A conta: 545 + 490 = 1.035 MB, uns 34% do limite; o teto do critério é 0,7 × 3.072 ≈ 2.150 MB. **Passa**, com
    uns 1.115 MB de folga.
  - Mesmo somando o processo local inteiro (585 MB, base incluída) ao pico, dá 1.130 MB, uns 37% do limite.
  - A conferência em produção fica para depois do merge: olhar o pico do hPanel durante a primeira importação real.
    Se ele passar dos 70%, a discussão é reduzir a fatia ou um `worker_thread` com `resourceLimits`.
- **O disco do banco:** a importação inteira (27 estados, dois regimes) ocupa uns 268 MB com os índices (seção "A
  fatia, medida no 7b-2" da spec). O banco de produção tem 8 GB no plano atual, então uma importação cabe com folga.
  Os dados são por empresa e ficam até alguém apagar a tabela: uma empresa que importasse tudo todo mês somaria uns
  3,2 GB por ano. O uso esperado é de 1 ou 2 estados, uns 35 a 45 MB por mês (26,4 MB de cadastro e receita, mais
  4,5 MB de preços por estado e regime). Vale olhar o disco do banco depois dos primeiros meses de uso.
- **Registro: a redução por zip filtrado ficou fora** (sem D23, de acordo com o auditor). Tentada e medida: dar ao
  leitor só as entradas que ele lê (as abas do passo, a tabela de textos e o workbook), duas vezes cada, em processo
  novo. Conferência: 2,03 e 2,16 s → 1,81 e 1,92 s; pico 261 e 242 → 252 e 246 MB. Retomada no CCD: 3,31 e 3,04 s →
  3,15 e 2,79 s; pico 301 e 297 → 270 e 280 MB. As mesmas linhas. O ganho é pequeno: as abas não lidas já são só
  descompactadas e descartadas (`autodrain`), sem montar nada.

## Mapa dos arquivos

| Arquivo | Task | O que faz |
|---|---|---|
| `src/lib/sinapi/layout.ts` (novo) | 1 | layout do arquivo, erros, parser de célula; puro, o cliente importa |
| `src/lib/sinapi/zip-order.ts` (novo) | 1 | reordena o zip pelo diretório central (D1) e põe a guarda (D18); puro |
| `src/lib/sinapi/cursor.ts` (novo) | 1 | passos, pares, cursor e erro (zod), progresso; puro |
| `src/lib/sinapi/read.ts` (novo) | 1 | `validateWorkbook` e `readSlice` (exceljs); server-only, sem banco |
| `scripts/lib/sinapi-fixture.ts` (novo) | 1 | o xlsx sintético no layout real, com as abas de enfeite |
| `scripts/sinapi-fixture.ts` (novo) | 1 | grava o xlsx sintético num caminho (para a prova na tela) |
| `scripts/check-orcamentos.ts` (novo) | 1 | `check:orcamentos`, sem banco, no CI |
| `scripts/lib/local-db.ts` | 2 | + `assertLocalStorage` |
| `src/lib/sinapi/locks.ts` (novo) | 2 | as três travas |
| `src/lib/sinapi/bulk-insert.ts` (novo) | 2 | as linhas do arquivo por SQL cru (D22): escalares, `JOIN`, contagem |
| `src/lib/sinapi/import.ts` (novo) | 2 | criar, fatia, falhar, expirar |
| `src/lib/sinapi/tables.ts` (novo) | 2 | apagar tabela, lembrar a escolha |
| `scripts/check-orcamentos-db.ts` (novo) | 2 | `check:orcamentos:db`, local |
| `src/lib/queries/sinapi.ts` | 2 | + `getSinapiUploadState` (o caso 17 prova) |
| `src/lib/sinapi/upload.ts` (novo) | 3 | o tipo declarado e os estados e regimes marcados; puro (o check testa) |
| `src/app/api/sinapi/imports/route.ts` (novo) | 3 | o envio |
| `src/app/actions/sinapi.ts` (novo) | 3 | `runSinapiSlice` e `deleteSinapiTable` |
| `src/components/sinapi/sinapi-upload.tsx` (novo) | 4 | o painel de envio com o laço |
| `src/components/sinapi/delete-table-button.tsx` (novo) | 4 | apagar com confirmação |
| `src/app/[locale]/app/sinapi/page.tsx` | 4 | o painel, a coluna de apagar e a abandonada |
| `src/messages/pt.json`, `en.json` | 4 | 52 chaves |
| `scripts/measure-sinapi-slice.ts` (novo) | 5 | a medição com o arquivo real (`npm run measure:sinapi`) |
| `package.json`, `.github/workflows/ci.yml` | 1, 2 | os scripts e o passo do CI |
| guias 03, 04, 05, 06, `CLAUDE.md`, spec §2 | 1–5 | documentação no mesmo commit |

---

### Task 1: a leitura do arquivo, sem banco (`check:orcamentos` no CI)

**Files:**
- Create: `src/lib/sinapi/layout.ts`, `src/lib/sinapi/zip-order.ts`, `src/lib/sinapi/cursor.ts`, `src/lib/sinapi/read.ts`
- Create: `scripts/lib/sinapi-fixture.ts`, `scripts/sinapi-fixture.ts`, `scripts/check-orcamentos.ts`
- Modify: `package.json` (o script `check:orcamentos`), `.github/workflows/ci.yml` (o passo e o comentário),
  `docs/guia/06-antes-de-commitar.md` (a ordem do CI, o parágrafo do check e o resumo)

**Interfaces:**
- Consumes: nada de task anterior. Do repositório: `exceljs` 4.4.0 (`ExcelJS.stream.xlsx.WorkbookReader`), `zod`, o
  shim de `server-only` do `scripts/tsconfig.server.json`.
- Produces (as Tasks 2 a 5 usam exatamente estes nomes):
  - `layout.ts`: `SINAPI_UFS`, `SinapiUf`, `isSinapiUf`, `SINAPI_REGIMES`, `SinapiRegimeName`, `isSinapiRegime`,
    `SinapiKind`, `SINAPI_MAX_BYTES` (30 MB), `XLSX_MIME`, `SINAPI_ERROR_CODES`, `SinapiErrorCode`, `SinapiErrorInfo`
    (`{ code, sheet?, row?, rowTo?, column?, uf? }`), `class SinapiError` (`.info`), `columnLetter(n)`,
    `monthDate("AAAA-MM"): Date`, `monthKey(Date): "AAAA-MM"`.
  - `zip-order.ts`: `looksLikeZip`, `localEntryName`, `STREAM_FIRST`, `STREAM_GUARD_NAME`, `STREAM_GUARD_BYTES`,
    `streamOrderParts(buf): Buffer[] | null`.
  - `cursor.ts`: `SinapiPair` (`{ uf, regime }`), `SinapiTablePair` (+ `tableId`), `SinapiCursor`, `SinapiProgress`
    (`{ step, steps, sheet, row }`), `pairsOf`, `newCursor`, `parseCursor`, `parseSinapiError`, `progressOf`.
  - `read.ts`: `validateWorkbook(bytes, ufs, regimes)` → `{ month: "AAAA-MM", recipe: { compositions, lines } }`;
    `readSlice({ bytes, cursor, known, sink, stop, batchRows? })` → `{ cursor, done }`; tipos `KnownCodes`,
    `SliceBatch`, `CatalogRow`, `PriceRow`, `RecipeLineRow`.
  - `scripts/lib/sinapi-fixture.ts`: `buildSinapiFixture(opts?)`, `FixtureOptions`, `inputPrice`, `compositionCost`.

- [ ] **Step 1: o check primeiro (vermelho)**

Criar `scripts/check-orcamentos.ts` com o conteúdo abaixo. Ele importa módulos que ainda não existem.

```ts
/**
 * Self-check of the SINAPI reading (Orçamentos 7b-2), with no database, network or `.env`: the cell parser
 * (src/lib/sinapi/layout.ts), the zip reordering (zip-order.ts), the steps and the cursor (cursor.ts), and the check
 * and the slices over a synthetic workbook in the Caixa's layout (read.ts, scripts/lib/sinapi-fixture.ts).
 *
 * THE TRAP: `tmp.file`, from the same `tmp` module exceljs loads, is swapped for one that throws, for the whole run.
 * exceljs 4.4.0 writes a worksheet to a temp file when the sheet comes before xl/sharedStrings.xml and
 * xl/_rels/workbook.xml.rels in the zip (the `this.sharedStrings && this.workbookRels` test in
 * lib/stream/xlsx/workbook-reader.js), and removes it only when the process exits. zip-order.ts exists to avoid
 * that; this check is what notices an exceljs upgrade that changes it. Only the case that reads WITHOUT the
 * reordering may reach the trap, and it must.
 *
 * THE GUARD: unzipper 0.10.14 (the zip parser exceljs 4.4.0 pulls in) ends the zip while entries still wait unread,
 * whenever the reader waits on someone else (the database) and the rest of the file fits in the stream buffers.
 * zip-order.ts puts a 1 MiB guard entry before the central directory; the case with a slow sink is what notices an
 * upgrade that changes this.
 *
 * Run: npm run check:orcamentos
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import {
  buildSteps,
  newCursor,
  pairsOf,
  parseCursor,
  parseSinapiError,
  progressOf,
  type SinapiCursor,
  type SinapiTablePair,
} from "../src/lib/sinapi/cursor";
import {
  SINAPI_UFS,
  SinapiError,
  codeOf,
  columnLetter,
  decimalOf,
  isBlankRow,
  monthDate,
  monthKey,
  normalized,
  parseMonth,
  textOf,
  type SinapiErrorInfo,
  type SinapiUf,
} from "../src/lib/sinapi/layout";
import {
  readSlice,
  validateWorkbook,
  type CatalogRow,
  type KnownCodes,
  type PriceRow,
  type RecipeLineRow,
  type SliceBatch,
} from "../src/lib/sinapi/read";
import {
  STREAM_FIRST,
  STREAM_GUARD_BYTES,
  STREAM_GUARD_NAME,
  localEntryName,
  looksLikeZip,
  streamOrderParts,
} from "../src/lib/sinapi/zip-order";
import {
  FIXTURE_COMPOSITIONS,
  FIXTURE_INPUTS,
  FIXTURE_RECIPES,
  RECIPE_ONLY_INPUT,
  buildSinapiFixture,
  compositionCost,
  inputPrice,
  type FixtureOptions,
} from "./lib/sinapi-fixture";

// ---- the trap ------------------------------------------------------------------------------------------------
const exceljsReader = path.join(
  path.dirname(createRequire(__filename).resolve("exceljs/package.json")),
  "lib/stream/xlsx/workbook-reader.js",
);
const tmpModule = createRequire(exceljsReader)("tmp") as { file: (...args: unknown[]) => unknown };
const trap = { calls: 0, expected: 0 };
tmpModule.file = () => {
  trap.calls++;
  throw new Error("TMP_FILE_TRAP: exceljs tried to write a worksheet to a temp file");
};

// ---- helpers ---------------------------------------------------------------------------------------------------
const PAIRS: SinapiTablePair[] = [
  { uf: "AC", regime: "ONERADO", tableId: "t-ac-o" },
  { uf: "SP", regime: "ONERADO", tableId: "t-sp-o" },
  { uf: "SP", regime: "DESONERADO", tableId: "t-sp-d" },
];

const fixtures = new Map<string, Promise<Buffer>>();
function fixture(opts: FixtureOptions = {}): Promise<Buffer> {
  const key = JSON.stringify(opts);
  let f = fixtures.get(key);
  if (!f) {
    f = buildSinapiFixture(opts);
    fixtures.set(key, f);
  }
  return f;
}

async function rejectsWith(p: Promise<unknown>, info: SinapiErrorInfo): Promise<void> {
  await assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof SinapiError, `expected a SinapiError, got ${String(e)}`);
    assert.deepEqual(e.info, info);
    return true;
  });
}

const sortRows = <T>(rows: readonly T[]) => [...rows].map((r) => JSON.stringify(r)).sort();

type Collected = { items: CatalogRow[]; prices: PriceRow[]; lines: RecipeLineRow[]; batches: SliceBatch[] };

/** Reads every slice to the end, as runSlice will: `known` comes from what was "written" before each slice. */
async function readAll(
  bytes: Buffer,
  start: SinapiCursor,
  opts: { stopAfter?: number; batchRows?: number; known?: KnownCodes; sinkDelayMs?: number } = {},
): Promise<Collected & { slices: number; cursors: SinapiCursor[] }> {
  const got: Collected = { items: [], prices: [], lines: [], batches: [] };
  const cursors: SinapiCursor[] = [];
  let cursor = start;
  for (let n = 1; n <= 500; n++) {
    const known: KnownCodes = {
      INPUT: new Set([...(opts.known?.INPUT ?? []), ...got.items.filter((i) => i.kind === "INPUT").map((i) => i.code)]),
      COMPOSITION: new Set([
        ...(opts.known?.COMPOSITION ?? []),
        ...got.items.filter((i) => i.kind === "COMPOSITION").map((i) => i.code),
      ]),
    };
    let rows = 0;
    const r = await readSlice({
      bytes,
      cursor,
      known,
      batchRows: opts.batchRows,
      sink: async (b) => {
        if (opts.sinkDelayMs) await new Promise((r) => setTimeout(r, opts.sinkDelayMs));
        got.batches.push(b);
        got.items.push(...b.items);
        got.prices.push(...b.prices);
        got.lines.push(...b.lines);
      },
      stop: () => opts.stopAfter !== undefined && ++rows >= opts.stopAfter,
    });
    cursors.push(r.cursor);
    cursor = r.cursor;
    if (r.done) return { ...got, slices: n, cursors };
  }
  throw new Error("readAll: more than 500 slices");
}

function expectedPrices(pairs: readonly SinapiTablePair[]): PriceRow[] {
  return pairs.flatMap((p) => [
    ...FIXTURE_INPUTS.map((it): PriceRow => ({
      uf: p.uf,
      regime: p.regime,
      kind: "INPUT",
      code: it.code,
      value: inputPrice(it.code, p.uf, p.regime)?.toFixed(2) ?? null,
    })),
    ...FIXTURE_COMPOSITIONS.map((c): PriceRow => ({
      uf: p.uf,
      regime: p.regime,
      kind: "COMPOSITION",
      code: c.code,
      value: compositionCost(c.code, p.uf, p.regime).toFixed(2),
    })),
  ]);
}

const EXPECTED_ITEMS: CatalogRow[] = [
  ...FIXTURE_INPUTS.map((i): CatalogRow => ({ kind: "INPUT", code: i.code, description: i.description, unit: i.unit, group: i.group })),
  { kind: "INPUT", code: RECIPE_ONLY_INPUT.code, description: RECIPE_ONLY_INPUT.description, unit: RECIPE_ONLY_INPUT.unit, group: null },
  ...FIXTURE_COMPOSITIONS.map((c): CatalogRow => ({ kind: "COMPOSITION", code: c.code, description: c.description, unit: c.unit, group: c.group })),
];

const EXPECTED_LINES: RecipeLineRow[] = FIXTURE_RECIPES.flatMap((r) =>
  r.lines.map((l, i): RecipeLineRow => ({
    compositionCode: r.comp,
    position: i + 1,
    kind: l.kind === "INSUMO" ? "INPUT" : "COMPOSITION",
    itemCode: l.code,
    coefficient: l.coefficient.toFixed(7),
  })),
);

const startCursor = (catalog = true, pairs = PAIRS) =>
  newCursor({ month: "2026-10", pairs, skipped: [], catalog });

/** ISD column of a state in the default fixture (row 10 starts the states at column 6). */
const inputCol = (uf: SinapiUf) => 6 + SINAPI_UFS.indexOf(uf);
/** CSD column of a state's cost in the default fixture (row 9 starts at column 5, every other column). */
const costCol = (uf: SinapiUf) => 5 + 2 * SINAPI_UFS.indexOf(uf);

/** Test-side walk of the central directory (independent of zip-order.ts), to break one thing at a time. */
function zipEntries(b: Buffer) {
  let eocd = -1;
  for (let i = b.length - 22; i >= 0; i--) {
    if (b.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd > 0, "test zip: no end record");
  const entries: { name: string; cd: number; local: number }[] = [];
  let p = b.readUInt32LE(eocd + 16);
  for (let n = b.readUInt16LE(eocd + 10); n > 0; n--) {
    const nameLen = b.readUInt16LE(p + 28);
    entries.push({ name: b.toString("utf8", p + 46, p + 46 + nameLen), cd: p, local: b.readUInt32LE(p + 42) });
    p += 46 + nameLen + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return { eocd, entries };
}

function patched(buf: Buffer, change: (b: Buffer, z: ReturnType<typeof zipEntries>) => void): Buffer {
  const b = Buffer.from(buf);
  change(b, zipEntries(b));
  return b;
}

function entry(z: ReturnType<typeof zipEntries>, name: string) {
  const e = z.entries.find((x) => x.name === name);
  assert.ok(e, `test zip: no ${name}`);
  return e;
}

/** Renames an entry in the directory AND in its local header (same length). */
function rename(b: Buffer, z: ReturnType<typeof zipEntries>, from: string, to: string) {
  assert.equal(Buffer.byteLength(from), Buffer.byteLength(to));
  const e = entry(z, from);
  b.write(to, e.cd + 46, "utf8");
  b.write(to, e.local + 30, "utf8");
}

// ---- cases -----------------------------------------------------------------------------------------------------
const cases: { name: string; fn: () => Promise<void> | void }[] = [
  {
    name: "cell parsers: month, code (number, text, the Caixa's link formula), decimals, texts, blank rows, columns",
    fn: () => {
      assert.equal(parseMonth("10/2026"), "2026-10");
      assert.equal(parseMonth(" 01/2027 "), "2027-01");
      for (const bad of ["13/2026", "00/2026", "1/2026", "10/26", "2026-10", "10/2026x", ""]) {
        assert.equal(parseMonth(bad), null, bad);
      }
      assert.equal(parseMonth(null), null);
      assert.equal(monthDate("2026-10").toISOString(), "2026-10-01T00:00:00.000Z");
      assert.equal(monthKey(monthDate("2026-10")), "2026-10");

      assert.equal(codeOf(45333), "45333");
      assert.equal(codeOf(" 0123 "), "123");
      for (const bad of [0, -5, 1.5, 1e10, "12a", "", null, undefined, { formula: "SUM(A1:A3)" }]) {
        assert.equal(codeOf(bad), null, JSON.stringify(bad));
      }
      const link = 'HYPERLINK("#"&CELL("address",OFFSET(Analítico!$B$1,MATCH(104658,Analítico!$B:$B,0)-1,3)),104658)';
      assert.equal(codeOf({ formula: link }), "104658");

      assert.equal(decimalOf(302.08, 2), "302.08");
      assert.equal(decimalOf(0, 2), "0.00");
      assert.equal(decimalOf(1.0912345, 7), "1.0912345");
      assert.equal(decimalOf(99999999999.99, 2), "99999999999.99");
      for (const blank of [null, undefined, "", "   ", { richText: [{ text: " " }] }]) {
        assert.equal(decimalOf(blank, 2), null, JSON.stringify(blank));
      }
      for (const bad of ["12", "abc", -0.01, Infinity, NaN, 1e11, { formula: "A1*2" }]) {
        assert.equal(decimalOf(bad, 2), undefined, String(bad));
      }

      assert.equal(normalized("Código do\nInsumo"), "Código do Insumo");
      assert.equal(textOf({ richText: [{ text: "AB" }, { text: " C " }] }, 10), "AB C");
      assert.equal(textOf("x".repeat(30), 20), "x".repeat(20));
      assert.equal(textOf("   ", 20), null);
      assert.equal(textOf(12, 20), "12");
      assert.equal(isBlankRow([undefined, null, "", "  "]), true);
      assert.equal(isBlankRow([undefined, 0]), false);
      assert.equal(columnLetter(1), "A");
      assert.equal(columnLetter(26), "Z");
      assert.equal(columnLetter(27), "AA");
      assert.equal(columnLetter(58), "BF");
    },
  },
  {
    name: "zip: workbook.xml, workbook.xml.rels and sharedStrings.xml first, the guard before the directory; no copy",
    fn: async () => {
      const buf = await fixture();
      assert.equal(looksLikeZip(buf), true);
      const parts = streamOrderParts(buf);
      assert.ok(parts);
      assert.deepEqual(parts.slice(0, 3).map(localEntryName), [...STREAM_FIRST]);
      const guard = parts[parts.length - 2];
      assert.equal(localEntryName(guard), STREAM_GUARD_NAME);
      assert.equal(guard.readUInt32LE(18), STREAM_GUARD_BYTES, "the guard is 1 MiB, stored");
      assert.equal(guard.readUInt16LE(8), 0, "stored: no inflating");
      assert.equal(parts[parts.length - 1].readUInt32LE(0), 0x02014b50, "the central directory comes last");
      const own = parts.filter((p) => p !== guard);
      assert.equal(own.reduce((n, p) => n + p.length, 0), buf.length);
      for (const p of own) assert.equal(p.buffer, buf.buffer, "a part is a view of the same memory, not a copy");
      // The fixture really has the bad order: sheets before sharedStrings.xml and workbook.xml.
      const order = zipEntries(buf).entries.sort((a, b) => a.local - b.local).map((e) => e.name);
      assert.ok(order.indexOf("xl/worksheets/sheet1.xml") < order.indexOf("xl/sharedStrings.xml"));
      assert.ok(order.indexOf("xl/worksheets/sheet1.xml") < order.indexOf("xl/workbook.xml"));
    },
  },
  {
    name: "zip: refused (null) when it is not a zip, cut, or breaks a rule of the central directory",
    fn: async () => {
      const buf = await fixture();
      const refused: [string, Buffer][] = [
        ["not a zip", Buffer.from("hello, this is not a spreadsheet")],
        ["cut at the end", buf.subarray(0, buf.length - 1)],
        ["no sharedStrings.xml", patched(buf, (b, z) => rename(b, z, "xl/sharedStrings.xml", "xl/sharedStrinGs.xml"))],
        ["no workbook.xml", patched(buf, (b, z) => rename(b, z, "xl/workbook.xml", "xl/workbooK.xml"))],
        [
          "no workbook.xml.rels",
          patched(buf, (b, z) => rename(b, z, "xl/_rels/workbook.xml.rels", "xl/_rels/workbooK.xml.rels")),
        ],
        ["repeated name", patched(buf, (b, z) => rename(b, z, "xl/theme/theme1.xml", "[Content_Types].xml"))],
        ["encrypted (bit 0)", patched(buf, (b, z) => b.writeUInt16LE(b.readUInt16LE(entry(z, "xl/styles.xml").cd + 8) | 1, entry(z, "xl/styles.xml").cd + 8))],
        ["data descriptor (bit 3)", patched(buf, (b, z) => b.writeUInt16LE(b.readUInt16LE(entry(z, "xl/styles.xml").cd + 8) | 8, entry(z, "xl/styles.xml").cd + 8))],
        ["zip64 marker", patched(buf, (b, z) => b.writeUInt16LE(0xffff, z.eocd + 10))],
        ["second disk", patched(buf, (b, z) => b.writeUInt16LE(1, z.eocd + 4))],
        ["directory not ending at the end record", patched(buf, (b, z) => b.writeUInt32LE(b.readUInt32LE(z.eocd + 12) + 1, z.eocd + 12))],
        [
          "local header not where the directory says (workbook.xml and sharedStrings.xml swapped)",
          patched(buf, (b, z) => {
            const w = entry(z, "xl/workbook.xml");
            const s = entry(z, "xl/sharedStrings.xml");
            b.writeUInt32LE(s.local, w.cd + 42);
            b.writeUInt32LE(w.local, s.cd + 42);
          }),
        ],
        [
          "local header named differently from the directory (styles.xml)",
          patched(buf, (b, z) => b.write("xl/stylez.xml", entry(z, "xl/styles.xml").local + 30, "utf8")),
        ],
        [
          "local header named differently from the directory (sharedStrings.xml, one of the three in front)",
          patched(buf, (b, z) => b.write("xl/sharedStrinGs.xml", entry(z, "xl/sharedStrings.xml").local + 30, "utf8")),
        ],
        ["wrong compressed size", patched(buf, (b, z) => b.writeUInt32LE(b.readUInt32LE(entry(z, "xl/styles.xml").cd + 20) + 1, entry(z, "xl/styles.xml").cd + 20))],
      ];
      for (const [label, b] of refused) assert.equal(streamOrderParts(b), null, label);
    },
  },
  {
    name: "the trap works: WITHOUT the reordering, exceljs reaches tmp.file and the read fails",
    fn: async () => {
      const buf = await fixture();
      const before = trap.calls;
      const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([buf]), {
        sharedStrings: "cache",
        hyperlinks: "ignore",
        styles: "ignore",
        worksheets: "emit",
      });
      await assert.rejects(
        (async () => {
          for await (const ws of reader) for await (const row of ws) void row;
        })(),
        /TMP_FILE_TRAP/,
      );
      assert.ok(trap.calls > before, "tmp.file was called");
      trap.expected += trap.calls - before;
    },
  },
  {
    name: "validate: the synthetic file passes, with its month and the Analítico's counts",
    fn: async () => {
      const buf = await fixture();
      const expected = { month: "2026-10", recipe: { compositions: 4, lines: 13 } };
      assert.deepEqual(await validateWorkbook(buf, [...SINAPI_UFS], ["ONERADO", "DESONERADO"]), expected);
      assert.deepEqual(await validateWorkbook(buf, ["SP"], ["ONERADO"]), expected);
      assert.deepEqual(await validateWorkbook(await fixture({ extraComposition: true }), ["SP"], ["ONERADO"]), {
        month: "2026-10",
        recipe: { compositions: 5, lines: 14 },
      });
    },
  },
  {
    name: "validate: each refusal names the sheet, the row and the column",
    fn: async () => {
      const both = ["ONERADO", "DESONERADO"] as const;
      const refusals: [string, FixtureOptions | Buffer, SinapiUf[], readonly ("ONERADO" | "DESONERADO")[], SinapiErrorInfo][] = [
        ["not an xlsx", Buffer.from("hello"), ["SP"], both, { code: "not_xlsx" }],
        ["no Analítico", { omit: ["Analítico"] }, ["SP"], both, { code: "missing_sheet", sheet: "Analítico" }],
        ["no ICD", { omit: ["ICD"] }, ["SP"], both, { code: "missing_sheet", sheet: "ICD" }],
        [
          "CSD before ICD",
          { order: ["Menu", "ISD", "CSD", "ICD", "CCD", "Analítico"] },
          ["SP"],
          both,
          { code: "sheet_order" },
        ],
        ["bad month", { cells: [{ sheet: "ISD", row: 3, column: 2, value: "2026-10" }] }, ["SP"], both, { code: "bad_month", sheet: "ISD", row: 3 }],
        [
          "another month in CCD",
          { cells: [{ sheet: "CCD", row: 3, column: 2, value: "09/2026" }] },
          ["SP"],
          both,
          { code: "month_mismatch", sheet: "CCD", row: 3 },
        ],
        [
          "ICD with the other regime's label",
          { cells: [{ sheet: "ICD", row: 4, column: 5, value: "(SEM DESONERAÇÃO)" }] },
          ["SP"],
          both,
          { code: "bad_label", sheet: "ICD", row: 4, column: 5 },
        ],
        [
          "CSD header changed",
          { cells: [{ sheet: "CSD", row: 10, column: 2, value: "Código" }] },
          ["SP"],
          both,
          { code: "bad_header", sheet: "CSD", row: 10, column: 2 },
        ],
        [
          "CSD cost column of SP not 'Custo (R$)'",
          { cells: [{ sheet: "CSD", row: 10, column: costCol("SP"), value: "%AS" }] },
          ["SP"],
          both,
          { code: "bad_header", sheet: "CSD", row: 10, column: costCol("SP") },
        ],
        [
          "no SP column",
          { ufs: SINAPI_UFS.filter((u) => u !== "SP") },
          ["SP"],
          both,
          { code: "missing_uf", sheet: "ISD", uf: "SP" },
        ],
        [
          "no SP column, payroll relief only: ISD is not asked",
          { ufs: SINAPI_UFS.filter((u) => u !== "SP") },
          ["SP"],
          ["DESONERADO"],
          { code: "missing_uf", sheet: "ICD", uf: "SP" },
        ],
        [
          "Analítico line before any head",
          { cells: [{ sheet: "Analítico", row: 11, column: 3, value: "INSUMO" }, { sheet: "Analítico", row: 11, column: 4, value: 1001 }, { sheet: "Analítico", row: 11, column: 7, value: 1 }] },
          ["SP"],
          both,
          { code: "item_before_head", sheet: "Analítico", row: 11 },
        ],
        [
          "Analítico line under another composition's head",
          { cells: [{ sheet: "Analítico", row: 13, column: 2, value: 2003 }] },
          ["SP"],
          both,
          { code: "item_before_head", sheet: "Analítico", row: 13 },
        ],
        [
          "Analítico coefficient as text",
          { cells: [{ sheet: "Analítico", row: 13, column: 7, value: "abc" }] },
          ["SP"],
          both,
          { code: "bad_cell", sheet: "Analítico", row: 13, column: 7 },
        ],
        [
          "Analítico unknown 'Tipo Item'",
          { cells: [{ sheet: "Analítico", row: 12, column: 3, value: "SERVICO" }] },
          ["SP"],
          both,
          { code: "bad_cell", sheet: "Analítico", row: 12, column: 3 },
        ],
        [
          "Analítico repeated head",
          { cells: [{ sheet: "Analítico", row: 16, column: 2, value: 2001 }] },
          ["SP"],
          both,
          { code: "duplicate_row", sheet: "Analítico", row: 16 },
        ],
      ];
      for (const [label, src, ufs, regimes, info] of refusals) {
        const buf = Buffer.isBuffer(src) ? src : await fixture(src);
        await rejectsWith(validateWorkbook(buf, ufs, regimes), info).catch((e: unknown) => {
          throw new Error(`${label}: ${String(e)}`);
        });
      }
    },
  },
  {
    name: "read: one slice reads every step, with the exact prices, the catalog once and the 13 recipe lines",
    fn: async () => {
      const r = await readAll(await fixture(), startCursor());
      assert.equal(r.slices, 1);
      assert.deepEqual(sortRows(r.prices), sortRows(expectedPrices(PAIRS)));
      assert.deepEqual(sortRows(r.items), sortRows(EXPECTED_ITEMS));
      assert.deepEqual(r.lines, EXPECTED_LINES);
      const price = (uf: string, regime: string, code: string) =>
        r.prices.find((p) => p.uf === uf && p.regime === regime && p.code === code)?.value;
      assert.equal(price("AC", "ONERADO", "1001"), "10.01");
      assert.equal(price("AC", "ONERADO", "1005"), null, "no price in AC: a line with no value");
      assert.equal(price("SP", "ONERADO", "1001"), "35.01");
      assert.equal(price("SP", "DESONERADO", "1001"), "34.76");
      assert.equal(price("SP", "ONERADO", "2001"), "250.10");
      assert.equal(price("SP", "DESONERADO", "2004"), "0.00");
      assert.equal(r.prices.some((p) => p.code === RECIPE_ONLY_INPUT.code), false, "the recipe-only input has no price");
      assert.equal(r.lines[4].coefficient, "1.0912345");
      assert.deepEqual(r.cursors[0].at, r.cursors[0].steps.length);
    },
  },
  {
    name: "read: a slow sink (the database) loses no sheet: the guard holds the zip parser back",
    fn: async () => {
      // Without the guard, unzipper ends the zip while the reader waits on the sink, and the slice fails with
      // missing_sheet on CSD (10 runs in 10 at 20 ms, 8 in 10 at 5 ms, before the fix).
      for (const [sinkDelayMs, batchRows] of [[50, 1000], [20, 2], [5, 1]] as const) {
        const r = await readAll(await fixture(), startCursor(), { sinkDelayMs, batchRows });
        assert.equal(r.slices, 1, `${sinkDelayMs} ms, ${batchRows} rows`);
        assert.deepEqual(sortRows(r.prices), sortRows(expectedPrices(PAIRS)));
        assert.deepEqual(sortRows(r.items), sortRows(EXPECTED_ITEMS));
        assert.deepEqual(r.lines, EXPECTED_LINES);
      }
    },
  },
  {
    name: "steps: catalog on the first sheet of each kind; without catalog, only prices and no Analítico",
    fn: async () => {
      assert.deepEqual(buildSteps(["DESONERADO", "ONERADO"], true), [
        { kind: "INPUT", sheet: "ISD", regime: "ONERADO", catalog: true },
        { kind: "INPUT", sheet: "ICD", regime: "DESONERADO", catalog: false },
        { kind: "COMPOSITION", sheet: "CSD", regime: "ONERADO", catalog: true },
        { kind: "COMPOSITION", sheet: "CCD", regime: "DESONERADO", catalog: false },
        { kind: "RECIPE", sheet: "Analítico" },
      ]);
      assert.deepEqual(buildSteps(["DESONERADO"], true), [
        { kind: "INPUT", sheet: "ICD", regime: "DESONERADO", catalog: true },
        { kind: "COMPOSITION", sheet: "CCD", regime: "DESONERADO", catalog: true },
        { kind: "RECIPE", sheet: "Analítico" },
      ]);
      assert.deepEqual(pairsOf(["SP", "AC"], ["DESONERADO", "ONERADO"]), [
        { uf: "AC", regime: "ONERADO" },
        { uf: "AC", regime: "DESONERADO" },
        { uf: "SP", regime: "ONERADO" },
        { uf: "SP", regime: "DESONERADO" },
      ]);
      const r = await readAll(await fixture(), startCursor(false));
      assert.deepEqual(r.items, []);
      assert.deepEqual(r.lines, []);
      assert.deepEqual(sortRows(r.prices), sortRows(expectedPrices(PAIRS)));
      const des: SinapiTablePair[] = [{ uf: "RJ", regime: "DESONERADO", tableId: "t-rj-d" }];
      const d = await readAll(await fixture(), startCursor(true, des));
      assert.deepEqual(sortRows(d.items), sortRows(EXPECTED_ITEMS));
      assert.equal(d.prices.find((p) => p.code === "1001")?.value, "27.76");
    },
  },
  {
    name: "read: stopping after 1, 2, 3, 5 and 8 rows and resuming from the cursor gives the same rows as one slice",
    fn: async () => {
      const whole = await readAll(await fixture(), startCursor());
      for (const stopAfter of [1, 2, 3, 5, 8]) {
        for (const batchRows of [1, 2, 1000]) {
          const r = await readAll(await fixture(), startCursor(), { stopAfter, batchRows });
          assert.ok(r.slices > 1, `stopAfter ${stopAfter}: more than one slice`);
          assert.deepEqual(sortRows(r.prices), sortRows(whole.prices), `prices, stopAfter ${stopAfter}`);
          assert.deepEqual(sortRows(r.items), sortRows(whole.items), `items, stopAfter ${stopAfter}`);
          assert.deepEqual(r.lines, whole.lines, `lines, stopAfter ${stopAfter}`);
          for (let i = 1; i < r.cursors.length; i++) {
            const [a, b] = [r.cursors[i - 1], r.cursors[i]];
            assert.ok(b.at > a.at || (b.at === a.at && b.row > a.row), "every slice moves");
          }
          for (const b of r.batches) assert.ok(b.toRow - b.fromRow + 1 <= batchRows, "a batch never passes batchRows");
        }
      }
    },
  },
  {
    name: "read: stopping in the middle with the trap armed never reaches tmp.file",
    fn: async () => {
      const before = trap.calls;
      const r = await readSlice({
        bytes: await fixture(),
        cursor: startCursor(),
        known: { INPUT: new Set(), COMPOSITION: new Set() },
        sink: async () => {},
        stop: () => true,
      });
      assert.equal(r.done, false);
      assert.deepEqual([r.cursor.at, r.cursor.row], [0, 11]);
      assert.equal(trap.calls, before);
    },
  },
  {
    name: "read: a bad cell is an error with the sheet, row and column; a state not chosen is never read",
    fn: async () => {
      const bad: [FixtureOptions, SinapiErrorInfo][] = [
        [{ cells: [{ sheet: "ISD", row: 13, column: inputCol("SP"), value: "abc" }] }, { code: "bad_cell", sheet: "ISD", row: 13, column: inputCol("SP") }],
        [{ cells: [{ sheet: "ICD", row: 12, column: inputCol("SP"), value: -1 }] }, { code: "bad_cell", sheet: "ICD", row: 12, column: inputCol("SP") }],
        [{ cells: [{ sheet: "CSD", row: 14, column: costCol("SP"), value: null }] }, { code: "bad_cell", sheet: "CSD", row: 14, column: costCol("SP") }],
        [{ cells: [{ sheet: "ISD", row: 15, column: 2, value: "x" }] }, { code: "bad_cell", sheet: "ISD", row: 15, column: 2 }],
        [{ cells: [{ sheet: "CSD", row: 12, column: 3, value: null }] }, { code: "bad_cell", sheet: "CSD", row: 12, column: 3 }],
      ];
      for (const [opts, info] of bad) await rejectsWith(readAll(await fixture(opts), startCursor()), info);
      const junk = await readAll(
        await fixture({ cells: [{ sheet: "ISD", row: 13, column: inputCol("RJ"), value: "abc" }] }),
        startCursor(),
      );
      assert.equal(junk.prices.length, expectedPrices(PAIRS).length);
    },
  },
  {
    name: "read: a repeated code is duplicate_row, inside the slice and against the catalog already written",
    fn: async () => {
      await rejectsWith(
        readAll(await fixture({ cells: [{ sheet: "ISD", row: 12, column: 2, value: 1001 }] }), startCursor()),
        { code: "duplicate_row", sheet: "ISD", row: 12 },
      );
      await rejectsWith(
        readAll(await fixture(), startCursor(), { known: { INPUT: new Set(["1003"]), COMPOSITION: new Set() } }),
        { code: "duplicate_row", sheet: "ISD", row: 13 },
      );
    },
  },
  {
    name: "read: the state columns come from the header (states in reverse order give the same prices)",
    fn: async () => {
      const reversed = await readAll(await fixture({ ufs: [...SINAPI_UFS].reverse() }), startCursor());
      assert.deepEqual(sortRows(reversed.prices), sortRows(expectedPrices(PAIRS)));
    },
  },
  {
    name: "read: a sheet of another month than the cursor's is month_mismatch",
    fn: async () => {
      await rejectsWith(readAll(await fixture(), { ...startCursor(), month: "2026-09" }), {
        code: "month_mismatch",
        sheet: "ISD",
        row: 3,
      });
    },
  },
  {
    name: "cursor and error: the round trip through JSON; anything else is refused; progress",
    fn: () => {
      const c = startCursor();
      assert.deepEqual(parseCursor(JSON.parse(JSON.stringify(c))), c);
      assert.equal(parseCursor({ ...c, v: 2 }), null);
      assert.equal(parseCursor({ ...c, at: c.steps.length + 1 }), null);
      assert.equal(parseCursor({ ...c, pairs: [{ uf: "XX", regime: "ONERADO", tableId: "t" }] }), null);
      assert.equal(parseCursor("garbage"), null);
      assert.deepEqual(parseSinapiError({ code: "bad_cell", sheet: "ISD", row: 13, column: 31 }), {
        code: "bad_cell",
        sheet: "ISD",
        row: 13,
        column: 31,
      });
      assert.equal(parseSinapiError({ code: "nope" }), null);
      assert.equal(progressOf(null), null);
      assert.deepEqual(progressOf({ ...c, at: 2, row: 120 }), { step: 3, steps: 5, sheet: "CSD", row: 120 });
      assert.deepEqual(progressOf({ ...c, at: 5, row: 0 }), { step: 5, steps: 5, sheet: null, row: 0 });
    },
  },
];

async function main() {
  for (const c of cases) {
    try {
      await c.fn();
    } catch (e) {
      console.error(`  ✗ ${c.name}`);
      const cause = e instanceof Error ? e.cause : undefined;
      if (cause) console.error("    cause:", cause);
      throw e;
    }
    console.log(`  ✓ ${c.name}`);
  }
  assert.equal(trap.calls, trap.expected, "tmp.file was reached outside the case that reads without the reordering");
  console.log(`\n✅ Orçamentos (leitura do SINAPI): ${cases.length} checks passed, tmp.file never reached by the reader.`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
```

- [ ] **Step 2: rodar e ver falhar**

Run: `npx --no-install tsx --tsconfig scripts/tsconfig.server.json scripts/check-orcamentos.ts </dev/null`
Esperado: FAIL, `Cannot find module '../src/lib/sinapi/cursor'` (ou outro dos quatro módulos novos).

- [ ] **Step 3: o layout do arquivo e o parser de célula (`src/lib/sinapi/layout.ts`, puro)**

Os textos de cabeçalho e os rótulos são os do arquivo da Caixa de 10/2026 (inspeção só dos cabeçalhos, sem dado).

```ts
/**
 * The layout of the Caixa's monthly SINAPI workbook and the parser of one cell. Pure: no exceljs, no database; the
 * screen imports the error codes and `columnLetter` from here.
 *
 * The texts below (sheet names, row labels, headers, the "Tipo Item" values) are the Caixa's. Every comparison is made
 * with the spaces collapsed: "Código do\nInsumo" in the file is "Código do Insumo" here.
 */

export const SINAPI_UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA",
  "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const;
export type SinapiUf = (typeof SINAPI_UFS)[number];

/** Same values as the Prisma enum `SinapiRegime`, kept here so the client never imports @prisma/client. */
export const SINAPI_REGIMES = ["ONERADO", "DESONERADO"] as const;
export type SinapiRegimeName = (typeof SINAPI_REGIMES)[number];

/** Same values as the Prisma enum `SinapiItemKind`. */
export type SinapiKind = "INPUT" | "COMPOSITION";

export function isSinapiUf(v: unknown): v is SinapiUf {
  return typeof v === "string" && (SINAPI_UFS as readonly string[]).includes(v);
}

export function isSinapiRegime(v: unknown): v is SinapiRegimeName {
  return typeof v === "string" && (SINAPI_REGIMES as readonly string[]).includes(v);
}

/** The upload's ceiling (spec 2026-12-08 §2). The file of 10/2026 has 13.8 MB. */
export const SINAPI_MAX_BYTES = 30 * 1024 * 1024;
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const INPUT_SHEET = { ONERADO: "ISD", DESONERADO: "ICD" } as const;
export const COMPOSITION_SHEET = { ONERADO: "CSD", DESONERADO: "CCD" } as const;
export const RECIPE_SHEET = "Analítico";

/** The five sheets read, in the order they come out of the Caixa's zip (plan D2). The others (Menu, Busca, ISE, CSE,
 *  "Analítico com Custo") are never read. */
export const REQUIRED_SHEETS = ["ISD", "ICD", "CSD", "CCD", "Analítico"] as const;
export type SinapiSheet = (typeof REQUIRED_SHEETS)[number];
export type PriceSheet = Exclude<SinapiSheet, typeof RECIPE_SHEET>;

export function isRequiredSheet(name: string): name is SinapiSheet {
  return (REQUIRED_SHEETS as readonly string[]).includes(name);
}

export const MONTH_ROW = 3;
export const LABEL_ROW = 4;
/** In CSD/CCD the state of each cost column is in row 9; row 10 says "Custo (R$)" over it. */
export const COMPOSITION_UF_ROW = 9;
export const HEADER_ROW = 10;
export const FIRST_DATA_ROW = 11;

export const MONTH_LABEL = "Mês de Referência:";
export const REGIME_OF_SHEET: Record<PriceSheet, SinapiRegimeName> = {
  ISD: "ONERADO",
  ICD: "DESONERADO",
  CSD: "ONERADO",
  CCD: "DESONERADO",
};
export const REGIME_LABEL: Record<SinapiRegimeName, string> = {
  ONERADO: "(SEM DESONERAÇÃO)",
  DESONERADO: "(COM DESONERAÇÃO)",
};
/** The column of row 4 that carries REGIME_LABEL. */
export const LABEL_COLUMN: Record<PriceSheet, number> = { ISD: 5, ICD: 5, CSD: 4, CCD: 4 };

export const INPUT_HEADER = [
  "Classificação",
  "Código do Insumo",
  "Descrição do Insumo",
  "Unidade",
  "Origem de Preço",
] as const;
export const COMPOSITION_HEADER = ["Grupo", "Código da Composição", "Descrição", "Unidade"] as const;
export const COST_HEADER = "Custo (R$)";
export const RECIPE_HEADER = [
  "Grupo",
  "Código da Composição",
  "Tipo Item",
  "Código do Item",
  "Descrição",
  "Unidade",
  "Coeficiente",
  "Situação",
] as const;
/** Where the state columns start: ISD/ICD by row 10, CSD/CCD by row 9. They are always found by their text. */
export const INPUT_FIRST_UF_COLUMN = 6;
export const COMPOSITION_FIRST_UF_COLUMN = 5;

/** The data columns of ISD/ICD and CSD/CCD. */
export const COL = { group: 1, code: 2, description: 3, unit: 4 } as const;
/** The data columns of the Analítico. */
export const RECIPE_COL = { group: 1, composition: 2, kind: 3, item: 4, description: 5, unit: 6, coefficient: 7 } as const;
/** "Tipo Item" of the Analítico. A row with it blank (and no item code or coefficient) is a composition's head. */
export const RECIPE_KIND: ReadonlyMap<string, SinapiKind> = new Map([
  ["INSUMO", "INPUT"],
  ["COMPOSICAO", "COMPOSITION"],
]);
/** Text cuts (plan D13). The file of 10/2026 reaches 425, 6 and 91. */
export const TEXT_MAX = { description: 1000, unit: 20, group: 200 } as const;

export const SINAPI_ERROR_CODES = [
  "not_xlsx",
  "sheet_order",
  "missing_sheet",
  "bad_month",
  "month_mismatch",
  "bad_label",
  "bad_header",
  "missing_uf",
  "bad_cell",
  "item_before_head",
  "duplicate_row",
  "duplicate_rows",
  "file_missing",
  "month_in_progress",
  "nothing_new",
  "republished",
  "abandoned",
] as const;
export type SinapiErrorCode = (typeof SINAPI_ERROR_CODES)[number];

/** Why an import failed, as stored in `SinapiImport.error` and shown translated (`sinapi.upload.fail.<code>`). */
export type SinapiErrorInfo = {
  code: SinapiErrorCode;
  sheet?: string;
  row?: number;
  /** Last row of a batch (`duplicate_rows`). */
  rowTo?: number;
  column?: number;
  uf?: string;
};

export class SinapiError extends Error {
  readonly info: SinapiErrorInfo;

  constructor(info: SinapiErrorInfo, options?: { cause?: unknown }) {
    super(`SINAPI import failed: ${info.code}`, options);
    this.name = "SinapiError";
    this.info = info;
  }
}

export function badCell(sheet: string, row: number, column: number): SinapiError {
  return new SinapiError({ code: "bad_cell", sheet, row, column });
}

/** "A", "Z", "AA", "BF"... of a column counted from 1. */
export function columnLetter(column: number): string {
  let n = column;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** The text of a cell: a string, a number, or exceljs's rich text. Anything else (formula, date, error) is null. */
export function cellText(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (v !== null && typeof v === "object" && "richText" in v) {
    const parts = (v as { richText: unknown }).richText;
    if (!Array.isArray(parts)) return null;
    return parts.map((p: { text?: unknown }) => (typeof p?.text === "string" ? p.text : "")).join("");
  }
  return null;
}

export function normalized(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

export function isBlankCell(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  const t = cellText(v);
  return t !== null && normalized(t) === "";
}

/** A row with every cell blank is ignored (plan D13). exceljs gives a sparse array; `every` skips the holes. */
export function isBlankRow(values: readonly unknown[]): boolean {
  return values.every(isBlankCell);
}

/** "10/2026" → "2026-10"; anything else is null. */
export function parseMonth(text: string | null): string | null {
  if (text === null) return null;
  const m = /^(\d{2})\/(\d{4})$/.exec(normalized(text));
  if (!m) return null;
  const month = Number(m[1]);
  const year = Number(m[2]);
  if (month < 1 || month > 12 || year < 2000 || year > 2100) return null;
  return `${m[2]}-${m[1]}`;
}

/** "2026-10" → 2026-10-01T00:00:00Z, the value of a `@db.Date` month column. */
export function monthDate(month: string): Date {
  return new Date(`${month}-01T00:00:00.000Z`);
}

/** The inverse of `monthDate`. */
export function monthKey(d: Date): string {
  return d.toISOString().slice(0, 7);
}

/** The code at the end of the Caixa's link formula: HYPERLINK("#"&CELL(...MATCH(104658,...)...),104658). */
const LINK_CODE = /,\s*(\d{1,10})\s*\)\s*$/;

/** A SINAPI code: a whole number, a string of digits, or the Caixa's link formula. Leading zeros are dropped, so the
 *  same code read as a number in one sheet and as text in another is the same string. */
export function codeOf(v: unknown): string | null {
  if (typeof v === "number") return Number.isInteger(v) && v > 0 && v < 1e10 ? String(v) : null;
  if (typeof v === "string") {
    const t = v.trim();
    return /^\d{1,10}$/.test(t) && Number(t) > 0 ? String(Number(t)) : null;
  }
  if (v !== null && typeof v === "object" && "formula" in v) {
    const f = (v as { formula: unknown }).formula;
    const m = typeof f === "string" ? LINK_CODE.exec(f) : null;
    return m && Number(m[1]) > 0 ? String(Number(m[1])) : null;
  }
  return null;
}

/**
 * A price, a cost or a coefficient (plan D12): null when the cell is blank; undefined when it is out of format (text,
 * negative, not finite, or 10^11 and up, which would not fit the columns); otherwise the number with the column's
 * places (2 for prices and costs, 7 for coefficients).
 */
export function decimalOf(v: unknown, places: 2 | 7): string | null | undefined {
  if (isBlankCell(v)) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v >= 1e11) return undefined;
  return v.toFixed(places);
}

/** A text cell with the spaces collapsed and cut at `max`; null when blank or not text. */
export function textOf(v: unknown, max: number): string | null {
  const t = cellText(v);
  if (t === null) return null;
  const n = normalized(t);
  return n === "" ? null : n.slice(0, max);
}
```

- [ ] **Step 4: a ordem do zip e a guarda (`src/lib/sinapi/zip-order.ts`, puro; D1 e D18)**

```ts
/**
 * Puts the entries of an .xlsx (a zip) in the order exceljs's streaming reader needs, without copying or inflating
 * anything: the parts returned are `subarray`s of the same Buffer.
 *
 * Why: exceljs 4.4.0 reads a worksheet straight from the zip only after it has read xl/sharedStrings.xml and
 * xl/_rels/workbook.xml.rels (the `this.sharedStrings && this.workbookRels` test near line 110 of
 * lib/stream/xlsx/workbook-reader.js). Otherwise it writes the sheet to a temp file (`tmp.file`) and reads it at the
 * end, and line 17 (`tmp.setGracefulCleanup()`) removes those files only when the process exits. The Caixa's file,
 * and every file exceljs itself writes, put the sheets before both. The sheet names come from xl/workbook.xml, which
 * the Caixa's file puts after the sheets too.
 *
 * THIS DEPENDS ON exceljs 4.4.0 INTERNALS. What notices an upgrade that changes them is the case of check:orcamentos
 * with `tmp.file` armed to throw.
 *
 * A second dependency, on unzipper 0.10.14 (the zip parser exceljs 4.4.0 pulls in): its Parse emits 'end' as soon
 * as it has read the end record (the 'finish' handler at the top of lib/parse.js), even with entries still waiting,
 * unread, in its buffer; exceljs's lib/utils/iterate-stream.js stops at that 'end', and those entries never arrive.
 * The parser runs ahead of the reader whenever the rest of the file fits in the stream buffers, which happens while
 * the reader waits on someone else (the database, between two batches) and the entries left are small: always in
 * the synthetic file, and in the Caixa's after its last large sheet. So one more entry goes after the last real one:
 * STREAM_GUARD_NAME, 1 MiB stored, far more than those buffers hold (2 x 16 KiB per stream on Node 20, 2 x 64 KiB
 * from Node 22). The parser cannot get past it before the reader has taken every entry ahead of it, and exceljs
 * drains it as an unknown name. What notices a change here is the case of check:orcamentos with a slow sink.
 *
 * The entries are found through the central directory, never by walking the local headers. Anything unexpected is
 * refused (null), and the caller reports "not the Caixa's .xlsx": no end record, zip64, more than one disk, an
 * encrypted entry (bit 0), an entry with a data descriptor (bit 3: neither the Caixa nor exceljs writes it, and the
 * streaming reader would have to find the entry's end by itself), a repeated name, a local header that is not where
 * the directory says or that does not end where the next entry starts, a directory that does not end at the end
 * record, and a missing workbook.xml, workbook.xml.rels or sharedStrings.xml.
 */

export const STREAM_FIRST = ["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml"] as const;

/** The guard entry's name: no path exceljs reads, so it only drains it. */
export const STREAM_GUARD_NAME = "metodoai-stream-guard";
export const STREAM_GUARD_BYTES = 1024 * 1024;

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const EOCD_SIZE = 22;
const CD_SIZE = 46;
const LOCAL_SIZE = 30;
const ENCRYPTED = 0x0001;
const DATA_DESCRIPTOR = 0x0008;
const ZIP64_16 = 0xffff;
const ZIP64_32 = 0xffffffff;

/** "PK\x03\x04": a zip that starts with an entry. */
export function looksLikeZip(buf: Uint8Array): boolean {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

/** The entry name in the local header at the start of `part`, or null if there is none. */
export function localEntryName(part: Buffer): string | null {
  if (part.length < LOCAL_SIZE || part.readUInt32LE(0) !== LOCAL_SIG) return null;
  const nameLen = part.readUInt16LE(26);
  if (LOCAL_SIZE + nameLen > part.length) return null;
  return part.toString("utf8", LOCAL_SIZE, LOCAL_SIZE + nameLen);
}

/** The end-of-central-directory record, which must end the file (with its comment). */
function findEocd(buf: Buffer): number {
  const last = buf.length - EOCD_SIZE;
  for (let i = last; i >= 0 && i >= last - 0xffff; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG && i + EOCD_SIZE + buf.readUInt16LE(i + 20) === buf.length) return i;
  }
  return -1;
}

type Entry = { name: string; offset: number; compressed: number };

let guard: Buffer | null = null;

/** A stored entry of STREAM_GUARD_BYTES zeros. Built once and only ever read; unzipper's Parse checks neither the CRC
 *  nor the date, and the central directory does not list it (the parser only skips the directory). */
function streamGuard(): Buffer {
  if (guard) return guard;
  const name = Buffer.from(STREAM_GUARD_NAME, "utf8");
  const part = Buffer.alloc(LOCAL_SIZE + name.length + STREAM_GUARD_BYTES);
  part.writeUInt32LE(LOCAL_SIG, 0);
  part.writeUInt16LE(20, 4); // version needed to extract: 2.0; flags, method (0 = stored), time, date and CRC stay 0
  part.writeUInt32LE(STREAM_GUARD_BYTES, 18);
  part.writeUInt32LE(STREAM_GUARD_BYTES, 22);
  part.writeUInt16LE(name.length, 26);
  name.copy(part, LOCAL_SIZE);
  guard = part;
  return part;
}

/** The zip's parts with STREAM_FIRST in front, then the other entries in their order, then the guard entry, then the
 *  central directory; null when the file breaks any rule above. Every part but the guard is a view of `buf`. */
export function streamOrderParts(buf: Buffer): Buffer[] | null {
  if (buf.length < EOCD_SIZE || !looksLikeZip(buf)) return null;
  const eocd = findEocd(buf);
  if (eocd < 0) return null;
  if (eocd >= 20 && buf.readUInt32LE(eocd - 20) === ZIP64_LOCATOR_SIG) return null;
  const disk = buf.readUInt16LE(eocd + 4);
  const cdDisk = buf.readUInt16LE(eocd + 6);
  const onDisk = buf.readUInt16LE(eocd + 8);
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (disk !== 0 || cdDisk !== 0 || onDisk !== total) return null;
  if (total === ZIP64_16 || cdSize === ZIP64_32 || cdOffset === ZIP64_32) return null;
  if (cdOffset + cdSize !== eocd) return null;

  const entries: Entry[] = [];
  const names = new Set<string>();
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (p + CD_SIZE > eocd || buf.readUInt32LE(p) !== CD_SIG) return null;
    const flags = buf.readUInt16LE(p + 8);
    const compressed = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const diskStart = buf.readUInt16LE(p + 34);
    const offset = buf.readUInt32LE(p + 42);
    if ((flags & (ENCRYPTED | DATA_DESCRIPTOR)) !== 0) return null;
    if (compressed === ZIP64_32 || size === ZIP64_32 || offset === ZIP64_32 || diskStart !== 0) return null;
    const end = p + CD_SIZE + nameLen + extraLen + commentLen;
    if (end > eocd) return null;
    const name = buf.toString("utf8", p + CD_SIZE, p + CD_SIZE + nameLen);
    if (names.has(name)) return null;
    names.add(name);
    entries.push({ name, offset, compressed });
    p = end;
  }
  if (p !== eocd) return null;

  entries.sort((a, b) => a.offset - b.offset);
  const spans: { name: string; part: Buffer }[] = [];
  let expected = 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const next = i + 1 < entries.length ? entries[i + 1].offset : cdOffset;
    if (e.offset !== expected || next <= e.offset) return null;
    const part = buf.subarray(e.offset, next);
    if (localEntryName(part) !== e.name) return null;
    if (LOCAL_SIZE + part.readUInt16LE(26) + part.readUInt16LE(28) + e.compressed !== part.length) return null;
    spans.push({ name: e.name, part });
    expected = next;
  }
  if (expected !== cdOffset) return null;

  const byName = new Map(spans.map((s) => [s.name, s.part]));
  const front: Buffer[] = [];
  for (const name of STREAM_FIRST) {
    const part = byName.get(name);
    if (!part) return null;
    front.push(part);
  }
  const first = new Set<string>(STREAM_FIRST);
  const rest = spans.filter((s) => !first.has(s.name)).map((s) => s.part);
  const parts = [...front, ...rest, streamGuard(), buf.subarray(cdOffset)];
  // The cheap assertion asked in review: after reordering, the first three parts are those entries, by their own
  // local headers, before anything reaches the WorkbookReader.
  for (let i = 0; i < STREAM_FIRST.length; i++) {
    if (localEntryName(parts[i]) !== STREAM_FIRST[i]) return null;
  }
  return parts;
}
```

- [ ] **Step 5: os passos e o cursor (`src/lib/sinapi/cursor.ts`, puro)**

```ts
/**
 * The steps of a SINAPI import and the cursor where the next slice resumes (`SinapiImport.cursor`), checked with zod
 * every time it is read back. Pure: the screen imports `progressOf` and `parseSinapiError` from here.
 */
import { z } from "zod";
import {
  COMPOSITION_SHEET,
  INPUT_SHEET,
  RECIPE_SHEET,
  SINAPI_ERROR_CODES,
  SINAPI_REGIMES,
  SINAPI_UFS,
  type SinapiErrorInfo,
  type SinapiRegimeName,
  type SinapiUf,
} from "@/lib/sinapi/layout";

const regimeSchema = z.enum(SINAPI_REGIMES);
const ufSchema = z.enum(SINAPI_UFS);

const stepSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("INPUT"), sheet: z.enum(["ISD", "ICD"]), regime: regimeSchema, catalog: z.boolean() }),
  z.object({
    kind: z.literal("COMPOSITION"),
    sheet: z.enum(["CSD", "CCD"]),
    regime: regimeSchema,
    catalog: z.boolean(),
  }),
  z.object({ kind: z.literal("RECIPE"), sheet: z.literal(RECIPE_SHEET) }),
]);
export type SinapiStep = z.infer<typeof stepSchema>;

const pairSchema = z.object({ uf: ufSchema, regime: regimeSchema });
export type SinapiPair = z.infer<typeof pairSchema>;

const tablePairSchema = pairSchema.extend({ tableId: z.string().min(1).max(64) });
export type SinapiTablePair = z.infer<typeof tablePairSchema>;

const cursorSchema = z.object({
  v: z.literal(1),
  /** "AAAA-MM", read from row 3 by the first slice. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  /** The tables this import fills. */
  pairs: z.array(tablePairSchema).min(1).max(SINAPI_UFS.length * SINAPI_REGIMES.length),
  /** Chosen pairs that already existed in the month and were kept (plan D4). */
  skipped: z.array(pairSchema).max(SINAPI_UFS.length * SINAPI_REGIMES.length),
  /** True when this import writes the month's catalog and recipe (the first import of the month). */
  catalog: z.boolean(),
  steps: z.array(stepSchema).min(1).max(5),
  /** Index of the current step; equal to steps.length when every step is done. */
  at: z.number().int().min(0),
  /** Last data row of the current step already written (0 = none). */
  row: z.number().int().min(0),
  /** In the recipe step: the composition being read and its last line position. */
  recipe: z.object({ comp: z.string().min(1).max(10), pos: z.number().int().min(0) }).nullable(),
  slices: z.number().int().min(0),
});
export type SinapiCursor = z.infer<typeof cursorSchema>;

/** The steps, in the order of the Caixa's zip (plan D2): the input sheets, the composition sheets, then the recipe.
 *  With `catalog`, the first input step, the first composition step and the recipe step also write the month's
 *  catalog; the other steps write only prices. */
export function buildSteps(regimes: readonly SinapiRegimeName[], catalog: boolean): SinapiStep[] {
  const chosen = SINAPI_REGIMES.filter((r) => regimes.includes(r));
  const steps: SinapiStep[] = [];
  chosen.forEach((regime, i) => {
    steps.push({ kind: "INPUT", sheet: INPUT_SHEET[regime], regime, catalog: catalog && i === 0 });
  });
  chosen.forEach((regime, i) => {
    steps.push({ kind: "COMPOSITION", sheet: COMPOSITION_SHEET[regime], regime, catalog: catalog && i === 0 });
  });
  if (catalog) steps.push({ kind: "RECIPE", sheet: RECIPE_SHEET });
  return steps;
}

/** Every chosen state × regime, by state (in SINAPI_UFS order) then regime. */
export function pairsOf(ufs: readonly SinapiUf[], regimes: readonly SinapiRegimeName[]): SinapiPair[] {
  const rs = SINAPI_REGIMES.filter((r) => regimes.includes(r));
  return SINAPI_UFS.filter((u) => ufs.includes(u)).flatMap((uf) => rs.map((regime) => ({ uf, regime })));
}

export function newCursor(input: {
  month: string;
  pairs: SinapiTablePair[];
  skipped: SinapiPair[];
  catalog: boolean;
}): SinapiCursor {
  const regimes = SINAPI_REGIMES.filter((r) => input.pairs.some((p) => p.regime === r));
  return {
    v: 1,
    month: input.month,
    pairs: input.pairs,
    skipped: input.skipped,
    catalog: input.catalog,
    steps: buildSteps(regimes, input.catalog),
    at: 0,
    row: 0,
    recipe: null,
    slices: 0,
  };
}

export function parseCursor(json: unknown): SinapiCursor | null {
  const r = cursorSchema.safeParse(json);
  return r.success && r.data.at <= r.data.steps.length ? r.data : null;
}

const errorSchema = z.object({
  code: z.enum(SINAPI_ERROR_CODES),
  sheet: z.string().max(40).optional(),
  row: z.number().int().optional(),
  rowTo: z.number().int().optional(),
  column: z.number().int().optional(),
  uf: z.string().max(2).optional(),
});

export function parseSinapiError(json: unknown): SinapiErrorInfo | null {
  const r = errorSchema.safeParse(json);
  return r.success ? r.data : null;
}

export type SinapiProgress = { step: number; steps: number; sheet: string | null; row: number };

/** What the screen shows of a running import; null before the first slice (the file is still being checked). */
export function progressOf(cursor: SinapiCursor | null): SinapiProgress | null {
  if (!cursor) return null;
  const steps = cursor.steps.length;
  return {
    step: Math.min(cursor.at + 1, steps),
    steps,
    sheet: cursor.steps[cursor.at]?.sheet ?? null,
    row: cursor.row,
  };
}
```

- [ ] **Step 6: a leitura (`src/lib/sinapi/read.ts`, server-only, sem banco)**

```ts
import "server-only";
import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import type { Row } from "exceljs";
import type { SinapiCursor, SinapiPair, SinapiStep } from "@/lib/sinapi/cursor";
import {
  COL,
  COMPOSITION_FIRST_UF_COLUMN,
  COMPOSITION_HEADER,
  COMPOSITION_UF_ROW,
  COST_HEADER,
  HEADER_ROW,
  INPUT_FIRST_UF_COLUMN,
  INPUT_HEADER,
  LABEL_COLUMN,
  LABEL_ROW,
  MONTH_LABEL,
  MONTH_ROW,
  RECIPE_COL,
  RECIPE_HEADER,
  RECIPE_KIND,
  RECIPE_SHEET,
  REGIME_LABEL,
  REGIME_OF_SHEET,
  REQUIRED_SHEETS,
  SinapiError,
  TEXT_MAX,
  badCell,
  cellText,
  codeOf,
  decimalOf,
  isBlankCell,
  isBlankRow,
  isRequiredSheet,
  isSinapiUf,
  normalized,
  parseMonth,
  textOf,
  type PriceSheet,
  type SinapiKind,
  type SinapiRegimeName,
  type SinapiSheet,
  type SinapiUf,
} from "@/lib/sinapi/layout";
import { streamOrderParts } from "@/lib/sinapi/zip-order";

/**
 * Reading the Caixa's workbook with exceljs's streaming reader, one pass from the top each time: `validateWorkbook`
 * (the first slice) and `readSlice` (the others). No database: the rows go to a `sink` given by the caller. The
 * reader never goes back, so the steps follow the order of the sheets in the zip (plan D2), and a slice that resumes
 * in the middle of a sheet goes through the rows before it without keeping them.
 */

const READER_OPTIONS = {
  sharedStrings: "cache",
  hyperlinks: "ignore",
  styles: "ignore",
  worksheets: "emit",
  entries: "ignore",
} as const;

/** Rows of the sheet per batch handed to the sink (the sink splits them further, plan D22). */
export const SINAPI_BATCH_ROWS = 1000;

export type CatalogRow = { kind: SinapiKind; code: string; description: string; unit: string; group: string | null };
/** A price goes to the table of its state and regime in this import (the write finds it; plan D22). */
export type PriceRow = { uf: SinapiUf; regime: SinapiRegimeName; kind: SinapiKind; code: string; value: string | null };
export type RecipeLineRow = {
  compositionCode: string;
  position: number;
  kind: SinapiKind;
  itemCode: string;
  coefficient: string;
};
export type SliceBatch = {
  sheet: SinapiSheet;
  fromRow: number;
  toRow: number;
  items: CatalogRow[];
  prices: PriceRow[];
  lines: RecipeLineRow[];
};
/** The month's catalog codes already in the database, by kind (loaded before a catalog or recipe step). */
export type KnownCodes = Record<SinapiKind, ReadonlySet<string>>;

type SheetHead = { month: string; columns: Map<SinapiUf, number> };
type RecipeState = { comp: string; pos: number } | null;

function openWorkbook(bytes: Buffer): AsyncIterable<unknown> {
  const parts = streamOrderParts(bytes);
  if (!parts) throw new SinapiError({ code: "not_xlsx" });
  return new ExcelJS.stream.xlsx.WorkbookReader(Readable.from(parts, { objectMode: false }), READER_OPTIONS);
}

/** Errors from inside exceljs (a broken zip or XML) become "not the Caixa's .xlsx"; errors thrown by the loop body
 *  pass as they are. Leaving the loop early closes the source. */
async function* guarded<T>(source: AsyncIterable<T>): AsyncGenerator<T> {
  const it = source[Symbol.asyncIterator]();
  let finished = false;
  try {
    for (;;) {
      let step: IteratorResult<T>;
      try {
        step = await it.next();
      } catch (cause) {
        finished = true;
        throw cause instanceof SinapiError ? cause : new SinapiError({ code: "not_xlsx" }, { cause });
      }
      if (step.done) {
        finished = true;
        return;
      }
      yield step.value;
    }
  } finally {
    if (!finished) await it.return?.();
  }
}

/** exceljs sets the sheet's name on the reader object (its typings leave it out). */
function sheetName(ws: unknown): string {
  const name = (ws as { name?: unknown }).name;
  return typeof name === "string" ? name : "";
}

function rowsOf(ws: unknown): AsyncIterable<Row> {
  return ws as AsyncIterable<Row>;
}

function valuesOf(row: Row): readonly unknown[] {
  const v: unknown = row.values;
  return Array.isArray(v) ? v : [];
}

function textAt(values: readonly unknown[], column: number): string {
  const t = cellText(values[column]);
  return t === null ? "" : normalized(t);
}

function isPriceSheet(sheet: SinapiSheet): sheet is PriceSheet {
  return sheet !== RECIPE_SHEET;
}

function isInputSheet(sheet: PriceSheet): boolean {
  return sheet === "ISD" || sheet === "ICD";
}

/** ISD/ICD: each state is a column of row 10. */
function inputColumns(sheet: PriceSheet, header: readonly unknown[]): Map<SinapiUf, number> {
  const found = new Map<SinapiUf, number>();
  for (let c = INPUT_FIRST_UF_COLUMN; c < header.length; c++) {
    const uf = textAt(header, c);
    if (!isSinapiUf(uf)) continue;
    if (found.has(uf)) throw new SinapiError({ code: "bad_header", sheet, row: HEADER_ROW, column: c });
    found.set(uf, c);
  }
  return found;
}

/** CSD/CCD: each state is a column of row 9, with "Custo (R$)" under it in row 10 (the "%AS" columns are skipped). */
function compositionColumns(sheet: PriceSheet, ufRow: readonly unknown[], header: readonly unknown[]): Map<SinapiUf, number> {
  const found = new Map<SinapiUf, number>();
  for (let c = COMPOSITION_FIRST_UF_COLUMN; c < ufRow.length; c++) {
    const uf = textAt(ufRow, c);
    if (!isSinapiUf(uf)) continue;
    if (found.has(uf)) throw new SinapiError({ code: "bad_header", sheet, row: COMPOSITION_UF_ROW, column: c });
    if (textAt(header, c) !== COST_HEADER) throw new SinapiError({ code: "bad_header", sheet, row: HEADER_ROW, column: c });
    found.set(uf, c);
  }
  return found;
}

/** Rows 3, 4, 9 and 10 of a sheet: its month and, for the states asked, the column of each. */
function checkHead(
  sheet: SinapiSheet,
  kept: ReadonlyMap<number, readonly unknown[]>,
  header: readonly unknown[] | undefined,
  ufs: readonly SinapiUf[],
): SheetHead {
  const monthRow = kept.get(MONTH_ROW) ?? [];
  const month = textAt(monthRow, 1) === MONTH_LABEL ? parseMonth(cellText(monthRow[2])) : null;
  if (!month) throw new SinapiError({ code: "bad_month", sheet, row: MONTH_ROW });
  if (!header) throw new SinapiError({ code: "bad_header", sheet, row: HEADER_ROW, column: 1 });
  const labels: readonly string[] = !isPriceSheet(sheet)
    ? RECIPE_HEADER
    : isInputSheet(sheet)
      ? INPUT_HEADER
      : COMPOSITION_HEADER;
  labels.forEach((label, i) => {
    if (textAt(header, i + 1) !== label) throw new SinapiError({ code: "bad_header", sheet, row: HEADER_ROW, column: i + 1 });
  });
  const columns = new Map<SinapiUf, number>();
  if (!isPriceSheet(sheet)) return { month, columns };
  const labelColumn = LABEL_COLUMN[sheet];
  if (textAt(kept.get(LABEL_ROW) ?? [], labelColumn) !== REGIME_LABEL[REGIME_OF_SHEET[sheet]]) {
    throw new SinapiError({ code: "bad_label", sheet, row: LABEL_ROW, column: labelColumn });
  }
  const found = isInputSheet(sheet)
    ? inputColumns(sheet, header)
    : compositionColumns(sheet, kept.get(COMPOSITION_UF_ROW) ?? [], header);
  for (const uf of ufs) {
    const c = found.get(uf);
    if (c === undefined) throw new SinapiError({ code: "missing_uf", sheet, uf });
    columns.set(uf, c);
  }
  return { month, columns };
}

const KEPT_ROWS = new Set([MONTH_ROW, LABEL_ROW, COMPOSITION_UF_ROW]);

/**
 * Goes through one sheet. Rows 3, 4 and 9 are kept; the head is checked at row 10, or at the first row after it when
 * row 10 is missing (empty rows never come out of the reader). Then each data row after `after` that is not entirely
 * blank goes to `onRow`, until it returns false. Without `onRow`, the sheet is left right after row 10.
 */
async function scanSheet(
  sheet: SinapiSheet,
  ws: unknown,
  opts: {
    ufs: readonly SinapiUf[];
    month?: string;
    after?: number;
    onRow?: (head: SheetHead, row: number, values: readonly unknown[]) => Promise<boolean> | boolean;
  },
): Promise<SheetHead> {
  const kept = new Map<number, readonly unknown[]>();
  let head: SheetHead | null = null;
  const after = opts.after ?? 0;
  for await (const row of guarded(rowsOf(ws))) {
    const r = row.number;
    const values = valuesOf(row);
    if (r < HEADER_ROW) {
      if (KEPT_ROWS.has(r)) kept.set(r, values);
      continue;
    }
    if (!head) {
      head = checkHead(sheet, kept, r === HEADER_ROW ? values : undefined, opts.ufs);
      if (opts.month !== undefined && head.month !== opts.month) {
        throw new SinapiError({ code: "month_mismatch", sheet, row: MONTH_ROW });
      }
    }
    if (r === HEADER_ROW) {
      if (!opts.onRow) break;
      continue;
    }
    if (r <= after || isBlankRow(values)) continue;
    if (!opts.onRow || !(await opts.onRow(head, r, values))) break;
  }
  return head ?? checkHead(sheet, kept, undefined, opts.ufs);
}

type RecipeRow =
  | { head: true; comp: string }
  | {
      head: false;
      comp: string;
      kind: SinapiKind;
      item: string;
      description: string | null;
      unit: string | null;
      coefficient: string;
    };

/** One data row of the Analítico: a composition's head (no "Tipo Item", item code or coefficient) or one of its lines. */
function recipeRow(row: number, values: readonly unknown[]): RecipeRow {
  const comp = codeOf(values[RECIPE_COL.composition]);
  if (!comp) throw badCell(RECIPE_SHEET, row, RECIPE_COL.composition);
  const kindText = textAt(values, RECIPE_COL.kind);
  if (kindText === "" && isBlankCell(values[RECIPE_COL.item]) && isBlankCell(values[RECIPE_COL.coefficient])) {
    return { head: true, comp };
  }
  const kind = RECIPE_KIND.get(kindText);
  if (!kind) throw badCell(RECIPE_SHEET, row, RECIPE_COL.kind);
  const item = codeOf(values[RECIPE_COL.item]);
  if (!item) throw badCell(RECIPE_SHEET, row, RECIPE_COL.item);
  const coefficient = decimalOf(values[RECIPE_COL.coefficient], 7);
  if (coefficient === null || coefficient === undefined) throw badCell(RECIPE_SHEET, row, RECIPE_COL.coefficient);
  return {
    head: false,
    comp,
    kind,
    item,
    description: textOf(values[RECIPE_COL.description], TEXT_MAX.description),
    unit: textOf(values[RECIPE_COL.unit], TEXT_MAX.unit),
    coefficient,
  };
}

type RecipeWalk = { current: RecipeState; heads: Set<string> };

/** Follows the Analítico: a head opens a composition (a repeated head is `duplicate_row`); a line must belong to the
 *  open composition (`item_before_head` otherwise) and takes the next position. */
function walkRecipe(walk: RecipeWalk, row: number, values: readonly unknown[]) {
  const r = recipeRow(row, values);
  if (r.head) {
    if (walk.heads.has(r.comp)) throw new SinapiError({ code: "duplicate_row", sheet: RECIPE_SHEET, row });
    walk.heads.add(r.comp);
    walk.current = { comp: r.comp, pos: 0 };
    return null;
  }
  if (!walk.current || walk.current.comp !== r.comp) {
    throw new SinapiError({ code: "item_before_head", sheet: RECIPE_SHEET, row });
  }
  walk.current = { comp: r.comp, pos: walk.current.pos + 1 };
  return { line: r, position: walk.current.pos };
}

export type SinapiValidation = { month: string; recipe: { compositions: number; lines: number } };

/**
 * The first slice's check (plan D6): the five sheets, in the Caixa's order; the month of each (row 3) and the same in
 * all; the regime label (row 4) and the header (row 10); the columns of the chosen states, only in the sheets of the
 * chosen regimes; and every cell of the Analítico, with its counts (for the "republished" check). Stops after the
 * Analítico.
 */
export async function validateWorkbook(
  bytes: Buffer,
  ufs: readonly SinapiUf[],
  regimes: readonly SinapiRegimeName[],
): Promise<SinapiValidation> {
  const order: SinapiSheet[] = [];
  let month: string | null = null;
  let recipe: SinapiValidation["recipe"] | null = null;
  for await (const ws of guarded(openWorkbook(bytes))) {
    const name = sheetName(ws);
    if (!isRequiredSheet(name)) continue;
    if (order.includes(name)) throw new SinapiError({ code: "sheet_order", sheet: name });
    order.push(name);
    const wanted = isPriceSheet(name) && regimes.includes(REGIME_OF_SHEET[name]) ? ufs : [];
    if (isPriceSheet(name)) {
      const head = await scanSheet(name, ws, { ufs: wanted });
      month ??= head.month;
      if (head.month !== month) throw new SinapiError({ code: "month_mismatch", sheet: name, row: MONTH_ROW });
      continue;
    }
    const walk: RecipeWalk = { current: null, heads: new Set() };
    let lines = 0;
    const head = await scanSheet(name, ws, {
      ufs: [],
      onRow: (_head, r, values) => {
        if (walkRecipe(walk, r, values)) lines++;
        return true;
      },
    });
    month ??= head.month;
    if (head.month !== month) throw new SinapiError({ code: "month_mismatch", sheet: name, row: MONTH_ROW });
    recipe = { compositions: walk.heads.size, lines };
    if (order.length === REQUIRED_SHEETS.length) break;
  }
  const missing = REQUIRED_SHEETS.find((s) => !order.includes(s));
  if (missing) throw new SinapiError({ code: "missing_sheet", sheet: missing });
  if (order.some((s, i) => s !== REQUIRED_SHEETS[i]) || !month || !recipe) {
    throw new SinapiError({ code: "sheet_order" });
  }
  return { month, recipe };
}

export type SliceInput = {
  bytes: Buffer;
  cursor: SinapiCursor;
  known: KnownCodes;
  /** Writes one batch; awaited before the next row is read. */
  sink: (batch: SliceBatch) => Promise<void>;
  /** Asked after each data row: true ends the slice there. So a slice always moves at least one row. */
  stop: () => boolean;
  batchRows?: number;
};

function emptyBatch(sheet: SinapiSheet): SliceBatch {
  return { sheet, fromRow: 0, toRow: 0, items: [], prices: [], lines: [] };
}

/** One row of ISD/ICD or CSD/CCD into the batch. Only what is written is checked: the catalog's texts only in a
 *  catalog step, and only the chosen states' columns. */
function priceRow(
  step: Extract<SinapiStep, { kind: "INPUT" | "COMPOSITION" }>,
  head: SheetHead,
  tables: readonly SinapiPair[],
  known: KnownCodes,
  fresh: Record<SinapiKind, Set<string>>,
  seen: Set<string>,
  batch: SliceBatch,
  r: number,
  values: readonly unknown[],
): void {
  const sheet = step.sheet;
  const code = codeOf(values[COL.code]);
  if (!code) throw badCell(sheet, r, COL.code);
  if (seen.has(code) || (step.catalog && known[step.kind].has(code))) {
    throw new SinapiError({ code: "duplicate_row", sheet, row: r });
  }
  seen.add(code);
  if (step.catalog) {
    const description = textOf(values[COL.description], TEXT_MAX.description);
    if (!description) throw badCell(sheet, r, COL.description);
    const unit = textOf(values[COL.unit], TEXT_MAX.unit);
    if (!unit) throw badCell(sheet, r, COL.unit);
    batch.items.push({ kind: step.kind, code, description, unit, group: textOf(values[COL.group], TEXT_MAX.group) });
    fresh[step.kind].add(code);
  }
  for (const t of tables) {
    const column = head.columns.get(t.uf);
    if (column === undefined) throw new SinapiError({ code: "missing_uf", sheet, uf: t.uf });
    const value = decimalOf(values[column], 2);
    // An input with no price in a state is a line with no value (plan D11); a composition always has a cost.
    if (value === undefined || (value === null && step.kind === "COMPOSITION")) throw badCell(sheet, r, column);
    batch.prices.push({ uf: t.uf, regime: t.regime, kind: step.kind, code, value });
  }
}

/**
 * One slice: from the cursor, reads and hands batches to the sink until `stop()` says so or the steps end, and
 * returns the new cursor. The caller writes the batches and the cursor in the same transaction (plan D10), so a slice
 * that fails leaves nothing and the next one starts again from the saved cursor.
 */
export async function readSlice(input: SliceInput): Promise<{ cursor: SinapiCursor; done: boolean }> {
  const { bytes, cursor, known, sink, stop } = input;
  const batchRows = input.batchRows ?? SINAPI_BATCH_ROWS;
  const steps = cursor.steps;
  let at = cursor.at;
  let after = cursor.row;
  let recipe: RecipeState = cursor.recipe;
  let stopped = false;
  /** Catalog codes this slice added (not yet in `known`): the catalog steps' and the recipe-only inputs (plan D11). */
  const fresh: Record<SinapiKind, Set<string>> = { INPUT: new Set(), COMPOSITION: new Set() };

  for await (const ws of guarded(openWorkbook(bytes))) {
    if (stopped || at >= steps.length) break;
    const step = steps[at];
    if (sheetName(ws) !== step.sheet) continue;

    const tables = step.kind === "RECIPE" ? [] : cursor.pairs.filter((p) => p.regime === step.regime);
    const seen = new Set<string>();
    const walk: RecipeWalk = { current: recipe, heads: new Set(recipe ? [recipe.comp] : []) };
    let batch = emptyBatch(step.sheet);
    const flush = async () => {
      if (batch.fromRow > 0) await sink(batch);
      batch = emptyBatch(step.sheet);
    };

    await scanSheet(step.sheet, ws, {
      ufs: tables.map((t) => t.uf),
      month: cursor.month,
      after,
      onRow: async (head, r, values) => {
        if (step.kind === "RECIPE") {
          const w = walkRecipe(walk, r, values);
          if (w) {
            const { line, position } = w;
            batch.lines.push({
              compositionCode: line.comp,
              position,
              kind: line.kind,
              itemCode: line.item,
              coefficient: line.coefficient,
            });
            if (line.kind === "INPUT" && !known.INPUT.has(line.item) && !fresh.INPUT.has(line.item)) {
              if (!line.description) throw badCell(RECIPE_SHEET, r, RECIPE_COL.description);
              if (!line.unit) throw badCell(RECIPE_SHEET, r, RECIPE_COL.unit);
              fresh.INPUT.add(line.item);
              batch.items.push({ kind: "INPUT", code: line.item, description: line.description, unit: line.unit, group: null });
            }
          }
        } else {
          priceRow(step, head, tables, known, fresh, seen, batch, r, values);
        }
        if (batch.fromRow === 0) batch.fromRow = r;
        batch.toRow = r;
        after = r;
        recipe = walk.current;
        if (batch.toRow - batch.fromRow + 1 >= batchRows) await flush();
        if (stop()) {
          stopped = true;
          return false;
        }
        return true;
      },
    });
    await flush();
    if (!stopped) {
      at++;
      after = 0;
      recipe = null;
    }
  }
  if (!stopped && at < steps.length) throw new SinapiError({ code: "missing_sheet", sheet: steps[at].sheet });
  return {
    cursor: { ...cursor, at, row: after, recipe, slices: cursor.slices + 1 },
    done: at >= steps.length,
  };
}
```

- [ ] **Step 7: o xlsx sintético (`scripts/lib/sinapi-fixture.ts`) e o gravador para a tela (`scripts/sinapi-fixture.ts`)**

Todo número e texto do sintético é inventado. As abas "ISE", "CSE" e "Analítico com Custo" vêm com "LIXO", para provar
que a leitura nunca as lê.

```ts
/**
 * A synthetic SINAPI workbook in the Caixa's layout, for check:orcamentos, check:orcamentos:db, the measurement's
 * self-test and the screen test. Every code, text and number is invented. exceljs writes the same entry order as the
 * Caixa's file (the sheets before xl/sharedStrings.xml and xl/workbook.xml), so reading it goes down the same path.
 *
 * Sheets, in this order: Menu, Busca, ISD, ICD, ISE, CSD, CCD, CSE, Analítico, "Analítico com Custo". ISE, CSE and
 * "Analítico com Custo" carry text where the numbers would be: reading one of them by mistake fails a check.
 */
import ExcelJS from "exceljs";
import {
  REGIME_LABEL,
  SINAPI_UFS,
  type SinapiRegimeName,
  type SinapiUf,
} from "../../src/lib/sinapi/layout";

export const FIXTURE_SHEETS = [
  "Menu",
  "Busca",
  "ISD",
  "ICD",
  "ISE",
  "CSD",
  "CCD",
  "CSE",
  "Analítico",
  "Analítico com Custo",
] as const;

export const FIXTURE_MONTH = "10/2026";

type CatalogEntry = { code: string; group: string; description: string; unit: string };

export const FIXTURE_INPUTS: readonly CatalogEntry[] = [
  { code: "1001", group: "MATERIAL", description: "INSUMO SINTETICO 1001", unit: "KG" },
  { code: "1002", group: "MATERIAL", description: "INSUMO SINTETICO 1002", unit: "M3" },
  { code: "1003", group: "MAO DE OBRA", description: "INSUMO SINTETICO 1003", unit: "H" },
  { code: "1004", group: "MAO DE OBRA", description: "INSUMO SINTETICO 1004", unit: "H" },
  { code: "1005", group: "EQUIPAMENTO", description: "INSUMO SINTETICO 1005", unit: "CHP" },
  { code: "1006", group: "SERVIÇOS", description: "INSUMO SINTETICO 1006", unit: "UN" },
];

export const FIXTURE_COMPOSITIONS: readonly CatalogEntry[] = [
  { code: "2001", group: "Grupo sintético A", description: "COMPOSICAO SINTETICA 2001", unit: "M2" },
  { code: "2002", group: "Grupo sintético A", description: "COMPOSICAO SINTETICA 2002", unit: "M3" },
  { code: "2003", group: "Grupo sintético B", description: "COMPOSICAO SINTETICA 2003", unit: "M2" },
  { code: "2004", group: "Grupo sintético B", description: "COMPOSICAO SINTETICA 2004 SEM CUSTO", unit: "UN" },
];

/** The composition added by `extraComposition` (the "republished" case). */
export const EXTRA_COMPOSITION: CatalogEntry = {
  code: "2005",
  group: "Grupo sintético B",
  description: "COMPOSICAO SINTETICA 2005",
  unit: "UN",
};

/** An input that is only in the Analítico (in the real file, the "SEM PREÇO" ones). */
export const RECIPE_ONLY_INPUT = { code: "1999", description: "INSUMO SO DA RECEITA 1999", unit: "M" };

type RecipeLine = { kind: "INSUMO" | "COMPOSICAO"; code: string; coefficient: number };

export const FIXTURE_RECIPES: readonly { comp: string; lines: readonly RecipeLine[] }[] = [
  {
    comp: "2001",
    lines: [
      { kind: "COMPOSICAO", code: "2002", coefficient: 0.0125 },
      { kind: "INSUMO", code: "1006", coefficient: 25.5 },
      { kind: "INSUMO", code: "1003", coefficient: 0.8 },
      { kind: "INSUMO", code: "1004", coefficient: 0.4 },
    ],
  },
  {
    comp: "2002",
    lines: [
      { kind: "INSUMO", code: "1001", coefficient: 1.0912345 },
      { kind: "INSUMO", code: "1002", coefficient: 350.5 },
      { kind: "INSUMO", code: "1004", coefficient: 10 },
    ],
  },
  {
    comp: "2003",
    lines: [
      { kind: "COMPOSICAO", code: "2002", coefficient: 0.05 },
      { kind: "INSUMO", code: "1002", coefficient: 380 },
      { kind: "INSUMO", code: "1005", coefficient: 0.6 },
      { kind: "INSUMO", code: "1004", coefficient: 6 },
    ],
  },
  {
    comp: "2004",
    lines: [
      { kind: "INSUMO", code: RECIPE_ONLY_INPUT.code, coefficient: 2 },
      { kind: "INSUMO", code: "1004", coefficient: 1 },
    ],
  },
];

const EXTRA_RECIPE = { comp: EXTRA_COMPOSITION.code, lines: [{ kind: "INSUMO", code: "1001", coefficient: 1 }] } as const;

const round2 = (n: number) => Math.round(n * 100) / 100;
const ufIndex = (uf: SinapiUf) => SINAPI_UFS.indexOf(uf);

/** Input price: code/100 + the state's index; 0.25 less with payroll relief; none for 1005 in AC. */
export function inputPrice(code: string, uf: SinapiUf, regime: SinapiRegimeName): number | null {
  if (code === "1005" && uf === "AC") return null;
  return round2(Number(code) / 100 + ufIndex(uf) - (regime === "DESONERADO" ? 0.25 : 0));
}

/** Composition cost: code/10 + 2 × the state's index; 1.50 less with payroll relief; 2004 is 0 ("sem custo"). */
export function compositionCost(code: string, uf: SinapiUf, regime: SinapiRegimeName): number {
  if (code === "2004") return 0;
  return round2(Number(code) / 10 + 2 * ufIndex(uf) - (regime === "DESONERADO" ? 1.5 : 0));
}

export type FixtureOptions = {
  /** Row 3 of every sheet ("10/2026" by default). */
  month?: string;
  /** The state columns, in this order (all 27 in the Caixa's order by default). */
  ufs?: readonly SinapiUf[];
  /** The sheets, in this order (FIXTURE_SHEETS by default). */
  order?: readonly string[];
  /** Sheets left out. */
  omit?: readonly string[];
  /** Adds composition 2005 to CSD, CCD and the Analítico. */
  extraComposition?: boolean;
  /** Cells written last, over the rest. */
  cells?: readonly { sheet: string; row: number; column: number; value: ExcelJS.CellValue }[];
};

function linkFormula(code: string) {
  return { formula: `HYPERLINK("#"&CELL("address",OFFSET(Analítico!$B$1,MATCH(${code},Analítico!$B:$B,0)-1,3)),${code})` };
}

/** Writes `values` from column 1; null leaves the cell empty. */
function put(ws: ExcelJS.Worksheet, row: number, values: readonly ExcelJS.CellValue[]) {
  values.forEach((v, i) => {
    if (v !== null && v !== undefined) ws.getCell(row, 1 + i).value = v;
  });
}

function title(ws: ExcelJS.Worksheet, subtitle: string) {
  ws.getCell(1, 1).value = "SINAPI - Sistema Nacional de Pesquisa de Custos e Índices da Construção Civil";
  ws.getCell(2, 1).value = subtitle;
}

function monthRows(ws: ExcelJS.Worksheet, month: string) {
  ws.getCell(3, 1).value = "Mês de Referência:";
  ws.getCell(3, 2).value = month;
  ws.getCell(4, 1).value = "Data de emissão:";
  ws.getCell(4, 2).value = "12/11/2026";
}

function inputSheet(ws: ExcelJS.Worksheet, month: string, ufs: readonly SinapiUf[], regime: SinapiRegimeName, junk: boolean) {
  title(ws, "RELATÓRIO SINTÉTICO DE PREÇOS DE INSUMOS");
  monthRows(ws, month);
  ws.getCell(4, 5).value = junk ? "(SEM ENCARGOS)" : REGIME_LABEL[regime];
  ufs.forEach((uf, i) => (ws.getCell(4, 6 + i).value = uf));
  ["Classificação", "Código do\nInsumo", "Descrição do Insumo", "Unidade", "Origem de\nPreço"].forEach(
    (t, i) => (ws.getCell(10, 1 + i).value = t),
  );
  ufs.forEach((uf, i) => (ws.getCell(10, 6 + i).value = uf));
  FIXTURE_INPUTS.forEach((it, k) => {
    const r = 11 + k;
    ws.getCell(r, 1).value = it.group;
    ws.getCell(r, 2).value = Number(it.code);
    ws.getCell(r, 3).value = it.description;
    ws.getCell(r, 4).value = it.unit;
    ws.getCell(r, 5).value = "CR";
    ufs.forEach((uf, i) => {
      const price = junk ? "LIXO" : inputPrice(it.code, uf, regime);
      if (price !== null) ws.getCell(r, 6 + i).value = price;
    });
  });
}

function compositionSheet(
  ws: ExcelJS.Worksheet,
  month: string,
  ufs: readonly SinapiUf[],
  regime: SinapiRegimeName,
  junk: boolean,
  extra: boolean,
) {
  title(ws, "RELATÓRIO SINTÉTICO DE CUSTOS DE COMPOSIÇÕES");
  monthRows(ws, month);
  ws.getCell(4, 4).value = junk ? "(SEM ENCARGOS)" : REGIME_LABEL[regime];
  ws.getCell(9, 2).value = "indica que pelo menos um dos itens da composição não tem custo/preço.";
  ufs.forEach((uf, i) => {
    ws.getCell(4, 5 + 2 * i).value = uf;
    ws.getCell(9, 5 + 2 * i).value = uf;
    ws.getCell(10, 5 + 2 * i).value = "Custo (R$)";
    ws.getCell(10, 6 + 2 * i).value = "%AS";
  });
  ["Grupo", "Código da\nComposição", "Descrição", "Unidade"].forEach((t, i) => (ws.getCell(10, 1 + i).value = t));
  const all = extra ? [...FIXTURE_COMPOSITIONS, EXTRA_COMPOSITION] : FIXTURE_COMPOSITIONS;
  all.forEach((c, k) => {
    const r = 11 + k;
    ws.getCell(r, 1).value = c.group;
    ws.getCell(r, 2).value = linkFormula(c.code);
    ws.getCell(r, 3).value = c.description;
    ws.getCell(r, 4).value = c.unit;
    ufs.forEach((uf, i) => {
      ws.getCell(r, 5 + 2 * i).value = junk ? "LIXO" : compositionCost(c.code, uf, regime);
      ws.getCell(r, 6 + 2 * i).value = 0;
    });
  });
}

function recipeSheet(ws: ExcelJS.Worksheet, month: string, extra: boolean, junk: boolean) {
  title(ws, "RELATÓRIO SINTÉTICO ANALÍTICO DE COMPOSIÇÕES");
  monthRows(ws, month);
  ws.getCell(3, 4).value = "Situações";
  ws.getCell(4, 4).value = "COM PREÇO";
  const header = junk
    ? ["Grupo", "Código da\nComposição", "Tipo Item", "Código do\nItem", "Descrição", "Unidade", "Coeficiente", "Custo"]
    : ["Grupo", "Código da\nComposição", "Tipo Item", "Código do\nItem", "Descrição", "Unidade", "Coeficiente", "Situação"];
  header.forEach((t, i) => (ws.getCell(10, 1 + i).value = t));
  const comps = new Map([...FIXTURE_COMPOSITIONS, EXTRA_COMPOSITION].map((c) => [c.code, c]));
  const inputs = new Map(FIXTURE_INPUTS.map((c) => [c.code, c]));
  const recipes = extra ? [...FIXTURE_RECIPES, EXTRA_RECIPE] : FIXTURE_RECIPES;
  let r = 11;
  for (const recipe of recipes) {
    const comp = comps.get(recipe.comp);
    if (!comp) throw new Error(`fixture: no composition ${recipe.comp}`);
    put(ws, r, [comp.group, Number(comp.code), null, null, comp.description, comp.unit, null, "COM CUSTO"]);
    r++;
    for (const line of recipe.lines) {
      const item =
        line.kind === "COMPOSICAO"
          ? comps.get(line.code)
          : (inputs.get(line.code) ?? (line.code === RECIPE_ONLY_INPUT.code ? RECIPE_ONLY_INPUT : undefined));
      if (!item) throw new Error(`fixture: no item ${line.code}`);
      put(ws, r, [
        comp.group,
        Number(comp.code),
        line.kind,
        Number(line.code),
        item.description,
        item.unit,
        junk ? "LIXO" : line.coefficient,
        "COM PREÇO",
      ]);
      r++;
    }
  }
}

/** The synthetic workbook as the bytes of an .xlsx. */
export async function buildSinapiFixture(opts: FixtureOptions = {}): Promise<Buffer> {
  const month = opts.month ?? FIXTURE_MONTH;
  const ufs = opts.ufs ?? SINAPI_UFS;
  const extra = opts.extraComposition ?? false;
  const omit = new Set(opts.omit ?? []);
  const wb = new ExcelJS.Workbook();
  for (const name of opts.order ?? FIXTURE_SHEETS) {
    if (omit.has(name)) continue;
    const ws = wb.addWorksheet(name);
    if (name === "ISD") inputSheet(ws, month, ufs, "ONERADO", false);
    else if (name === "ICD") inputSheet(ws, month, ufs, "DESONERADO", false);
    else if (name === "ISE") inputSheet(ws, month, ufs, "ONERADO", true);
    else if (name === "CSD") compositionSheet(ws, month, ufs, "ONERADO", false, extra);
    else if (name === "CCD") compositionSheet(ws, month, ufs, "DESONERADO", false, extra);
    else if (name === "CSE") compositionSheet(ws, month, ufs, "ONERADO", true, extra);
    else if (name === "Analítico") recipeSheet(ws, month, extra, false);
    else if (name === "Analítico com Custo") recipeSheet(ws, month, extra, true);
    else ws.getCell(1, 1).value = `${name} (sintético)`;
  }
  for (const c of opts.cells ?? []) {
    const ws = wb.getWorksheet(c.sheet);
    if (!ws) throw new Error(`fixture: no sheet ${c.sheet}`);
    ws.getCell(c.row, c.column).value = c.value;
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
```

```ts
/**
 * Writes the synthetic SINAPI workbook (scripts/lib/sinapi-fixture.ts) to a file, for the screen test. Every number
 * and text in it is invented. Refuses a path inside the repository, so the file is never committed by accident.
 *
 * Run: npx --no-install tsx --tsconfig scripts/tsconfig.server.json scripts/sinapi-fixture.ts <out.xlsx> [MM/AAAA]
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { buildSinapiFixture } from "./lib/sinapi-fixture";

async function main() {
  const [out, month] = process.argv.slice(2);
  if (!out || !out.endsWith(".xlsx")) throw new Error("usage: sinapi-fixture.ts <out.xlsx> [MM/AAAA]");
  const repo = path.resolve(__dirname, "..");
  const target = path.resolve(out);
  if (target === repo || target.startsWith(repo + path.sep)) throw new Error("write it outside the repository");
  if (month !== undefined && !/^\d{2}\/\d{4}$/.test(month)) throw new Error("month: MM/AAAA");
  writeFileSync(target, await buildSinapiFixture(month ? { month } : {}));
  console.log(`synthetic SINAPI workbook written: ${target}`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
```

- [ ] **Step 8: rodar e ver passar**

Run: `npx --no-install tsx --tsconfig scripts/tsconfig.server.json scripts/check-orcamentos.ts </dev/null`
Esperado (uns 4 s): 16 linhas `✓` e, no fim,
`✅ Orçamentos (leitura do SINAPI): 16 checks passed, tmp.file never reached by the reader.`

E sem ambiente nenhum, como no CI:
`env -i PATH="$(dirname "$(command -v node)")" SYSTEMROOT='C:\Windows' TEMP="$TEMP" TMP="$TMP" npx --no-install tsx --tsconfig scripts/tsconfig.server.json scripts/check-orcamentos.ts </dev/null`
Esperado: o mesmo `✅`.

- [ ] **Step 9: mutações (cada uma tem de cair no caso indicado; desfazer depois de cada uma)**

| Mutação | Quem pega |
|---|---|
| `Readable.from([bytes], …)` no lugar de `Readable.from(parts, …)` em `openWorkbook` (sem a reordenação) | "validate: the synthetic file passes", com a causa `TMP_FILE_TRAP` |
| sem a guarda: `[...front, ...rest, buf.subarray(cdOffset)]` em `streamOrderParts` | "zip: … the guard before the directory"; com esse caso desligado, "read: a slow sink …" falha sozinho com `missing_sheet` |
| as colunas de estado por posição fixa em `inputColumns` | "read: the state columns come from the header" |
| sem o `fresh` na receita (`!known.INPUT.has(line.item)` só) | "read: one slice reads every step …" |
| custo vazio de composição aceito (`false` no lugar do teste do custo vazio) | "read: a bad cell is an error …" |
| o cursor sem guardar a receita (tirar `recipe = walk.current;`) | "read: stopping after 1, 2, 3, 5 and 8 rows …" |
| a flag 3 aceita (`(flags & ENCRYPTED) !== 0`) | "zip: refused (null) …" |
| sem a conferência do nome local por entrada | "zip: refused (null) …" |
| sem a conferência por entrada **e** sem a asserção final | "zip: refused (null) …" |
| sem a ordem das abas em `validateWorkbook` | "validate: each refusal names the sheet …" |
| o mês da aba sem comparar ao do cursor (tirar `month: cursor.month,` do `scanSheet` da fatia) | "read: a sheet of another month …" |
| estado conferido também na aba de outro regime (`true ? ufs : []`) | "validate: each refusal names the sheet …" |

Só a asserção final do `streamOrderParts` sem a conferência por entrada **passa**: com a conferência por entrada, as
três primeiras partes já são essas entradas por construção (dito no código). Ela fica porque o auditor pediu e custa
três leituras de cabeçalho.

- [ ] **Step 10: o script, o CI e o guia 06**

`package.json`, em `scripts`, logo depois de `"check:painel"`:

```json
    "check:orcamentos": "tsx --tsconfig scripts/tsconfig.server.json scripts/check-orcamentos.ts",
```

`.github/workflows/ci.yml`: o comentário acima de "Obras (partes puras)" (hoje com uma linha de 125 colunas) passa a:

```yaml
      # Sem banco, rede de fora nem segredo: as partes puras de Obras, do Painel e dos Orcamentos (a leitura do
      # SINAPI, sobre um xlsx sintetico); a geocodificacao contra uma BrasilAPI e um Nominatim falsos em 127.0.0.1; o
      # limitador de tentativas contra um Redis falso em 127.0.0.1 (o que deixa passar na falha, do login, e o que
      # fecha, do Nominatim). Cada script poe os proprios valores falsos.
```

e, logo depois do passo "Painel (partes puras)":

```yaml
      - name: Orcamentos (leitura do SINAPI)
        run: npm run check:orcamentos

```

Conferir: `awk 'length > 120' .github/workflows/ci.yml` não imprime nada.

`docs/guia/06-antes-de-commitar.md`, linhas 14 a 19. Antes:

```markdown
`typecheck` → `lint` → `check:node` → `check:devguard` → `check:page-guards` → `check:obras` → `check:painel` → `check:obras-geo` →
`check:ratelimit` → `prisma migrate deploy` → `build` → `check:isolation`. O `check:devguard` (a trava de
desenvolvimento do WhatsApp), o `check:page-guards` (a guarda de tela em cada página) e, desde o PR 3c de Obras
(dezembro de 2026), o `check:obras`, o `check:obras-geo` e o `check:ratelimit`, e desde o PR 1 do Painel o
`check:painel`, ver abaixo, rodam só no CI: não entram nas cinco do commit, mas um PR que os quebre não fica verde.
Os quatro últimos entraram porque rodam sem banco, sem rede
```

Depois:

```markdown
`typecheck` → `lint` → `check:node` → `check:devguard` → `check:page-guards` → `check:obras` → `check:painel` →
`check:orcamentos` → `check:obras-geo` → `check:ratelimit` → `prisma migrate deploy` → `build` → `check:isolation`. O
`check:devguard` (a trava de desenvolvimento do WhatsApp), o `check:page-guards` (a guarda de tela em cada página) e,
desde o PR 3c de Obras (dezembro de 2026), o `check:obras`, o `check:obras-geo` e o `check:ratelimit`, desde o PR 1 do
Painel o `check:painel` e desde o 7b-2 de Orçamentos o `check:orcamentos`, ver abaixo, rodam só no CI: não entram nas
cinco do commit, mas um PR que os quebre não fica verde. Os cinco últimos entraram porque rodam sem banco, sem rede
```

Na linha 917: `` o `check:painel`, o `check:obras-geo`, `` vira `` o `check:painel`, o `check:orcamentos`, o
`check:obras-geo`, ``. Na linha 935: `` `check:painel`, `check:obras-geo`, `` vira `` `check:painel`,
`check:orcamentos`, `check:obras-geo`, ``. E:
- depois do parágrafo do `check:painel` (o que termina em "na lista Fechadas ou nos serviços ganhos por região."),
  este parágrafo novo:

```markdown
`npm run check:orcamentos` testa sem banco a leitura do arquivo do SINAPI
([scripts/check-orcamentos.ts](../../scripts/check-orcamentos.ts)), sobre um xlsx sintético no layout da Caixa, montado
na hora ([scripts/lib/sinapi-fixture.ts](../../scripts/lib/sinapi-fixture.ts); todo número nele é inventado):
- o parser de célula: o mês da linha 3, o código (número, texto e a fórmula de link da Caixa), os decimais, os textos,
  a linha vazia e as colunas;
- a ordem do zip (`streamOrderParts`): `workbook.xml`, `workbook.xml.rels` e `sharedStrings.xml` na frente, a guarda
  antes do diretório central e nada copiado; e 15 arquivos recusados (não é zip, cortado, sem uma das três entradas,
  nome repetido, criptografia, flag 3, zip64, outro disco, diretório de tamanho errado, entradas trocadas, nome local
  diferente e tamanho comprimido errado);
- a armadilha: o `tmp.file` do módulo `tmp` (o mesmo que o exceljs carrega) é trocado por um que lança erro. Sem a
  reordenação, a leitura falha por ele; com ela, nenhum caso chega lá, nem parando no meio;
- a validação da 1ª fatia, com 16 recusas que dizem a aba, a linha e a coluna;
- a leitura inteira com os valores exatos; a retomada (parar depois de 1, 2, 3, 5 e 8 linhas, com lotes de 1, 2 e
  1.000, dá as mesmas linhas de uma fatia só); a gravação lenta, que não pode perder aba; célula fora do formato, código
  repetido, estados em outra ordem e aba de outro mês; o cursor e o erro de ida e volta pelo JSON.

Roda no CI. Cada caso foi conferido com uma mutação que o quebra: sem a reordenação (falha pela armadilha), sem a guarda
(a gravação lenta falha com `missing_sheet`), as colunas dos estados por posição fixa, sem os códigos gravados na
própria fatia, o custo vazio aceito, o cursor sem a receita, a flag 3 aceita, sem a conferência do nome local, sem a
ordem das abas, o mês da aba sem comparar ao do cursor e a coluna de estado conferida na aba de outro regime. **Depende
de comportamento interno do exceljs 4.4.0 e do unzipper 0.10.14** (o comentário de `src/lib/sinapi/zip-order.ts`):
numa troca de versão, é este check que avisa. Rode sempre que mexer em `src/lib/sinapi/` ou no xlsx sintético. Para
testar na tela, `npx --no-install tsx --tsconfig scripts/tsconfig.server.json scripts/sinapi-fixture.ts <arquivo.xlsx>`
grava o mesmo sintético fora do repositório (ele recusa um caminho dentro).
```

- [ ] **Step 11: validar e commitar**

Run: `bash $S/cinco.sh </dev/null && npm run check:obras </dev/null && npm run check:page-guards </dev/null && npm run check:painel </dev/null && npm run check:orcamentos </dev/null`
Esperado: tudo verde; o `lint` com os avisos de sempre (guia 06).

```bash
git add src/lib/sinapi/layout.ts src/lib/sinapi/zip-order.ts src/lib/sinapi/cursor.ts src/lib/sinapi/read.ts \
  scripts/lib/sinapi-fixture.ts scripts/sinapi-fixture.ts scripts/check-orcamentos.ts package.json \
  .github/workflows/ci.yml docs/guia/06-antes-de-commitar.md
git commit -F - <<'MSG'
[Orçamentos] - Lê o arquivo do SINAPI em partes, sem temporário, com check no CI

O que muda:
- src/lib/sinapi/: o layout do arquivo da Caixa e o parser de célula (layout.ts), a reordenação do zip pelo diretório
  central com a entrada de guarda (zip-order.ts), os passos e o cursor da retomada (cursor.ts) e a validação e a
  leitura em fatias sobre o WorkbookReader do exceljs (read.ts). Nada disso toca o banco;
- o xlsx sintético no layout da Caixa (scripts/lib/sinapi-fixture.ts) e o gravador para a tela;
- check:orcamentos (17 casos ao fim do PR; 16 aqui), no CI, com o tmp.file armado para estourar;
- guia 06 e o passo do CI.

Por quê: spec 2026-12-08 §2 ("Como sobe", itens 3, 4 e 9). O exceljs 4.4.0 gravava cada aba num temporário (a ordem
do zip da Caixa), e o unzipper 0.10.14 encerrava o zip antes da hora com a gravação lenta: os dois estão no plano
(os achados de 11/12) e no comentário do zip-order.ts.

Prova: check:orcamentos verde, também sem ambiente; 12 mutações, cada uma pega pelo caso certo.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
MSG
```

---

### Task 2: o banco — as travas, a escrita em massa, a importação em fatias e a exclusão (`check:orcamentos:db`)

**Files:**
- Create: `src/lib/sinapi/locks.ts`, `src/lib/sinapi/bulk-insert.ts`, `src/lib/sinapi/import.ts`,
  `src/lib/sinapi/tables.ts`, `scripts/check-orcamentos-db.ts`
- Modify: `scripts/lib/local-db.ts` (+ `assertLocalStorage`), `src/lib/queries/sinapi.ts` (+ `getSinapiUploadState`),
  `package.json` (o script `check:orcamentos:db`), `docs/guia/03-multi-tenancy.md` (a lista das exceções de SQL cru e
  o item das Tabelas SINAPI), `docs/guia/06-antes-de-commitar.md` (o parágrafo do check)

**Interfaces:**
- Consumes (Task 1): `read.ts` (`validateWorkbook`, `readSlice`, `KnownCodes`, `SliceBatch`, `CatalogRow`,
  `PriceRow` com `{ uf, regime, kind, code, value }`, `RecipeLineRow`), `cursor.ts` (`newCursor`, `pairsOf`,
  `parseCursor`, `parseSinapiError`, `progressOf`, `SinapiPair`, `SinapiTablePair`, `SinapiProgress`), `layout.ts`
  (`SinapiError`, `SinapiErrorInfo`, `monthDate`, `monthKey`, `isSinapiUf`, `decimalOf`, `XLSX_MIME`),
  `scripts/lib/sinapi-fixture.ts`. Do repositório: `tenantDb`, `readPrivateBytes`, `putPrivate`, `deleteMedia`,
  `isUniqueViolation` (`src/lib/whatsapp-cloud/prisma-errors.ts`), `listSinapiTables`.
- Produces (as Tasks 3 a 5 usam exatamente estes nomes):
  - `locks.ts`: `tryLockSinapiSlice(tx): Promise<boolean>`, `lockSinapiMonth(tx, organizationId, "AAAA-MM")`,
    `lockSinapiUpload(tx, organizationId)`.
  - `bulk-insert.ts`: `SINAPI_INSERT_ROWS` (2.000), `SinapiWriteScope` (`{ organizationId, importId, month }`),
    `class SinapiWriteMismatch`, `isDuplicateRow(e)`, `insertSinapiItems`, `insertSinapiPrices`,
    `insertSinapiRecipeLines` (todas `(tx, scope, rows) => Promise<void>`).
  - `import.ts`: `SINAPI_SLICE_BUDGET_MS` (20.000), `SINAPI_ABANDON_MS` (2 h), `SliceOutcome`
    (`busy | not_found | reading { progress } | ready { skipped } | failed { error }`), `SliceDeps`
    (`{ readBytes?, makeStop?, now? }`, só para os checks e a medição), `runSlice(organizationId, importId, deps?)`,
    `failImport(organizationId, importId, error, { staleBefore? }?): Promise<boolean>`,
    `expireAbandonedImports(organizationId, now?): Promise<number>`, `hasActiveImport(organizationId)`,
    `createImport(organizationId, { ufs, regimes, fileRef, createdById }): Promise<{ id } | "in_progress">`.
  - `tables.ts`: `removeSinapiTable(organizationId, tableId): Promise<"deleted" | "not_found">`,
    `saveLastChoice(organizationId, ufs, regimes): Promise<void>`.
  - `queries/sinapi.ts`: `SinapiUploadState` e `getSinapiUploadState(organizationId)`.
  - `scripts/lib/local-db.ts`: `assertLocalStorage(script)`.

- [ ] **Step 1: o check primeiro (vermelho)**

`scripts/lib/local-db.ts`, no fim do arquivo (depois de `assertLocalDatabase`):

```ts

/**
 * The same guard for the private files: a check that stores a file through putPrivate (src/lib/storage/blob.ts)
 * would send it to Supabase Storage or Vercel Blob when they are configured. Only the local disk
 * (`.media-private/`) is accepted. Reads only whether the variables exist, never their values.
 */
export function assertLocalStorage(script: string): void {
  for (const name of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "BLOB_READ_WRITE_TOKEN"]) {
    if (process.env[name]) {
      throw new Error(`${script} stores test files: it only runs with the local disk storage (${name} is set).`);
    }
  }
}
```

`package.json`, em `scripts`, logo depois de `"check:orcamentos"`:

```json
    "check:orcamentos:db": "tsx --tsconfig scripts/tsconfig.server.json --env-file=.env scripts/check-orcamentos-db.ts",
```

Criar `scripts/check-orcamentos-db.ts`:

```ts
/**
 * Database check of the SINAPI import (Orçamentos 7b-2): what only the real Postgres proves. The import in slices
 * (src/lib/sinapi/import.ts) and its raw writes (bulk-insert.ts), the deletion and the last choice (tables.ts), the upload
 * panel's state (src/lib/queries/sinapi.ts), the three locks (locks.ts) and the isolation between companies, over the
 * synthetic workbook (scripts/lib/sinapi-fixture.ts).
 *
 * Creates two companies (`SINAPI-DB-A/B-<stamp>`) and ALWAYS deletes them with all they hold, and their files in
 * `.media-private/sinapi/<company>/`, even when a check fails. A run that is killed leaves them behind: delete by hand
 * the organizations whose `slug` starts with `sinapi-db-` (their sinapi_* rows and budget_settings first) and those
 * folders.
 *
 * Run: npm run check:orcamentos:db   (local only: the local Postgres up, a valid .env, files on the local disk)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase, assertLocalRedis, assertLocalStorage } from "./lib/local-db";
import {
  FIXTURE_COMPOSITIONS,
  FIXTURE_INPUTS,
  FIXTURE_RECIPES,
  RECIPE_ONLY_INPUT,
  buildSinapiFixture,
  compositionCost,
  inputPrice,
  type FixtureOptions,
} from "./lib/sinapi-fixture";
import { deleteMedia, putPrivate, readPrivateBytes } from "@/lib/storage/blob";
import { listSinapiTables, getSinapiUploadState } from "@/lib/queries/sinapi";
import { XLSX_MIME, decimalOf, type SinapiRegimeName, type SinapiUf } from "@/lib/sinapi/layout";
import { SinapiWriteMismatch } from "@/lib/sinapi/bulk-insert";
import {
  createImport,
  expireAbandonedImports,
  failImport,
  runSlice,
  type SliceDeps,
  type SliceOutcome,
} from "@/lib/sinapi/import";
import { removeSinapiTable, saveLastChoice } from "@/lib/sinapi/tables";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:orcamentos:db", connectionString);
assertLocalRedis("check:orcamentos:db");
assertLocalStorage("check:orcamentos:db");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const stamp = Date.now().toString(36);
const ctx = { orgA: "", orgB: "" };
const OCT = new Date("2026-10-01T00:00:00Z");
const NOV = new Date("2026-11-01T00:00:00Z");
const SEP = new Date("2026-09-01T00:00:00Z");
const DEC = new Date("2026-12-01T00:00:00Z");
const files: string[] = [];

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Stops after `n` data rows: many small slices out of a small file. */
const stopEvery = (n: number): SliceDeps["makeStop"] => () => {
  let rows = 0;
  return () => ++rows >= n;
};

async function upload(
  org: string,
  ufs: SinapiUf[],
  regimes: SinapiRegimeName[],
  fixture: FixtureOptions = {},
): Promise<{ id: string; ref: string }> {
  const { ref } = await putPrivate(`sinapi/${org}/${randomUUID()}.xlsx`, await buildSinapiFixture(fixture), XLSX_MIME);
  files.push(ref);
  const created = await createImport(org, { ufs, regimes, fileRef: ref, createdById: "check-orcamentos-db" });
  if (created === "in_progress") throw new Error("upload: another import is running");
  return { id: created.id, ref };
}

/** Calls slices until the import ends, like the screen's loop. */
async function runAll(org: string, id: string, deps: SliceDeps = {}): Promise<{ last: SliceOutcome; slices: number }> {
  for (let slices = 1; slices <= 300; slices++) {
    const last = await runSlice(org, id, deps);
    if (last.status !== "reading" && last.status !== "busy") return { last, slices };
  }
  throw new Error("runAll: more than 300 slices");
}

async function tableOf(org: string, month: Date, uf: string, regime: SinapiRegimeName) {
  return prisma.sinapiTable.findFirst({ where: { organizationId: org, month, uf, regime } });
}

async function price(org: string, tableId: string, code: string): Promise<string | null | undefined> {
  const p = await prisma.sinapiPrice.findFirst({ where: { organizationId: org, tableId, code } });
  return p === null ? undefined : p.value === null ? null : p.value.toFixed(2);
}

/** What an import left in a month: tables, catalog and recipe. */
async function monthRows(org: string, month: Date) {
  const where = { organizationId: org, month };
  return {
    tables: await prisma.sinapiTable.count({ where }),
    items: await prisma.sinapiItem.count({ where }),
    lines: await prisma.sinapiRecipeLine.count({ where }),
  };
}

async function importRow(id: string) {
  const row = await prisma.sinapiImport.findFirst({ where: { id, organizationId: { in: [ctx.orgA, ctx.orgB] } } });
  assert.ok(row);
  return row;
}

const cases: { name: string; fn: () => Promise<void> }[] = [];
const check = (name: string, fn: () => Promise<void>) => cases.push({ name, fn });

check("an import of AC and SP in both regimes, in many slices, ends with 4 ready tables, the catalog and the recipe", async () => {
  const { id, ref } = await upload(ctx.orgA, ["SP", "AC"], ["ONERADO", "DESONERADO"]);
  const first = await runSlice(ctx.orgA, id);
  assert.equal(first.status, "reading");
  assert.deepEqual(await listSinapiTables(ctx.orgA), [], "tables of a running import never show");
  assert.equal((await monthRows(ctx.orgA, OCT)).tables, 4);
  const { last, slices } = await runAll(ctx.orgA, id, { makeStop: stopEvery(3) });
  assert.deepEqual(last, { status: "ready", skipped: [] });
  assert.ok(slices > 5, `many slices (${slices})`);
  const listed = await listSinapiTables(ctx.orgA);
  assert.deepEqual(
    listed.map((t) => `${t.uf}:${t.regime}:${t.inputCount}:${t.compositionCount}:${t.noCostCount}`),
    ["AC:ONERADO:6:4:1", "AC:DESONERADO:6:4:1", "SP:ONERADO:6:4:1", "SP:DESONERADO:6:4:1"],
  );
  const spO = await tableOf(ctx.orgA, OCT, "SP", "ONERADO");
  const acO = await tableOf(ctx.orgA, OCT, "AC", "ONERADO");
  assert.ok(spO && acO);
  assert.equal(await price(ctx.orgA, spO.id, "1001"), inputPrice("1001", "SP", "ONERADO")?.toFixed(2));
  assert.equal(await price(ctx.orgA, spO.id, "2001"), compositionCost("2001", "SP", "ONERADO").toFixed(2));
  assert.equal(await price(ctx.orgA, acO.id, "1005"), null, "no price in AC: a line with no value");
  assert.equal(await price(ctx.orgA, acO.id, "1999"), undefined, "the recipe-only input has no price line");
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 4, items: 11, lines: 13 });
  // The raw INSERTs map the columns by position (plan D22): every column of the catalog and of the recipe is compared.
  const items = await prisma.sinapiItem.findMany({
    where: { organizationId: ctx.orgA, month: OCT },
    select: { kind: true, code: true, description: true, unit: true, group: true },
  });
  assert.deepEqual(
    items.map((i) => `${i.kind}|${i.code}|${i.description}|${i.unit}|${i.group ?? "-"}`).sort(),
    [
      ...FIXTURE_INPUTS.map((i) => `INPUT|${i.code}|${i.description}|${i.unit}|${i.group}`),
      `INPUT|${RECIPE_ONLY_INPUT.code}|${RECIPE_ONLY_INPUT.description}|${RECIPE_ONLY_INPUT.unit}|-`,
      ...FIXTURE_COMPOSITIONS.map((c) => `COMPOSITION|${c.code}|${c.description}|${c.unit}|${c.group}`),
    ].sort(),
    "the catalog, column by column",
  );
  const lines = await prisma.sinapiRecipeLine.findMany({
    where: { organizationId: ctx.orgA, month: OCT },
    orderBy: [{ compositionCode: "asc" }, { position: "asc" }],
    select: { compositionCode: true, position: true, kind: true, itemCode: true, coefficient: true },
  });
  assert.deepEqual(
    lines.map((l) => `${l.compositionCode}|${l.position}|${l.kind}|${l.itemCode}|${l.coefficient.toFixed(7)}`),
    FIXTURE_RECIPES.flatMap((r) =>
      r.lines.map((l, i) => `${r.comp}|${i + 1}|${l.kind === "INSUMO" ? "INPUT" : "COMPOSITION"}|${l.code}|${l.coefficient.toFixed(7)}`),
    ),
    "the recipe, column by column",
  );
  const done = await importRow(id);
  assert.equal(done.status, "READY");
  assert.equal(done.fileRef, null);
  assert.equal(await readPrivateBytes(ref), null, "the file is deleted at the end");
});

check("a second upload of the month keeps the existing pair, fills the new one and never rewrites the catalog", async () => {
  const before = await prisma.sinapiItem.findMany({ where: { organizationId: ctx.orgA, month: OCT }, select: { id: true } });
  const { id } = await upload(ctx.orgA, ["SP", "RJ"], ["ONERADO"]);
  const { last } = await runAll(ctx.orgA, id, { makeStop: stopEvery(4) });
  assert.deepEqual(last, { status: "ready", skipped: [{ uf: "SP", regime: "ONERADO" }] });
  const rj = await tableOf(ctx.orgA, OCT, "RJ", "ONERADO");
  assert.ok(rj?.ready);
  assert.equal(await price(ctx.orgA, rj.id, "1001"), "28.01");
  const after = await prisma.sinapiItem.findMany({ where: { organizationId: ctx.orgA, month: OCT }, select: { id: true } });
  assert.deepEqual(after, before, "same catalog rows");
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 5, items: 11, lines: 13 });
});

check("every chosen pair already in the month: nothing_new, nothing written, the file deleted", async () => {
  const { id, ref } = await upload(ctx.orgA, ["AC"], ["ONERADO"]);
  assert.deepEqual(await runSlice(ctx.orgA, id), { status: "failed", error: { code: "nothing_new" } });
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 5, items: 11, lines: 13 });
  assert.equal(await readPrivateBytes(ref), null);
});

check("the month republished with other compositions: republished, and the month untouched", async () => {
  const { id } = await upload(ctx.orgA, ["PR"], ["ONERADO"], { extraComposition: true });
  assert.deepEqual(await runSlice(ctx.orgA, id), { status: "failed", error: { code: "republished" } });
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 5, items: 11, lines: 13 });
});

check("a file that disappeared: file_missing", async () => {
  const { id, ref } = await upload(ctx.orgA, ["PR"], ["ONERADO"]);
  await deleteMedia(ref);
  assert.deepEqual(await runSlice(ctx.orgA, id), { status: "failed", error: { code: "file_missing" } });
});

check("one import running per company: a second upload is in_progress; a same-month race is month_in_progress", async () => {
  const { id } = await upload(ctx.orgA, ["PR"], ["DESONERADO"]);
  const again = await createImport(ctx.orgA, {
    ufs: ["PE"],
    regimes: ["ONERADO"],
    fileRef: "private:sinapi/none.xlsx",
    createdById: "check-orcamentos-db",
  });
  assert.equal(again, "in_progress");
  // The race D3 closes, forced by hand: another import of October already reading.
  const ghost = await prisma.sinapiImport.create({
    data: { organizationId: ctx.orgA, status: "READING", month: OCT, ufs: ["PE"], regimes: ["ONERADO"] },
  });
  assert.deepEqual(await runSlice(ctx.orgA, id), { status: "failed", error: { code: "month_in_progress" } });
  await prisma.sinapiImport.deleteMany({ where: { id: ghost.id } });
});

check("another slice holding the global lock: busy, and nothing moves", async () => {
  const { id } = await upload(ctx.orgA, ["PR"], ["DESONERADO"]);
  const held = deferred();
  const release = deferred();
  const holder = prisma.$transaction(
    async (tx) => {
      const r = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('sinapi_slice')) AS locked`;
      assert.equal(r[0]?.locked, true);
      held.resolve();
      await release.promise;
    },
    { timeout: 30_000 },
  );
  await held.promise;
  assert.deepEqual(await runSlice(ctx.orgA, id), { status: "busy" });
  assert.equal((await importRow(id)).status, "UPLOADED");
  release.resolve();
  await holder;
  const { last } = await runAll(ctx.orgA, id);
  assert.equal(last.status, "ready");
});

check("abandoned after 2 h: cleaned on the screen's check; a recent one stays; a stale slice fails itself", async () => {
  const { id: old, ref } = await upload(ctx.orgA, ["PE"], ["ONERADO"]);
  await runSlice(ctx.orgA, old);
  await runSlice(ctx.orgA, old, { makeStop: stopEvery(2) });
  assert.equal((await tableOf(ctx.orgA, OCT, "PE", "ONERADO"))?.ready, false);
  const now = new Date();
  await prisma.sinapiImport.updateMany({ where: { id: old }, data: { lastSliceAt: new Date(now.getTime() - 3 * 3600_000) } });
  // failImport with the cutoff never kills an import that moved after it.
  assert.equal(await failImport(ctx.orgA, old, { code: "abandoned" }, { staleBefore: new Date(now.getTime() - 4 * 3600_000) }), false);
  assert.equal(await expireAbandonedImports(ctx.orgA, now), 1);
  const row = await importRow(old);
  assert.equal(row.status, "FAILED");
  assert.deepEqual(row.error, { code: "abandoned" });
  assert.equal(await tableOf(ctx.orgA, OCT, "PE", "ONERADO"), null);
  assert.equal(await readPrivateBytes(ref), null);
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 6, items: 11, lines: 13 }, "the month's catalog stays");

  const { id: recent } = await upload(ctx.orgA, ["PE"], ["ONERADO"]);
  await prisma.sinapiImport.updateMany({ where: { id: recent }, data: { lastSliceAt: new Date(now.getTime() - 3600_000) } });
  assert.equal(await expireAbandonedImports(ctx.orgA, now), 0);
  const later = new Date(now.getTime() + 2 * 3600_000);
  assert.deepEqual(await runSlice(ctx.orgA, recent, { now: () => later }), { status: "failed", error: { code: "abandoned" } });
});

check("a bad cell in CSD row 14: failed with sheet, row and column, and everything of that import removed", async () => {
  const { id, ref } = await upload(ctx.orgA, ["SP"], ["ONERADO"], {
    month: "11/2026",
    cells: [{ sheet: "CSD", row: 14, column: 55, value: "abc" }],
  });
  const { last } = await runAll(ctx.orgA, id, { makeStop: stopEvery(2) });
  assert.deepEqual(last, { status: "failed", error: { code: "bad_cell", sheet: "CSD", row: 14, column: 55 } });
  assert.deepEqual(await monthRows(ctx.orgA, NOV), { tables: 0, items: 0, lines: 0 }, "removed by its importId");
  assert.equal(await readPrivateBytes(ref), null);
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 6, items: 11, lines: 13 }, "October untouched");
});

check("a price code repeated across slices: the unique index stops it (duplicate_rows with the batch's rows)", async () => {
  // October has its catalog, so ICD writes only prices: the repeat reaches the index, not the reader's known codes.
  const { id } = await upload(ctx.orgA, ["MA"], ["DESONERADO"], { cells: [{ sheet: "ICD", row: 14, column: 2, value: 1001 }] });
  const { last } = await runAll(ctx.orgA, id, { makeStop: stopEvery(1) });
  assert.deepEqual(last, { status: "failed", error: { code: "duplicate_rows", sheet: "ICD", row: 14, rowTo: 14 } });
  assert.equal(await tableOf(ctx.orgA, OCT, "MA", "DESONERADO"), null);
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 6, items: 11, lines: 13 });
});

check("deleting a table keeps the month's catalog while a table is left; the last one takes it", async () => {
  const { id } = await upload(ctx.orgA, ["SP", "RJ"], ["ONERADO"], { month: "11/2026" });
  await runAll(ctx.orgA, id);
  const sp = await tableOf(ctx.orgA, NOV, "SP", "ONERADO");
  const rj = await tableOf(ctx.orgA, NOV, "RJ", "ONERADO");
  assert.ok(sp && rj);
  assert.equal(await removeSinapiTable(ctx.orgA, sp.id), "deleted");
  assert.deepEqual(await monthRows(ctx.orgA, NOV), { tables: 1, items: 11, lines: 13 });
  assert.equal(await prisma.sinapiPrice.count({ where: { organizationId: ctx.orgA, tableId: sp.id } }), 0, "prices in cascade");
  assert.equal(await removeSinapiTable(ctx.orgA, sp.id), "not_found");
  assert.equal(await removeSinapiTable(ctx.orgA, rj.id), "deleted");
  assert.deepEqual(await monthRows(ctx.orgA, NOV), { tables: 0, items: 0, lines: 0 });
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 6, items: 11, lines: 13 }, "October untouched");
});

check("a deletion waits for the slice that holds the month (the month lock); a table still importing is never deleted", async () => {
  const { id } = await upload(ctx.orgA, ["BA"], ["ONERADO"]);
  await runSlice(ctx.orgA, id);
  const running = await tableOf(ctx.orgA, OCT, "BA", "ONERADO");
  assert.ok(running && !running.ready, "the first slice creates the table, not ready");
  assert.equal(await removeSinapiTable(ctx.orgA, running.id), "not_found", "a table still importing is not deleted");
  assert.ok(await tableOf(ctx.orgA, OCT, "BA", "ONERADO"));
  const ac = await tableOf(ctx.orgA, OCT, "AC", "ONERADO");
  assert.ok(ac);
  const entered = deferred();
  const gate = deferred();
  const slice = runSlice(ctx.orgA, id, {
    makeStop: stopEvery(2),
    readBytes: async (ref) => {
      entered.resolve();
      await gate.promise;
      return readPrivateBytes(ref);
    },
  });
  await entered.promise;
  let finished = false;
  const deletion = removeSinapiTable(ctx.orgA, ac.id).then((r) => {
    finished = true;
    return r;
  });
  await sleep(500);
  assert.equal(finished, false, "the deletion waits for the slice's month lock");
  gate.resolve();
  assert.equal((await slice).status, "reading");
  assert.equal(await deletion, "deleted");
  const { last } = await runAll(ctx.orgA, id);
  assert.equal(last.status, "ready");
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 6, items: 11, lines: 13 });
});

check("isolation: B never runs, deletes or sees A's import and tables; B's own October is independent", async () => {
  const aTable = await tableOf(ctx.orgA, OCT, "SP", "ONERADO");
  assert.ok(aTable);
  const { id: aImport } = await upload(ctx.orgA, ["TO"], ["ONERADO"]);
  assert.deepEqual(await runSlice(ctx.orgB, aImport), { status: "not_found" });
  assert.equal((await importRow(aImport)).status, "UPLOADED");
  assert.equal(await removeSinapiTable(ctx.orgB, aTable.id), "not_found");
  assert.equal(await failImport(ctx.orgB, aImport, { code: "abandoned" }), false);
  assert.equal((await getSinapiUploadState(ctx.orgB)).active, null);
  assert.deepEqual(await listSinapiTables(ctx.orgB), []);
  // B imports October in one slice per call: its own catalog, the same prices as A's.
  const { id } = await upload(ctx.orgB, ["SP"], ["ONERADO"]);
  const { last } = await runAll(ctx.orgB, id);
  assert.deepEqual(last, { status: "ready", skipped: [] });
  assert.deepEqual(await monthRows(ctx.orgB, OCT), { tables: 1, items: 11, lines: 13 });
  const bTable = await tableOf(ctx.orgB, OCT, "SP", "ONERADO");
  assert.ok(bTable);
  const prices = async (org: string, tableId: string) =>
    (await prisma.sinapiPrice.findMany({ where: { organizationId: org, tableId }, orderBy: [{ kind: "asc" }, { code: "asc" }] }))
      .map((p) => `${p.kind}:${p.code}:${p.value?.toFixed(2) ?? "-"}`);
  assert.deepEqual(await prices(ctx.orgB, bTable.id), await prices(ctx.orgA, aTable.id), "slices of 3 rows = one slice");
  await runAll(ctx.orgA, aImport);
});

check("decimals go as numeric, never through a float: 2.675 and an 8-place coefficient, as createMany writes them", async () => {
  const PRICE = 2.675; // 1001 in AC: the double is 2.67499..., toFixed(2) gives 2.67, Postgres would round 2.675 up
  const COEF = 123456789.12345678; // 2001's 1st line: 17 digits; through a float8, Postgres keeps 15 (…1234570)
  const cells = [
    { sheet: "ISD", row: 11, column: 6, value: PRICE },
    { sheet: "Analítico", row: 12, column: 7, value: COEF },
  ];
  const { id } = await upload(ctx.orgA, ["AC"], ["ONERADO"], { month: "09/2026", cells });
  assert.deepEqual((await runAll(ctx.orgA, id)).last, { status: "ready", skipped: [] });
  const table = await tableOf(ctx.orgA, SEP, "AC", "ONERADO");
  assert.ok(table);
  // The path before D22, side by side: createMany of the reader's same text.
  await prisma.sinapiPrice.createMany({
    data: [{ organizationId: ctx.orgA, tableId: table.id, kind: "INPUT", code: "EDGE", value: decimalOf(PRICE, 2) }],
  });
  const coefficient = decimalOf(COEF, 7);
  assert.ok(coefficient);
  await prisma.sinapiRecipeLine.createMany({
    data: [{ organizationId: ctx.orgA, month: SEP, compositionCode: "EDGE", position: 1, kind: "COMPOSITION", itemCode: "2002", coefficient, importId: id }],
  });
  const priceOf = async (code: string) =>
    (await prisma.sinapiPrice.findFirst({ where: { organizationId: ctx.orgA, tableId: table.id, code } }))?.value?.toString();
  const coefOf = async (compositionCode: string) =>
    (await prisma.sinapiRecipeLine.findFirst({ where: { organizationId: ctx.orgA, month: SEP, compositionCode, position: 1 } }))
      ?.coefficient.toString();
  assert.equal(await priceOf("1001"), await priceOf("EDGE"));
  assert.equal(await priceOf("1001"), "2.67");
  assert.equal(await coefOf("2001"), await coefOf("EDGE"));
  assert.equal(await coefOf("2001"), "123456789.1234568");
});

check("a price finds its table by company + import + state + regime: B's table with A's import gets none", async () => {
  const { id } = await upload(ctx.orgA, ["GO"], ["ONERADO"], { month: "12/2026" });
  // Everything as A's table but the company, made straight in the database.
  const decoy = await prisma.sinapiTable.create({
    data: { organizationId: ctx.orgB, month: DEC, uf: "GO", regime: "ONERADO", importId: id },
  });
  try {
    const { last } = await runAll(ctx.orgA, id, { makeStop: stopEvery(3) });
    assert.deepEqual(last, { status: "ready", skipped: [] });
    const go = await tableOf(ctx.orgA, DEC, "GO", "ONERADO");
    assert.ok(go?.ready);
    assert.equal(await prisma.sinapiPrice.count({ where: { tableId: go.id } }), FIXTURE_INPUTS.length + FIXTURE_COMPOSITIONS.length);
    assert.equal(await prisma.sinapiPrice.count({ where: { tableId: decoy.id } }), 0, "B's table got no price");
  } finally {
    await prisma.sinapiPrice.deleteMany({ where: { tableId: decoy.id } });
    await prisma.sinapiTable.deleteMany({ where: { id: decoy.id } });
  }
});

check("a table of the import gone between slices: the next slice throws and rolls back, nothing of it stays", async () => {
  // Imitates a table deletion running during its import. The app's deletion takes only ready tables, under the month
  // lock, so here it is one that escaped those rules (a bug in it, or a hand in the database).
  const { id } = await upload(ctx.orgA, ["MT", "MS"], ["ONERADO"], { month: "12/2026" });
  assert.equal((await runSlice(ctx.orgA, id)).status, "reading", "the 1st slice checks the file and makes the tables");
  assert.equal((await runSlice(ctx.orgA, id, { makeStop: stopEvery(2) })).status, "reading", "ISD rows 1 and 2");
  const mt = await tableOf(ctx.orgA, DEC, "MT", "ONERADO");
  assert.ok(mt);
  assert.equal((await prisma.sinapiTable.deleteMany({ where: { organizationId: ctx.orgA, importId: id, uf: "MS" } })).count, 1);
  const before = await importRow(id);
  assert.equal(await prisma.sinapiPrice.count({ where: { tableId: mt.id } }), 2);
  await assert.rejects(runSlice(ctx.orgA, id, { makeStop: stopEvery(2) }), SinapiWriteMismatch);
  assert.equal(await prisma.sinapiPrice.count({ where: { tableId: mt.id } }), 2, "no price of the failed slice stays");
  const after = await importRow(id);
  assert.deepEqual([after.status, after.cursor, after.lastSliceAt], [before.status, before.cursor, before.lastSliceAt]);
  assert.equal(await failImport(ctx.orgA, id, { code: "abandoned" }), true);
  assert.equal(await tableOf(ctx.orgA, DEC, "MT", "ONERADO"), null);
});

check("the upload panel's state: the last choice, the running import, the newest failure", async () => {
  await Promise.all([saveLastChoice(ctx.orgB, ["SP"], ["ONERADO"]), saveLastChoice(ctx.orgB, ["RJ", "SP"], ["DESONERADO"])]);
  assert.equal(await prisma.budgetSettings.count({ where: { organizationId: ctx.orgB } }), 1, "one row, no P2002 out");
  await saveLastChoice(ctx.orgB, ["MG", "SP"], ["ONERADO", "DESONERADO"]);
  const { id } = await upload(ctx.orgB, ["MG"], ["ONERADO"]);
  const state = await getSinapiUploadState(ctx.orgB);
  assert.deepEqual([state.lastUfs, state.lastRegimes], [["MG", "SP"], ["ONERADO", "DESONERADO"]]);
  assert.equal(state.active?.id, id);
  assert.equal(state.active?.progress, null, "not started: the file is still being checked");
  await runSlice(ctx.orgB, id);
  assert.deepEqual((await getSinapiUploadState(ctx.orgB)).active?.progress, { step: 1, steps: 2, sheet: "ISD", row: 0 });
  await prisma.sinapiImport.updateMany({ where: { id }, data: { lastSliceAt: new Date(Date.now() - 3 * 3600_000) } });
  await expireAbandonedImports(ctx.orgB);
  const after = await getSinapiUploadState(ctx.orgB);
  assert.equal(after.active, null);
  assert.deepEqual(after.lastFailed?.error, { code: "abandoned" });
});

async function main() {
  try {
    const a = await prisma.organization.create({ data: { name: `SINAPI-DB-A-${stamp}`, slug: `sinapi-db-a-${stamp}` } });
    const b = await prisma.organization.create({ data: { name: `SINAPI-DB-B-${stamp}`, slug: `sinapi-db-b-${stamp}` } });
    ctx.orgA = a.id;
    ctx.orgB = b.id;
    for (const c of cases) {
      try {
        await c.fn();
      } catch (e) {
        console.error(`  ✗ ${c.name}`);
        throw e;
      }
      console.log(`  ✓ ${c.name}`);
    }
    console.log(`\n✅ SINAPI import (database): ${cases.length} checks passed.`);
  } finally {
    const orgs = [ctx.orgA, ctx.orgB].filter(Boolean);
    if (orgs.length) {
      const where = { organizationId: { in: orgs } };
      await prisma.sinapiPrice.deleteMany({ where });
      await prisma.sinapiTable.deleteMany({ where });
      await prisma.sinapiItem.deleteMany({ where });
      await prisma.sinapiRecipeLine.deleteMany({ where });
      await prisma.sinapiImport.deleteMany({ where });
      await prisma.budgetSettings.deleteMany({ where });
      await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
    }
    for (const ref of files) await deleteMedia(ref);
    for (const org of orgs) await rm(path.join(process.cwd(), ".media-private", "sinapi", org), { recursive: true, force: true });
  }
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    if (e instanceof Error && e.stack) console.error(e.stack);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
```

- [ ] **Step 2: rodar e ver falhar**

Run: `npm run check:orcamentos:db </dev/null`
Esperado: FAIL, `Cannot find module '@/lib/sinapi/bulk-insert'` (ou outro dos módulos novos).

- [ ] **Step 3: as três travas (`src/lib/sinapi/locks.ts`; D8)**

```ts
import "server-only";
import type { Prisma } from "@prisma/client";

/**
 * The three locks of the SINAPI import (plan D8). All are transaction locks (`pg_advisory_xact_lock`): they end with
 * the transaction that took them. Order, so nobody waits in a circle: slice (only tried, never waited) → month →
 * the import's row (the `updateMany` that claims it). The cleanup of a failed import and the deletion of a table take
 * only month → row. The upload takes only its own.
 */
type LockTx = Pick<Prisma.TransactionClient, "$queryRaw">;

/** One slice at a time in the whole server (spec 2026-12-08 §2), only to bound the memory of the process. */
export const SINAPI_SLICE_LOCK = "sinapi_slice";

/** True when this transaction got the slice lock; false means another slice is running ("aguarde"). */
export async function tryLockSinapiSlice(tx: LockTx): Promise<boolean> {
  const rows = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${SINAPI_SLICE_LOCK})) AS locked`;
  return rows[0]?.locked === true;
}

/** The company + month ("AAAA-MM"): every slice of an import of that month, the cleanup of a failed import and the
 *  deletion of a table take it, in the same transaction as their writes. */
export async function lockSinapiMonth(tx: LockTx, organizationId: string, month: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`sinapi_month:${organizationId}:${month}`}))`;
}

/** The company's uploads: "no import running" and the creation, one at a time (plan D3). */
export async function lockSinapiUpload(tx: LockTx, organizationId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`sinapi_upload:${organizationId}`}))`;
}
```

- [ ] **Step 4: a escrita em massa (`src/lib/sinapi/bulk-insert.ts`; D22 e as seis exigências)**

O único lugar com essas escritas. Não trocar o template marcado por `$executeRawUnsafe` nem montar SQL com
`Prisma.raw`: as matrizes vão como parâmetros.

```ts
import "server-only";
import { Prisma } from "@prisma/client";
import type { CatalogRow, PriceRow, RecipeLineRow } from "@/lib/sinapi/read";

/**
 * The only raw writes of the SINAPI import (plan D22; guia 03, "exceções de SQL cru"): the rows of the file go as
 * `INSERT ... SELECT FROM unnest(...)`, one array per column, not by `createMany`. Prisma 6.19.3 keeps its last 100
 * debug entries even with the log off, each with the whole query plan, and a `createMany` plan carries every row: 1,000
 * rows held about 150 MB (plan, "O achado de 11/12"). These statements keep nothing of the rows.
 *
 * The guarantees, each one proved by `npm run check:orcamentos:db`:
 * - `organizationId`, `importId` and `month` are scalar parameters of the SELECT, never a column of the arrays: no row
 *   can carry another company. The caller passes the company of the import it read through `tenantDb`.
 * - A price's table comes from a JOIN on `sinapi_tables` by company + import + state + regime, never an id from the
 *   caller.
 * - Every statement must write exactly the rows it was given (`SinapiWriteMismatch` otherwise): the JOIN never drops a
 *   row in silence, and the caller's transaction rolls the whole slice back.
 * - Decimals go as `numeric[]` from the reader's text (`toFixed`, plan D12), never through a float.
 * - Only tagged templates (`$executeRaw\`...\``): never `$executeRawUnsafe` nor `Prisma.raw` with data.
 */

/** Rows per statement. Each column is one array parameter, so Postgres's 65,535 parameters never limit it. */
export const SINAPI_INSERT_ROWS = 2000;

/** The company, import and month every row of the slice belongs to. */
export type SinapiWriteScope = { organizationId: string; importId: string; month: Date };

type RawTx = Pick<Prisma.TransactionClient, "$executeRaw">;

/** A statement wrote a different number of rows than it was given (a price whose table is gone). Not a file error:
 *  the slice fails and rolls back, and the import stays where it was. */
export class SinapiWriteMismatch extends Error {
  constructor(what: string, sent: number, written: number) {
    super(`SINAPI ${what}: ${written} rows written of ${sent}`);
    this.name = "SinapiWriteMismatch";
  }
}

/** A unique index refused a row. Through `$executeRaw`, Prisma reports it as P2010 with the driver's code. */
export function isDuplicateRow(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2010") return false;
  const meta = e.meta as { driverAdapterError?: { cause?: { originalCode?: unknown } } } | undefined;
  return meta?.driverAdapterError?.cause?.originalCode === "23505";
}

function chunks<T>(rows: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += SINAPI_INSERT_ROWS) out.push(rows.slice(i, i + SINAPI_INSERT_ROWS));
  return out;
}

function expectAll(what: string, sent: number, written: number) {
  if (written !== sent) throw new SinapiWriteMismatch(what, sent, written);
}

/** The month's catalog (`sinapi_items`). */
export async function insertSinapiItems(tx: RawTx, s: SinapiWriteScope, rows: readonly CatalogRow[]): Promise<void> {
  for (const part of chunks(rows)) {
    const written = await tx.$executeRaw`
      INSERT INTO "sinapi_items" ("id", "organizationId", "month", "kind", "code", "description", "unit", "group", "importId")
      SELECT gen_random_uuid()::text, ${s.organizationId}, ${s.month}::date, r.kind, r.code, r.description, r.unit, r.grp,
             ${s.importId}
      FROM unnest(${part.map((i) => i.kind)}::"SinapiItemKind"[], ${part.map((i) => i.code)}::text[],
                  ${part.map((i) => i.description)}::text[], ${part.map((i) => i.unit)}::text[],
                  ${part.map((i) => i.group)}::text[]) AS r(kind, code, description, unit, grp)`;
    expectAll("items", part.length, written);
  }
}

/** The prices (`sinapi_prices`), each one in the table of its state and regime of this import and company. */
export async function insertSinapiPrices(tx: RawTx, s: SinapiWriteScope, rows: readonly PriceRow[]): Promise<void> {
  for (const part of chunks(rows)) {
    const written = await tx.$executeRaw`
      INSERT INTO "sinapi_prices" ("id", "organizationId", "tableId", "kind", "code", "value")
      SELECT gen_random_uuid()::text, ${s.organizationId}, t."id", r.kind, r.code, r.value
      FROM unnest(${part.map((p) => p.uf)}::text[], ${part.map((p) => p.regime)}::"SinapiRegime"[],
                  ${part.map((p) => p.kind)}::"SinapiItemKind"[], ${part.map((p) => p.code)}::text[],
                  ${part.map((p) => p.value)}::numeric[]) AS r(uf, regime, kind, code, value)
      JOIN "sinapi_tables" t ON t."organizationId" = ${s.organizationId} AND t."importId" = ${s.importId}
                            AND t."uf" = r.uf AND t."regime" = r.regime`;
    expectAll("prices", part.length, written);
  }
}

/** The month's recipe (`sinapi_recipe_lines`). */
export async function insertSinapiRecipeLines(
  tx: RawTx,
  s: SinapiWriteScope,
  rows: readonly RecipeLineRow[],
): Promise<void> {
  for (const part of chunks(rows)) {
    const written = await tx.$executeRaw`
      INSERT INTO "sinapi_recipe_lines"
        ("id", "organizationId", "month", "compositionCode", "position", "kind", "itemCode", "coefficient", "importId")
      SELECT gen_random_uuid()::text, ${s.organizationId}, ${s.month}::date, r.comp, r.pos, r.kind, r.item, r.coef,
             ${s.importId}
      FROM unnest(${part.map((l) => l.compositionCode)}::text[], ${part.map((l) => l.position)}::int[],
                  ${part.map((l) => l.kind)}::"SinapiItemKind"[], ${part.map((l) => l.itemCode)}::text[],
                  ${part.map((l) => l.coefficient)}::numeric[]) AS r(comp, pos, kind, item, coef)`;
    expectAll("recipe lines", part.length, written);
  }
}
```

- [ ] **Step 5: a importação em fatias (`src/lib/sinapi/import.ts`; D2 a D10, D14, D20 e D21)**

```ts
import "server-only";
import type { Prisma, SinapiImportStatus } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { deleteMedia, readPrivateBytes } from "@/lib/storage/blob";
import {
  newCursor,
  pairsOf,
  parseCursor,
  parseSinapiError,
  progressOf,
  type SinapiPair,
  type SinapiProgress,
  type SinapiTablePair,
} from "@/lib/sinapi/cursor";
import {
  SinapiError,
  isSinapiUf,
  monthDate,
  monthKey,
  type SinapiErrorInfo,
  type SinapiRegimeName,
  type SinapiUf,
} from "@/lib/sinapi/layout";
import {
  insertSinapiItems,
  insertSinapiPrices,
  insertSinapiRecipeLines,
  isDuplicateRow,
  type SinapiWriteScope,
} from "@/lib/sinapi/bulk-insert";
import { lockSinapiMonth, lockSinapiUpload, tryLockSinapiSlice } from "@/lib/sinapi/locks";
import { readSlice, validateWorkbook, type KnownCodes, type SliceBatch } from "@/lib/sinapi/read";

/**
 * The SINAPI import in slices (spec 2026-12-08 §2; plan D3–D14). One call of `runSlice` = one slice, in one
 * transaction: the batches and the cursor are written together (D10), so a slice that fails leaves nothing behind
 * and the next one starts again from the saved cursor. The rows of the file (catalog, prices, recipe) go through
 * `bulk-insert.ts` (plan D22) and the stored recipe's counts through `$queryRaw`, both with the `organizationId` by
 * hand; every other query goes through `tenantDb`.
 */

/** A slice stops reading after this long, counted from the start of the call (download included; plan D7). The
 *  Hostinger proxy cuts a request at about 60 s. Confirmed by the measurement (scripts/measure-sinapi-slice.ts). */
export const SINAPI_SLICE_BUDGET_MS = 20_000;
/** An import with no slice for this long is abandoned (spec §2), checked when the screen opens and on upload. */
export const SINAPI_ABANDON_MS = 2 * 60 * 60 * 1000;
const SLICE_TX = { maxWait: 5_000, timeout: 50_000 } as const;
const CLEANUP_TX = { maxWait: 5_000, timeout: 45_000 } as const;
const ACTIVE: SinapiImportStatus[] = ["UPLOADED", "READING"];

export type SliceOutcome =
  | { status: "busy" }
  | { status: "not_found" }
  | { status: "reading"; progress: SinapiProgress | null }
  | { status: "ready"; skipped: SinapiPair[] }
  | { status: "failed"; error: SinapiErrorInfo };

/** For the checks and the measurement only; the app never passes them. */
export type SliceDeps = {
  /** Reads the uploaded file (default: readPrivateBytes). */
  readBytes?: (fileRef: string) => Promise<Buffer | null>;
  /** The slice's clock (default: SINAPI_SLICE_BUDGET_MS from the start of the call). */
  makeStop?: (startedAt: number) => () => boolean;
  /** "Now", for the abandonment (default: the clock). */
  now?: () => Date;
};

type SliceTx = Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw"> &
  Pick<TenantDb, "sinapiImport" | "sinapiItem" | "sinapiTable" | "sinapiPrice">;

/** The import changed under the slice (failed, finished or claimed by another call): roll back and report it as it is. */
class SliceGone extends Error {}

function budgetStop(startedAt: number): () => boolean {
  return () => Date.now() - startedAt >= SINAPI_SLICE_BUDGET_MS;
}

/**
 * The batch's rows, in the caller's transaction, by `bulk-insert.ts` (plan D22). Nothing skips duplicates: a repeated
 * row is a failed import, with the sheet and the rows of the batch (`duplicate_rows`, D9).
 */
async function writeBatch(tx: SliceTx, scope: SinapiWriteScope, b: SliceBatch) {
  try {
    await insertSinapiItems(tx, scope, b.items);
    await insertSinapiPrices(tx, scope, b.prices);
    await insertSinapiRecipeLines(tx, scope, b.lines);
  } catch (cause) {
    if (isDuplicateRow(cause)) {
      throw new SinapiError({ code: "duplicate_rows", sheet: b.sheet, row: b.fromRow, rowTo: b.toRow }, { cause });
    }
    throw cause;
  }
}

/** The month's catalog codes already written (by earlier slices of this import). */
async function loadKnown(tx: SliceTx, month: Date): Promise<KnownCodes> {
  const rows = await tx.sinapiItem.findMany({ where: { month }, select: { kind: true, code: true } });
  const known = { INPUT: new Set<string>(), COMPOSITION: new Set<string>() };
  for (const r of rows) known[r.kind].add(r.code);
  return known;
}

const NO_CODES: KnownCodes = { INPUT: new Set(), COMPOSITION: new Set() };

type ImportRow = {
  id: string;
  status: SinapiImportStatus;
  month: Date | null;
  ufs: string[];
  regimes: SinapiRegimeName[];
  fileRef: string | null;
  cursor: Prisma.JsonValue;
  createdById: string | null;
};

/** The first slice (plan D6): checks the whole file, takes the month, decides the pairs, the catalog and the
 *  "republished" case, creates the tables (not ready) and saves the cursor. No price yet. */
async function firstSlice(
  tx: SliceTx,
  organizationId: string,
  imp: ImportRow,
  readBytes: (ref: string) => Promise<Buffer | null>,
): Promise<SliceOutcome> {
  const bytes = imp.fileRef ? await readBytes(imp.fileRef) : null;
  if (!bytes) throw new SinapiError({ code: "file_missing" });
  const ufs = imp.ufs.filter(isSinapiUf);
  const check = await validateWorkbook(bytes, ufs, imp.regimes);
  const month = monthDate(check.month);

  await lockSinapiMonth(tx, organizationId, check.month);
  const running = await tx.sinapiImport.count({
    where: { id: { not: imp.id }, month, status: { in: ACTIVE } },
  });
  if (running > 0) throw new SinapiError({ code: "month_in_progress" });

  const existing = await tx.sinapiTable.findMany({ where: { month }, select: { uf: true, regime: true } });
  const taken = new Set(existing.map((t) => `${t.uf}:${t.regime}`));
  const chosen = pairsOf(ufs, imp.regimes);
  const skipped = chosen.filter((p) => taken.has(`${p.uf}:${p.regime}`));
  const fresh = chosen.filter((p) => !taken.has(`${p.uf}:${p.regime}`));
  if (fresh.length === 0) throw new SinapiError({ code: "nothing_new" });

  const catalog = (await tx.sinapiItem.count({ where: { month } })) === 0;
  if (!catalog) {
    const [stored] = await tx.$queryRaw<{ compositions: number; lines: number }[]>`
      SELECT COUNT(DISTINCT "compositionCode")::int AS compositions, COUNT(*)::int AS lines
      FROM "sinapi_recipe_lines"
      WHERE "organizationId" = ${organizationId} AND "month" = ${month}::date`;
    if (stored?.compositions !== check.recipe.compositions || stored?.lines !== check.recipe.lines) {
      throw new SinapiError({ code: "republished" });
    }
  }

  const pairs: SinapiTablePair[] = [];
  for (const p of fresh) {
    const t = await tx.sinapiTable.create({
      data: { organizationId, month, uf: p.uf, regime: p.regime, importId: imp.id, createdById: imp.createdById },
      select: { id: true },
    });
    pairs.push({ ...p, tableId: t.id });
  }
  const cursor = newCursor({ month: check.month, pairs, skipped, catalog });
  const moved = await tx.sinapiImport.updateMany({
    where: { id: imp.id, status: "UPLOADED" },
    data: { status: "READING", month, cursor, lastSliceAt: new Date() },
  });
  if (moved.count !== 1) throw new SliceGone();
  return { status: "reading", progress: progressOf(cursor) };
}

/** Any later slice: reads from the cursor until the budget ends; the last one counts each table and turns the tables
 *  and the import ready together. */
async function nextSlice(
  tx: SliceTx,
  organizationId: string,
  imp: ImportRow,
  deps: { readBytes: (ref: string) => Promise<Buffer | null>; stop: () => boolean },
): Promise<{ outcome: SliceOutcome; fileToDelete: string | null }> {
  const cursor = parseCursor(imp.cursor);
  if (!cursor || !imp.month) throw new Error(`SINAPI import ${imp.id}: unreadable cursor`);
  const month = imp.month;
  await lockSinapiMonth(tx, organizationId, cursor.month);
  // The claim: under the month lock, the import must still be running (a cleanup may have just failed it).
  const claim = await tx.sinapiImport.updateMany({
    where: { id: imp.id, status: "READING" },
    data: { lastSliceAt: new Date() },
  });
  if (claim.count !== 1) throw new SliceGone();

  const bytes = imp.fileRef ? await deps.readBytes(imp.fileRef) : null;
  if (!bytes) throw new SinapiError({ code: "file_missing" });
  const known = cursor.catalog ? await loadKnown(tx, month) : NO_CODES;
  const result = await readSlice({
    bytes,
    cursor,
    known,
    stop: deps.stop,
    sink: (b) => writeBatch(tx, { organizationId, importId: imp.id, month }, b),
  });

  // Every write below must hit its row (nothing goes missing in silence): a zero rolls the whole slice back. Under the
  // month lock and after the claim a zero cannot happen today; the check keeps it that way if that ever changes.
  if (!result.done) {
    const saved = await tx.sinapiImport.updateMany({
      where: { id: imp.id, status: "READING" },
      data: { cursor: result.cursor, lastSliceAt: new Date() },
    });
    if (saved.count !== 1) throw new SliceGone();
    return { outcome: { status: "reading", progress: progressOf(result.cursor) }, fileToDelete: null };
  }

  const tableIds = cursor.pairs.map((p) => p.tableId);
  const [byKind, noCost] = await Promise.all([
    tx.sinapiPrice.groupBy({ by: ["tableId", "kind"], where: { tableId: { in: tableIds } }, _count: { _all: true } }),
    tx.sinapiPrice.groupBy({
      by: ["tableId"],
      where: { tableId: { in: tableIds }, kind: "COMPOSITION", value: 0 },
      _count: { _all: true },
    }),
  ]);
  for (const id of tableIds) {
    const count = (kind: "INPUT" | "COMPOSITION") =>
      byKind.find((g) => g.tableId === id && g.kind === kind)?._count._all ?? 0;
    const table = await tx.sinapiTable.updateMany({
      where: { id, importId: imp.id },
      data: {
        ready: true,
        inputCount: count("INPUT"),
        compositionCount: count("COMPOSITION"),
        noCostCount: noCost.find((g) => g.tableId === id)?._count._all ?? 0,
      },
    });
    if (table.count !== 1) throw new SliceGone();
  }
  const done = await tx.sinapiImport.updateMany({
    where: { id: imp.id, status: "READING" },
    data: { status: "READY", cursor: result.cursor, fileRef: null, lastSliceAt: new Date() },
  });
  if (done.count !== 1) throw new SliceGone();
  return { outcome: { status: "ready", skipped: cursor.skipped }, fileToDelete: imp.fileRef };
}

/** What a call reports when the slice did not run: the import as it is now. */
async function currentOutcome(organizationId: string, importId: string): Promise<SliceOutcome> {
  const imp = await tenantDb(organizationId).sinapiImport.findFirst({
    where: { id: importId },
    select: { status: true, cursor: true, error: true },
  });
  if (!imp) return { status: "not_found" };
  if (imp.status === "READY") return { status: "ready", skipped: parseCursor(imp.cursor)?.skipped ?? [] };
  // failImport always writes a valid error; "abandoned" only covers a row edited by hand.
  if (imp.status === "FAILED") return { status: "failed", error: parseSinapiError(imp.error) ?? { code: "abandoned" } };
  return { status: "reading", progress: progressOf(parseCursor(imp.cursor)) };
}

/**
 * One slice of the import. "busy" when another slice holds the global lock (the screen waits and calls again). A
 * SinapiError (a cell out of format, a missing file, the abandonment...) fails the import and cleans it.
 */
export async function runSlice(organizationId: string, importId: string, deps: SliceDeps = {}): Promise<SliceOutcome> {
  const startedAt = Date.now();
  const now = deps.now ?? (() => new Date());
  const staleBefore = new Date(now().getTime() - SINAPI_ABANDON_MS);
  const readBytes = deps.readBytes ?? readPrivateBytes;
  const stop = (deps.makeStop ?? budgetStop)(startedAt);
  let fileToDelete: string | null = null;
  try {
    const outcome = await tenantDb(organizationId).$transaction(async (tx): Promise<SliceOutcome> => {
      if (!(await tryLockSinapiSlice(tx))) return { status: "busy" };
      const imp = await tx.sinapiImport.findFirst({
        where: { id: importId },
        select: {
          id: true,
          status: true,
          month: true,
          ufs: true,
          regimes: true,
          fileRef: true,
          cursor: true,
          createdById: true,
          lastSliceAt: true,
        },
      });
      if (!imp) return { status: "not_found" };
      if (!ACTIVE.includes(imp.status)) throw new SliceGone();
      if (imp.lastSliceAt < staleBefore) throw new SinapiError({ code: "abandoned" });
      if (imp.status === "UPLOADED") return firstSlice(tx, organizationId, imp, readBytes);
      const next = await nextSlice(tx, organizationId, imp, { readBytes, stop });
      fileToDelete = next.fileToDelete;
      return next.outcome;
    }, SLICE_TX);
    if (fileToDelete) await deleteMedia(fileToDelete);
    return outcome;
  } catch (e) {
    if (e instanceof SliceGone) return currentOutcome(organizationId, importId);
    if (e instanceof SinapiError) {
      if (e.info.code !== "abandoned") console.error("[sinapi] import failed", importId, e.info, e.cause ?? "");
      await failImport(organizationId, importId, e.info, e.info.code === "abandoned" ? { staleBefore } : {});
      return currentOutcome(organizationId, importId);
    }
    throw e;
  }
}

/**
 * Fails a running import and removes everything it wrote, by its `importId` (note b: only here): its tables (the
 * prices go in cascade), the catalog and the recipe it wrote, and the file. Under the month lock, so an import of
 * the same month that starts next sees the month without them. With `staleBefore`, only if no slice ran since then
 * (the abandonment never kills an import that just moved). True when this call failed it.
 */
export async function failImport(
  organizationId: string,
  importId: string,
  error: SinapiErrorInfo,
  opts: { staleBefore?: Date } = {},
): Promise<boolean> {
  const db = tenantDb(organizationId);
  const imp = await db.sinapiImport.findFirst({
    where: { id: importId, status: { in: ACTIVE } },
    select: { month: true, fileRef: true },
  });
  if (!imp) return false;
  const failed = await db.$transaction(async (tx) => {
    if (imp.month) await lockSinapiMonth(tx, organizationId, monthKey(imp.month));
    const moved = await tx.sinapiImport.updateMany({
      where: {
        id: importId,
        status: { in: ACTIVE },
        ...(opts.staleBefore ? { lastSliceAt: { lt: opts.staleBefore } } : {}),
      },
      data: { status: "FAILED", error, fileRef: null },
    });
    if (moved.count !== 1) return false;
    await tx.sinapiTable.deleteMany({ where: { importId } });
    await tx.sinapiItem.deleteMany({ where: { importId } });
    await tx.sinapiRecipeLine.deleteMany({ where: { importId } });
    return true;
  }, CLEANUP_TX);
  if (failed && imp.fileRef) await deleteMedia(imp.fileRef);
  return failed;
}

/** The abandonment without a cron (spec §2): called when the screen opens and before an upload. */
export async function expireAbandonedImports(organizationId: string, now: Date = new Date()): Promise<number> {
  const staleBefore = new Date(now.getTime() - SINAPI_ABANDON_MS);
  const stale = await tenantDb(organizationId).sinapiImport.findMany({
    where: { status: { in: ACTIVE }, lastSliceAt: { lt: staleBefore } },
    select: { id: true },
    take: 10,
  });
  let expired = 0;
  for (const s of stale) {
    if (await failImport(organizationId, s.id, { code: "abandoned" }, { staleBefore })) expired++;
  }
  return expired;
}

export async function hasActiveImport(organizationId: string): Promise<boolean> {
  return (await tenantDb(organizationId).sinapiImport.count({ where: { status: { in: ACTIVE } } })) > 0;
}

/** Creates the import of an uploaded file, unless one is already running in the company (plan D3): the check and the
 *  creation under the company's upload lock. */
export async function createImport(
  organizationId: string,
  input: { ufs: SinapiUf[]; regimes: SinapiRegimeName[]; fileRef: string; createdById: string },
): Promise<{ id: string } | "in_progress"> {
  return tenantDb(organizationId).$transaction(async (tx) => {
    await lockSinapiUpload(tx, organizationId);
    if ((await tx.sinapiImport.count({ where: { status: { in: ACTIVE } } })) > 0) return "in_progress";
    const created = await tx.sinapiImport.create({
      data: { organizationId, ufs: input.ufs, regimes: input.regimes, fileRef: input.fileRef, createdById: input.createdById },
      select: { id: true },
    });
    return { id: created.id };
  });
}
```

- [ ] **Step 6: apagar tabela e lembrar a escolha (`src/lib/sinapi/tables.ts`; notas a e b)**

```ts
import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { isUniqueViolation } from "@/lib/whatsapp-cloud/prisma-errors";
import { monthKey, type SinapiRegimeName, type SinapiUf } from "@/lib/sinapi/layout";
import { lockSinapiMonth } from "@/lib/sinapi/locks";

const DELETE_TX = { maxWait: 5_000, timeout: 45_000 } as const;

/**
 * Deletes a ready table (its prices go in cascade). Only when no table of the month is left, ready or not, the
 * month's catalog and recipe go too (spec §2; note b: never by the `importId` here, because the catalog of the month
 * was written by its first import and serves every table of the month). Under the month lock, the same one the
 * import's slices take, in the same transaction.
 */
export async function removeSinapiTable(organizationId: string, tableId: string): Promise<"deleted" | "not_found"> {
  const db = tenantDb(organizationId);
  const table = await db.sinapiTable.findFirst({ where: { id: tableId, ready: true }, select: { month: true } });
  if (!table) return "not_found";
  return db.$transaction(async (tx) => {
    await lockSinapiMonth(tx, organizationId, monthKey(table.month));
    const gone = await tx.sinapiTable.deleteMany({ where: { id: tableId, ready: true } });
    if (gone.count !== 1) return "not_found";
    if ((await tx.sinapiTable.count({ where: { month: table.month } })) === 0) {
      await tx.sinapiItem.deleteMany({ where: { month: table.month } });
      await tx.sinapiRecipeLine.deleteMany({ where: { month: table.month } });
    }
    return "deleted";
  }, DELETE_TX);
}

/**
 * Remembers the states and regimes of the last upload (`BudgetSettings`, one row per company). Without `upsert`
 * (guia 03; note a): `findFirst` + `updateMany` by id, or `create`; when two uploads create at once, the loser's
 * P2002 makes it go round once more and update the row the other created.
 */
export async function saveLastChoice(
  organizationId: string,
  ufs: readonly SinapiUf[],
  regimes: readonly SinapiRegimeName[],
): Promise<void> {
  const db = tenantDb(organizationId);
  const data = { lastUfs: [...ufs], lastRegimes: [...regimes] };
  for (let attempt = 0; ; attempt++) {
    const row = await db.budgetSettings.findFirst({ select: { id: true } });
    if (row) {
      await db.budgetSettings.updateMany({ where: { id: row.id }, data });
      return;
    }
    try {
      await db.budgetSettings.create({ data: { organizationId, ...data } });
      return;
    } catch (e) {
      if (!isUniqueViolation(e) || attempt > 0) throw e;
    }
  }
}
```

- [ ] **Step 7: o estado do painel de envio (`src/lib/queries/sinapi.ts`)**

Nos imports, depois de `import { memberNames } from "@/lib/queries/obras";`:

```ts
import { parseCursor, parseSinapiError, progressOf, type SinapiProgress } from "@/lib/sinapi/cursor";
import { isSinapiUf, type SinapiErrorInfo, type SinapiRegimeName, type SinapiUf } from "@/lib/sinapi/layout";
```

No fim do arquivo:

```ts

export type SinapiUploadState = {
  /** The last upload's choice (BudgetSettings), to come checked. */
  lastUfs: SinapiUf[];
  lastRegimes: SinapiRegimeName[];
  /** The import running in the company, if any (one at a time, plan D3). */
  active: { id: string; createdAt: Date; progress: SinapiProgress | null } | null;
  /** The newest import, when it failed: why. */
  lastFailed: { createdAt: Date; error: SinapiErrorInfo } | null;
};

/** What the upload panel shows. Call `expireAbandonedImports` first, so an abandoned import shows as failed. */
export async function getSinapiUploadState(organizationId: string): Promise<SinapiUploadState> {
  const db = tenantDb(organizationId);
  const [settings, active, newest] = await Promise.all([
    db.budgetSettings.findFirst({ select: { lastUfs: true, lastRegimes: true } }),
    db.sinapiImport.findFirst({
      where: { status: { in: ["UPLOADED", "READING"] } },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, cursor: true },
    }),
    db.sinapiImport.findFirst({ orderBy: { createdAt: "desc" }, select: { status: true, createdAt: true, error: true } }),
  ]);
  return {
    lastUfs: (settings?.lastUfs ?? []).filter(isSinapiUf),
    lastRegimes: settings?.lastRegimes ?? [],
    active: active
      ? { id: active.id, createdAt: active.createdAt, progress: progressOf(parseCursor(active.cursor)) }
      : null,
    lastFailed:
      newest?.status === "FAILED"
        ? { createdAt: newest.createdAt, error: parseSinapiError(newest.error) ?? { code: "abandoned" } }
        : null,
  };
}
```

- [ ] **Step 8: rodar e ver passar**

Run: `docker compose up -d postgres` (se não estiver de pé) e `npm run check:orcamentos:db </dev/null`
Esperado (uns 20 s): 17 linhas `✓` e, no fim, `✅ SINAPI import (database): 17 checks passed.` No stderr aparecem,
esperados, o `prisma:error` da gravação repetida (P2010, 23505, caso 10) e o P2002 do `budgetSettings.create` (caso
17): os dois são o caminho de erro que o caso prova. Depois, sem sobra:
`docker exec metodoai-db psql -U metodoai -d metodoai -tAc "select count(*) from organizations where slug like 'sinapi-db-%'"`
Esperado: `0`.

Rodar 3 vezes seguidas: as três verdes (a D18 tirou a falha intermitente do protótipo).

- [ ] **Step 9: mutações (cada uma tem de cair no caso indicado; desfazer depois de cada uma)**

| # | Mutação | Quem pega |
|---|---|---|
| B1 | `catalog` em todos os passos de insumo (`steps.push({ kind: "INPUT", ..., catalog })` em `cursor.ts`) | caso 1 (o cadastro gravado duas vezes) |
| B2 | a exclusão sem a trava do mês (tirar o `lockSinapiMonth` de `removeSinapiTable`) | caso 12, a exclusão que espera a fatia |
| B3 | `failImport` sem o corte de tempo (tirar a condição `lastSliceAt < staleBefore`) | caso 8, a abandonada |
| B4 | `failImport` sem apagar o cadastro (tirar `sinapiItem.deleteMany({ where: { importId } })`) | caso 9, a célula fora do formato |
| B5 | a exclusão apaga o cadastro com tabelas restantes (`if (true)` no teste da contagem) | caso 11 |
| B6 | sem a comparação do republicado (`if (false)`) | caso 4 |
| B7 | a fatia sem o teste de abandono (tirar o `throw` de `abandoned` quando `lastSliceAt < staleBefore`) | caso 8 |
| B8 | sem a trava global da fatia (`void tryLockSinapiSlice;`) | caso 7, "busy" |
| B9 | sem o teste de outra importação do mês (`void running;`) | caso 6 |
| B10 | a exclusão aceita tabela que não está pronta (tirar `ready: true` do `findFirst` e do `deleteMany`) | caso 12 |
| B11 | a repetida não vira `duplicate_rows` (`isDuplicateRow` sempre `false`) | caso 10 |
| B12 | descrição trocada com a unidade no `SELECT` do cadastro | caso 1 (coluna a coluna) |
| B13 | outra empresa nos preços (`${s.organizationId + "x"}` no `SELECT` dos preços) | caso 1 |
| B14 | posição da receita deslocada (`r.pos + 1`) | caso 1 (coluna a coluna) |
| B15 | sem a empresa no `JOIN` dos preços | caso 15: `SINAPI prices: 6 rows written of 3` |
| B16 | sem a empresa no `JOIN` **e** a contagem com `>=` | caso 15: "B's table got no price" |
| B17 | a contagem com `>=` sozinha | **passa: mutante equivalente** (abaixo) |
| B18 | sem a conferência da contagem (`void [what, sent, written]`) | caso 16: a fatia não lança |
| B19 | o coeficiente por `float8` (`Number(...)` e `::float8[]`) | caso 14: `123456789.123457` no lugar de `123456789.1234568` |
| B20 | o preço por `float8` | **passa: mutante equivalente** (abaixo) |
| B21 | outra empresa no `SELECT` do cadastro | caso 1 |
| B22 | outra empresa no `SELECT` da receita | caso 1 |
| B23 | o cursor gravado sem conferir a contagem (tirar o `if (saved.count !== 1)` da fatia que não acabou) | **passa: mutante equivalente** (abaixo) |
| B24 | a tabela marcada pronta sem conferir a contagem (tirar o `if (table.count !== 1)`) | **passa: mutante equivalente** (abaixo) |
| B25 | a importação em READY sem conferir a contagem (tirar o `if (done.count !== 1)`) | **passa: mutante equivalente** (abaixo) |

Os que passam, cada um numa linha: **B17** é equivalente porque, com a empresa no `JOIN`, o índice único
(empresa, mês, UF, regime) deixa uma tabela só por importação, UF e regime, e o `JOIN` nunca multiplica linha; por isso
o `>=` só entra junto com "sem a empresa no `JOIN`" (B16). **B20** é equivalente pela D12: depois do `toFixed(2)` e do
teto de 10^11, um preço tem no máximo 13 dígitos, e o `float8` guarda 15. **B23 a B25** são equivalentes porque a
contagem 0 é inalcançável: a fatia segura a trava do mês e acabou de reivindicar a importação em READING, e as tabelas
dela só saem pela exclusão (que toma a mesma trava e só pega tabela pronta) ou pela limpeza (que também toma a trava);
as conferências ficam pela regra da D10, sem caso no check.

Rodar cada uma com o arquivo restaurado entre elas (no protótipo, um script aplicava, rodava `check:orcamentos:db` e
restaurava). No fim, `git status --short` só com os arquivos da task.

- [ ] **Step 10: os guias 03 e 06**

`docs/guia/03-multi-tenancy.md`, a lista das exceções de SQL cru (exigência 5 da D22). Sai o item inteiro "**SQL cru numa
request de usuário:**" (da linha que começa com "- **SQL cru numa request de usuário:**" até a que termina em
"`src/` voltar a usar `'\D'`."). Entra, no mesmo lugar:

```markdown
- **SQL cru (`$queryRaw` e `$executeRaw`): a lista das exceções.** O `tenantDb` não intercepta SQL cru: cada
  consulta abaixo leva `"organizationId" = ${...}` escrito à mão. Sempre template marcado, nunca
  `$queryRawUnsafe`, `$executeRawUnsafe` ou `Prisma.raw` com dado. Fora desta lista, SQL cru só aparece nas travas de
  transação (`SELECT 1 ... FROM pg_advisory_xact_lock(...)`), que não leem nem gravam tabela. Quem criar uma
  exceção nova põe a linha aqui, com o porquê e o check que a prova. A lista em 11/12/2026:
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
  - **Fora do isolamento:** a busca de usuário por e-mail ([user-email.ts](../../src/lib/user-email.ts)) lê `users`,
    tabela global, sem `organizationId` (README §3.2).
```

No mesmo guia, no item das Tabelas SINAPI ("- As Tabelas SINAPI do módulo Orçamentos"), as linhas que hoje dizem:

```markdown
  `listSinapiTables` ([src/lib/queries/sinapi.ts](../../src/lib/queries/sinapi.ts)). As travas da importação e da
  exclusão (empresa + mês) e a da fatia (global, só para limitar a memória) chegam com o envio, no 7b-2. Prova:
  caso 28 do `check:isolation`.
```

passam a:

```markdown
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
```

`docs/guia/06-antes-de-commitar.md`, depois do parágrafo do `check:datas-brasilia:db` (o que termina em "Rode sempre
que mexer num período do CRM ou num mês do Financeiro."), este parágrafo novo:

```markdown
`npm run check:orcamentos:db` testa no Postgres local a importação do SINAPI em fatias
([scripts/check-orcamentos-db.ts](../../scripts/check-orcamentos-db.ts)), sobre o mesmo xlsx sintético do
`check:orcamentos`:
- a importação de dois estados nos dois regimes em muitas fatias, com o cadastro e a receita gravados comparados coluna
  a coluna; a segunda importação do mês, que mantém o par que já existe e não regrava o cadastro; nada novo; o mês
  republicado; o arquivo sumido;
- as travas: uma importação por empresa, duas do mesmo mês, a fatia global ocupada ("aguarde") e a exclusão que espera
  a fatia do mesmo mês;
- a abandonada depois de 2 h (na conferência da tela e na própria fatia), a célula fora do formato e o código repetido
  entre fatias, cada um apagando tudo da importação;
- apagar tabela: o cadastro do mês fica enquanto sobrar tabela, e a tabela de uma importação em andamento nunca é
  apagada;
- a escrita em massa (`bulk-insert.ts`, guia 03): os decimais de borda (2,675 e um coeficiente de 17 dígitos) iguais
  aos do `createMany`; a tabela de outra empresa com a mesma importação, UF e regime, que não recebe preço; e a tabela
  sumida entre fatias, em que a fatia falha e volta atrás inteira;
- a isolação: a empresa B não roda, não apaga nem vê a importação e as tabelas de A;
- o estado do painel de envio e a última escolha (duas gravações ao mesmo tempo, uma linha só).

Cada caso foi conferido com uma mutação que o quebra (a tabela do plano do 7b-2, Task 2). Cria as empresas
`SINAPI-DB-A/B-<carimbo>` e as apaga, com os arquivos em `.media-private/sinapi/<empresa>/`, mesmo quando falha; se você
matar o script no meio, apague à mão as organizações cujo `slug` começa com `sinapi-db-` (antes, as linhas `sinapi_*` e
`budget_settings` delas) e essas pastas. Além do `assertLocalDatabase` e do `assertLocalRedis`, chama
`assertLocalStorage` (mesmo arquivo), que recusa rodar com o armazenamento de arquivos de fora configurado. Roda só na
sua máquina, não no CI. Rode sempre que mexer em `src/lib/sinapi/` ou em `src/lib/queries/sinapi.ts`.
```

No parágrafo "**Os programas que gravam dados de teste ou de demonstração no banco só rodam contra um Postgres
local.**", nada muda: o `check:orcamentos:db` já está no "os `check:*:db`".

- [ ] **Step 11: validar e commitar**

Run: `bash $S/cinco.sh </dev/null && npm run check:obras </dev/null && npm run check:page-guards </dev/null && npm run check:painel </dev/null && npm run check:orcamentos </dev/null && npm run check:orcamentos:db </dev/null`
Esperado: tudo verde; o `check:isolation` com o caso 28 (as tabelas SINAPI do 7b-1) passando.

```bash
git add src/lib/sinapi/locks.ts src/lib/sinapi/bulk-insert.ts src/lib/sinapi/import.ts src/lib/sinapi/tables.ts \
  src/lib/queries/sinapi.ts scripts/lib/local-db.ts scripts/check-orcamentos-db.ts package.json \
  docs/guia/03-multi-tenancy.md docs/guia/06-antes-de-commitar.md
git commit -F - <<'MSG'
[Orçamentos] - Importa o SINAPI em fatias, com travas, escrita em massa e check local

O que muda:
- src/lib/sinapi/locks.ts: as três travas de transação (a global da fatia, a do mês e a do envio);
- src/lib/sinapi/bulk-insert.ts: o cadastro, os preços e a receita por INSERT ... SELECT FROM unnest, com a empresa, a
  importação e o mês escalares, o preço achando a tabela por JOIN e a contagem conferida em todo comando;
- src/lib/sinapi/import.ts: criar a importação, rodar uma fatia (lotes e cursor na mesma transação), falhar e limpar
  pelo importId, expirar a abandonada sem cron;
- src/lib/sinapi/tables.ts: apagar tabela (o cadastro do mês só com a última) e lembrar a última escolha;
- getSinapiUploadState para o painel de envio;
- check:orcamentos:db (17 casos), só local, com assertLocalStorage;
- guia 03: a lista de todas as exceções de SQL cru; guia 06: o check.

Por quê: spec 2026-12-08 §2. O createMany prendia a memória: o Prisma 6.19.3 guarda as últimas 100 entradas do log de
depuração, cada uma com o plano inteiro da consulta (o achado de 11/12, no plano).

Prova: check:orcamentos:db verde 3 vezes seguidas; as mutações da tabela da Task 2, cada uma pega pelo caso certo.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
MSG
```

---

### Task 3: a entrada — a rota de envio (guia 05) e as actions da fatia e da exclusão

**Files:**
- Create: `src/lib/sinapi/upload.ts`, `src/app/api/sinapi/imports/route.ts`, `src/app/actions/sinapi.ts`
- Modify: `scripts/check-orcamentos.ts` (o caso 17, do envio), `docs/guia/05-rotas-e-jobs.md` (o parágrafo da rota)

**Interfaces:**
- Consumes (Tasks 1 e 2): `SINAPI_MAX_BYTES`, `XLSX_MIME`, `isSinapiUf`, `isSinapiRegime`, `SINAPI_UFS`,
  `SINAPI_REGIMES` (`layout.ts`); `streamOrderParts` (`zip-order.ts`); `createImport`, `expireAbandonedImports`,
  `hasActiveImport`, `runSlice`, `SliceOutcome` (`import.ts`); `removeSinapiTable`, `saveLastChoice` (`tables.ts`). Do
  repositório: `getOrgContext`, `hasRole` (`src/lib/tenant.ts`), `canUseScreen` (`src/lib/access.ts`),
  `declaredTooLarge` (`src/lib/http/upload-size.ts`), `putPrivate`, `deleteMedia` (`src/lib/storage/blob.ts`).
- Produces (a Task 4 usa exatamente estes nomes):
  - `upload.ts`: `acceptedSinapiType({ type, name })`, `markedUfs(values)`, `markedRegimes(values)`.
  - a rota `POST /api/sinapi/imports` (`multipart/form-data` com `file`, `uf` repetido e `regime` repetido) →
    `{ ok: true, importId }` ou `{ ok: false, error }`, com `SinapiUploadError` =
    `"forbidden" | "in_progress" | "size" | "invalid" | "type" | "not_xlsx" | "unknown"` (401 sem sessão, em texto).
  - `actions/sinapi.ts`: `runSinapiSlice(importId): Promise<SinapiSliceResult>` (`SliceOutcome` ou
    `{ status: "unauthorized" | "forbidden" | "unknown" }`) e `deleteSinapiTable(tableId): Promise<SinapiDeleteResult>`
    (`{ ok: true }` ou `{ ok: false, error: "unauthorized" | "forbidden" | "not_found" | "unknown" }`).

- [ ] **Step 1: o caso do envio no check (vermelho)**

Em `scripts/check-orcamentos.ts`:
- no comentário do topo, a linha `* and the slices over a synthetic workbook in the Caixa's layout (read.ts,
  scripts/lib/sinapi-fixture.ts).` passa a:

```ts
 * and the slices over a synthetic workbook in the Caixa's layout (read.ts, scripts/lib/sinapi-fixture.ts), and the
 * pure parts of the upload (upload.ts).
```

- no import de `../src/lib/sinapi/layout`, depois de `SinapiError,`, a linha `  XLSX_MIME,`;
- depois do import de `../src/lib/sinapi/read`:

```ts
import { acceptedSinapiType, markedRegimes, markedUfs } from "../src/lib/sinapi/upload";
```

- no fim da lista `cases`, depois do caso "cursor and error: the round trip through JSON; anything else is refused;
  progress":

```ts
  {
    name: "upload: the declared type, and the states and regimes marked (known, canonical order, no repeats)",
    fn: () => {
      assert.equal(acceptedSinapiType({ type: XLSX_MIME, name: "tabela.bin" }), true);
      assert.equal(acceptedSinapiType({ type: "", name: "SINAPI_2026_10.XLSX" }), true);
      assert.equal(acceptedSinapiType({ type: "application/octet-stream", name: "a.xlsx" }), true);
      assert.equal(acceptedSinapiType({ type: "application/octet-stream", name: "a.xls" }), false);
      assert.equal(acceptedSinapiType({ type: "", name: "a.xlsx.exe" }), false);
      assert.equal(acceptedSinapiType({ type: "application/vnd.ms-excel", name: "a.xlsx" }), false);
      assert.equal(acceptedSinapiType({ type: "text/html", name: "a.xlsx" }), false);
      assert.deepEqual(markedUfs(["SP", "AC", "SP"]), ["AC", "SP"]);
      assert.equal(markedUfs([]), null);
      assert.equal(markedUfs(["SP", "XX"]), null);
      assert.equal(markedUfs(["sp"]), null);
      assert.deepEqual(markedRegimes(["DESONERADO", "ONERADO"]), ["ONERADO", "DESONERADO"]);
      assert.equal(markedRegimes(["ONERADO", "OUTRO"]), null);
      assert.equal(markedRegimes([]), null);
    },
  },
```

- [ ] **Step 2: rodar e ver falhar**

Run: `npm run check:orcamentos </dev/null`
Esperado: FAIL, `Cannot find module '../src/lib/sinapi/upload'`.

- [ ] **Step 3: as partes puras do envio (`src/lib/sinapi/upload.ts`; D16)**

```ts
import { SINAPI_REGIMES, SINAPI_UFS, XLSX_MIME, isSinapiRegime, isSinapiUf } from "@/lib/sinapi/layout";
import type { SinapiRegimeName, SinapiUf } from "@/lib/sinapi/layout";

/**
 * The parts of the SINAPI upload that do not need the request (src/app/api/sinapi/imports/route.ts), so that
 * check:orcamentos tests them. Pure.
 */

/** The declared type (plan D16): the xlsx type, or none / octet-stream with a name ending in .xlsx. The real proof is
 *  the zip itself (`streamOrderParts`), checked after. */
export function acceptedSinapiType(file: { type: string; name: string }): boolean {
  if (file.type === XLSX_MIME) return true;
  return (file.type === "" || file.type === "application/octet-stream") && /\.xlsx$/i.test(file.name);
}

/** What the form marked: at least one, every value known, in the canonical order, without repeats; null otherwise. */
function marked<T extends string>(values: readonly unknown[], all: readonly T[], known: (v: unknown) => v is T): T[] | null {
  if (values.length === 0 || values.some((v) => !known(v))) return null;
  const set = new Set(values);
  return all.filter((v) => set.has(v));
}

export function markedUfs(values: readonly unknown[]): SinapiUf[] | null {
  return marked(values, SINAPI_UFS, isSinapiUf);
}

export function markedRegimes(values: readonly unknown[]): SinapiRegimeName[] | null {
  return marked(values, SINAPI_REGIMES, isSinapiRegime);
}
```

- [ ] **Step 4: rodar e ver passar**

Run: `npm run check:orcamentos </dev/null`
Esperado: 17 linhas `✓` e `✅ Orçamentos (leitura do SINAPI): 17 checks passed, tmp.file never reached by the reader.`

Mutações (cada uma derruba o caso 17; desfazer depois de cada uma):

| # | Mutação em `src/lib/sinapi/upload.ts` | Quem pega |
|---|---|---|
| U1 | o nome `.xlsx` não conferido (`&& true` no lugar do teste do nome) | caso 17 (`octet-stream` com `a.xls`) |
| U2 | valor desconhecido aceito (tirar o `values.some((v) => !known(v))`) | caso 17 (`["SP", "XX"]`) |
| U3 | os valores na ordem recebida (`[...set]` no lugar de `all.filter((v) => set.has(v))`) | caso 17 (a ordem canônica) |

- [ ] **Step 5: a rota de envio (`src/app/api/sinapi/imports/route.ts`)**

Pelo guia 05 ("Rota chamada pelo usuário logado" e o checklist), nesta ordem, como as primeiras linhas do handler:
`getOrgContext()` (401 em texto, como as outras rotas); a tela `sinapi` com o módulo (`canUseScreen`) e o papel
OWNER/ADMIN (403); a abandonada expira e uma importação em andamento recusa (409) **antes de ler o corpo**;
`declaredTooLarge(req, 30 MB)` antes do `formData()` e `file.size` de novo depois (o `Content-Length` pode faltar ou
mentir); os estados e os regimes marcados; o tipo declarado (D16); "PK" e as regras do zip pelo diretório central
(`streamOrderParts`, D1). Só então `putPrivate` (arquivo privado: nunca vai para uma URL pública, por isso não é o
`putMedia`) e a importação, sob a trava do envio; se a linha não for criada, o arquivo guardado é apagado. A rota
não busca endereço de fora (sem `safeFetch`) e não monta caminho com pedaço da URL (a chave do arquivo é
`sinapi/<empresa>/<uuid>.xlsx`).

```ts
import { randomUUID } from "crypto";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { declaredTooLarge } from "@/lib/http/upload-size";
import { deleteMedia, putPrivate } from "@/lib/storage/blob";
import { SINAPI_MAX_BYTES, XLSX_MIME } from "@/lib/sinapi/layout";
import { acceptedSinapiType, markedRegimes, markedUfs } from "@/lib/sinapi/upload";
import { streamOrderParts } from "@/lib/sinapi/zip-order";
import { createImport, expireAbandonedImports, hasActiveImport } from "@/lib/sinapi/import";
import { saveLastChoice } from "@/lib/sinapi/tables";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type SinapiUploadError = "forbidden" | "in_progress" | "size" | "invalid" | "type" | "not_xlsx" | "unknown";

const fail = (error: SinapiUploadError, status: number) => Response.json({ ok: false, error }, { status });

/**
 * The upload of the Caixa's monthly SINAPI file (spec 2026-12-08 §2; guide 05, "Rota chamada pelo usuário logado").
 * Only creates the import: the reading happens in slices, one per call of the `runSinapiSlice` action. In order:
 * session (401); the `sinapi` screen with its module, then OWNER/ADMIN (403); the abandoned imports expire and one
 * still running refuses (409, plan D3) before the body is read; the declared size, then the real one (30 MB); the
 * marked states and regimes; the declared type; "PK" and the zip's rules (plan D1); then `putPrivate` and the import
 * row, under the company's upload lock. If the row is not created, the stored file is removed.
 */
export async function POST(req: Request) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "sinapi") || !hasRole(ctx.role, "ADMIN")) return fail("forbidden", 403);

  await expireAbandonedImports(ctx.organizationId);
  if (await hasActiveImport(ctx.organizationId)) return fail("in_progress", 409);

  // Refused by the declared size before the body is read into memory (src/lib/http/upload-size.ts).
  if (declaredTooLarge(req, SINAPI_MAX_BYTES)) return fail("size", 400);
  let form: FormData | null = null;
  try {
    form = await req.formData();
  } catch {
    /* malformed body: answered as invalid below */
  }
  const file = form?.get("file");
  if (!form || !(file instanceof File)) return fail("invalid", 400);
  if (file.size > SINAPI_MAX_BYTES) return fail("size", 400);
  const ufs = markedUfs(form.getAll("uf"));
  const regimes = markedRegimes(form.getAll("regime"));
  if (!ufs || !regimes) return fail("invalid", 400);
  if (!acceptedSinapiType(file)) return fail("type", 400);

  const bytes = Buffer.from(await file.arrayBuffer());
  if (!streamOrderParts(bytes)) return fail("not_xlsx", 400);

  let fileRef: string | null = null;
  try {
    fileRef = (await putPrivate(`sinapi/${ctx.organizationId}/${randomUUID()}.xlsx`, bytes, XLSX_MIME)).ref;
    const created = await createImport(ctx.organizationId, { ufs, regimes, fileRef, createdById: ctx.userId });
    if (created === "in_progress") {
      await deleteMedia(fileRef);
      return fail("in_progress", 409);
    }
    // Only a convenience for the next upload: it never fails the upload.
    await saveLastChoice(ctx.organizationId, ufs, regimes).catch((e: unknown) => {
      console.error("[sinapi] last choice not saved", e);
    });
    return Response.json({ ok: true, importId: created.id });
  } catch (error) {
    // The row failed after the file was stored: remove the file so it is not left orphaned in storage.
    if (fileRef) await deleteMedia(fileRef);
    console.error("[sinapi] upload failed", error);
    return fail("unknown", 500);
  }
}
```

- [ ] **Step 6: as actions (`src/app/actions/sinapi.ts`)**

A mesma checagem da rota (a tela, depois o papel), como o guia 05 pede para rota e action de uma mesma tela. Um erro
que não é da importação (por exemplo, o `SinapiWriteMismatch` da D22) vira `unknown`, com o log no servidor.

```ts
"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { runSlice, type SliceOutcome } from "@/lib/sinapi/import";
import { removeSinapiTable } from "@/lib/sinapi/tables";

export type SinapiSliceResult = SliceOutcome | { status: "unauthorized" | "forbidden" | "unknown" };
export type SinapiDeleteResult =
  | { ok: true }
  | { ok: false; error: "unauthorized" | "forbidden" | "not_found" | "unknown" };

/** Screen first (guide 04), then the role: uploading, continuing and deleting are OWNER/ADMIN (spec §2). */
async function adminContext() {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "sinapi")) return { error: "unauthorized" as const };
  if (!hasRole(ctx.role, "ADMIN")) return { error: "forbidden" as const };
  return { ctx };
}

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;

/** One slice of the company's import (`runSlice`, plan D7): the screen calls again while it says "reading" or
 *  "busy". An id of another company is "not_found" (tenantDb). */
export async function runSinapiSlice(importId: string): Promise<SinapiSliceResult> {
  const gate = await adminContext();
  if (!gate.ctx) return { status: gate.error };
  if (!isId(importId)) return { status: "not_found" };
  try {
    const outcome = await runSlice(gate.ctx.organizationId, importId);
    if (outcome.status === "ready" || outcome.status === "failed") revalidatePath("/app/sinapi");
    return outcome;
  } catch (error) {
    console.error("[sinapi] slice failed", importId, error);
    return { status: "unknown" };
  }
}

/** Deletes a ready table (spec §2; plan note b): its prices go with it, and the month's catalog and recipe when it was
 *  the month's last table. */
export async function deleteSinapiTable(tableId: string): Promise<SinapiDeleteResult> {
  const gate = await adminContext();
  if (!gate.ctx) return { ok: false, error: gate.error };
  if (!isId(tableId)) return { ok: false, error: "not_found" };
  try {
    const r = await removeSinapiTable(gate.ctx.organizationId, tableId);
    if (r === "not_found") return { ok: false, error: "not_found" };
    revalidatePath("/app/sinapi");
    return { ok: true };
  } catch (error) {
    console.error("[sinapi] delete failed", tableId, error);
    return { ok: false, error: "unknown" };
  }
}
```

- [ ] **Step 7: o guia 05**

`docs/guia/05-rotas-e-jobs.md`, um parágrafo novo depois do das fotos (o que termina em "data do aparelho, chave do
arquivo e contagem do mês)."):

```markdown
O arquivo do SINAPI tem rota própria, `POST /api/sinapi/imports`
([src/app/api/sinapi/imports/route.ts](../../src/app/api/sinapi/imports/route.ts)), que só cria a importação; a
leitura anda em fatias, uma por chamada da action `runSinapiSlice`
([src/app/actions/sinapi.ts](../../src/app/actions/sinapi.ts)). A rota confere a tela `sinapi` com o módulo e o papel
OWNER/ADMIN (403 `forbidden`); expira a importação parada há 2 h e recusa com 409 `in_progress` se ainda houver uma
em andamento na empresa, **antes** de ler o corpo; depois, `declaredTooLarge` e `file.size` com 30 MB; os estados e
os regimes marcados (400 `invalid`); o tipo declarado (o do xlsx, ou vazio ou `application/octet-stream` com o nome
terminando em `.xlsx`; 400 `type`); e o próprio zip, pelo diretório central (`streamOrderParts`, 400 `not_xlsx`),
tudo antes do `putPrivate`. A importação é criada sob a trava `sinapi_upload:<empresa>`; se outra entrou no meio, ou
se a linha falhar, o arquivo guardado é apagado. A fatia lê o arquivo com `readPrivateBytes` e o apaga no fim, com
sucesso ou erro.
```

- [ ] **Step 8: validar e commitar**

Run: `bash $S/cinco.sh </dev/null && npm run check:obras </dev/null && npm run check:page-guards </dev/null && npm run check:painel </dev/null && npm run check:orcamentos </dev/null && npm run check:orcamentos:db </dev/null`
Esperado: tudo verde.

```bash
git add src/lib/sinapi/upload.ts src/app/api/sinapi/imports/route.ts src/app/actions/sinapi.ts \
  scripts/check-orcamentos.ts docs/guia/05-rotas-e-jobs.md
git commit -F - <<'MSG'
[Orçamentos] - Recebe o arquivo do SINAPI pela rota e roda as fatias por action

O que muda:
- POST /api/sinapi/imports: sessão, tela sinapi com o módulo e OWNER/ADMIN; a abandonada expira e uma em andamento
  recusa antes de ler o corpo; 30 MB pelo tamanho declarado e pelo real; estados, regimes, tipo e o zip conferidos
  antes do putPrivate; o arquivo apagado se a importação não for criada;
- runSinapiSlice e deleteSinapiTable, com a mesma checagem da rota;
- src/lib/sinapi/upload.ts: o tipo declarado e os estados e regimes marcados, testados no check:orcamentos (17 casos);
- guia 05.

Por quê: spec 2026-12-08 §2 ("Como sobe"); guia 05 para rota nova que recebe arquivo.

Prova: check:orcamentos com o caso do envio e três mutações pegas; check:orcamentos:db verde.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
MSG
```

---

### Task 4: a tela — o painel de envio com o laço das fatias, o botão de apagar e as 52 chaves

**Files:**
- Create: `src/components/sinapi/sinapi-upload.tsx`, `src/components/sinapi/delete-table-button.tsx`
- Modify: `src/app/[locale]/app/sinapi/page.tsx`, `src/messages/pt.json`, `src/messages/en.json`, `CLAUDE.md` (4418 →
  4470), `docs/guia/04-modulos-e-permissoes.md` (quem sobe, continua e apaga)

**Interfaces:**
- Consumes (Tasks 1 a 3): `SINAPI_UFS`, `SINAPI_REGIMES`, `SINAPI_MAX_BYTES`, `SinapiErrorInfo` (`layout.ts`, que o
  cliente pode importar: não importa `@prisma/client`); `SinapiProgress` (`cursor.ts`, só o tipo); a rota
  `POST /api/sinapi/imports`; `runSinapiSlice` e `deleteSinapiTable` (`actions/sinapi.ts`); `getSinapiUploadState`,
  `listSinapiTables`, `SINAPI_TABLE_LIST_MAX` (`queries/sinapi.ts`); `expireAbandonedImports` (`import.ts`).
- Produces: `SinapiUpload` (props `{ lastUfs, lastRegimes, active, lastFailed }`) e `DeleteTableButton` (props
  `{ id, label }`). Nada depois usa.

- [ ] **Step 1: o botão de apagar (`src/components/sinapi/delete-table-button.tsx`)**

Confirmação com o nome da tabela e o aviso de que a última do mês leva o cadastro e a receita (nota b).

```tsx
"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import { useConfirm } from "@/components/ui/confirm";
import { useNotify } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "@/i18n/navigation";
import { deleteSinapiTable } from "@/app/actions/sinapi";

/** Deletes one ready table (OWNER/ADMIN; spec §2). `label` is the table as the list shows it ("SP · 10/2026 · Onerado"). */
export function DeleteTableButton({ id, label }: { id: string; label: string }) {
  const t = useTranslations("sinapi.delete");
  const confirm = useConfirm();
  const notify = useNotify();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function onDelete() {
    if (!(await confirm({ description: t("confirm", { table: label }), confirmLabel: t("label"), variant: "danger" }))) {
      return;
    }
    setError(null);
    start(async () => {
      const r = await deleteSinapiTable(id);
      if (r.ok) {
        notify("deleted");
        router.refresh();
      } else setError(t(`error.${r.error === "unauthorized" ? "forbidden" : r.error}`));
    });
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => void onDelete()}
        disabled={pending}
        title={t("label")}
        aria-label={`${t("label")}: ${label}`}
        className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-red-600 disabled:opacity-50"
      >
        {pending ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}
      </button>
      {error ? (
        <span role="alert" className="text-xs text-red-500">
          {error}
        </span>
      ) : null}
    </span>
  );
}
```

- [ ] **Step 2: o painel de envio (`src/components/sinapi/sinapi-upload.tsx`)**

O laço das fatias (D7 e D15): chama `runSinapiSlice` enquanto a resposta for `reading`; com `busy`, espera alguns
segundos e tenta de novo; `ready`, `failed` e os erros param o laço. Uma importação em andamento aparece com o botão
"Continuar", sem continuar sozinha ao abrir a tela (D15). O tamanho é conferido antes de enviar, para não subir 30 MB à
toa; a rota confere de novo.

```tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Upload, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "@/i18n/navigation";
import { runSinapiSlice } from "@/app/actions/sinapi";
import type { SinapiPair, SinapiProgress } from "@/lib/sinapi/cursor";
import {
  SINAPI_MAX_BYTES,
  SINAPI_REGIMES,
  SINAPI_UFS,
  columnLetter,
  type SinapiErrorInfo,
  type SinapiRegimeName,
  type SinapiUf,
} from "@/lib/sinapi/layout";

/** How long the screen waits before asking again when another slice holds the server (spec §2, "aguarde"). */
const BUSY_RETRY_MS = 4_000;
const UPLOAD_ERRORS = new Set(["forbidden", "in_progress", "size", "invalid", "type", "unknown"]);

type Phase =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "running"; importId: string; progress: SinapiProgress | null; waiting: boolean }
  | { kind: "stalled"; importId: string }
  | { kind: "done"; skipped: SinapiPair[] };

/** `at` comes formatted by the page (the server), so the server's render and the browser's never differ. */
type Props = {
  lastUfs: SinapiUf[];
  lastRegimes: SinapiRegimeName[];
  active: { id: string; at: string; progress: SinapiProgress | null } | null;
  lastFailed: { at: string; error: SinapiErrorInfo } | null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The upload panel of "Tabelas SINAPI" (OWNER/ADMIN; spec §2): the file, the states and the regimes; then the slices,
 * one call after the other, with the progress. Only one import per company (plan D3): while one runs, the panel shows
 * it with "Continuar" instead of the form (plan D15, it never continues by itself).
 */
export function SinapiUpload({ lastUfs, lastRegimes, active, lastFailed }: Props) {
  const t = useTranslations("sinapi");
  const router = useRouter();
  const alive = useRef(true);
  const [file, setFile] = useState<File | null>(null);
  const [ufs, setUfs] = useState<Set<SinapiUf>>(() => new Set(lastUfs));
  const [regimes, setRegimes] = useState<Set<SinapiRegimeName>>(() => new Set(lastRegimes));
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function failText(e: SinapiErrorInfo): string {
    return t(`upload.fail.${e.code}`, {
      sheet: e.sheet ?? "",
      row: e.row ?? 0,
      rowTo: e.rowTo ?? 0,
      column: e.column ? columnLetter(e.column) : "",
      uf: e.uf ?? "",
    });
  }

  async function drive(importId: string, progress: SinapiProgress | null) {
    setError(null);
    setPhase({ kind: "running", importId, progress, waiting: false });
    while (alive.current) {
      const r = await runSinapiSlice(importId);
      if (!alive.current) return;
      if (r.status === "reading") {
        setPhase({ kind: "running", importId, progress: r.progress, waiting: false });
      } else if (r.status === "busy") {
        setPhase((p) => (p.kind === "running" ? { ...p, waiting: true } : p));
        await sleep(BUSY_RETRY_MS);
      } else if (r.status === "ready") {
        setPhase({ kind: "done", skipped: r.skipped });
        router.refresh();
        return;
      } else if (r.status === "failed") {
        setPhase({ kind: "idle" });
        setError(failText(r.error));
        router.refresh();
        return;
      } else if (r.status === "unknown") {
        setPhase({ kind: "stalled", importId });
        return;
      } else {
        setPhase({ kind: "idle" });
        setError(t(r.status === "not_found" ? "upload.error.not_found" : "upload.error.forbidden"));
        return;
      }
    }
  }

  async function send() {
    setError(null);
    if (!file) return setError(t("upload.pick.file"));
    if (ufs.size === 0) return setError(t("upload.pick.uf"));
    if (regimes.size === 0) return setError(t("upload.pick.regime"));
    if (file.size > SINAPI_MAX_BYTES) return setError(t("upload.error.size"));
    setPhase({ kind: "sending" });
    try {
      const fd = new FormData();
      fd.set("file", file);
      for (const uf of SINAPI_UFS) if (ufs.has(uf)) fd.append("uf", uf);
      for (const regime of SINAPI_REGIMES) if (regimes.has(regime)) fd.append("regime", regime);
      const res = await fetch("/api/sinapi/imports", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; importId?: string; error?: string };
      if (res.ok && data.ok && data.importId) return void (await drive(data.importId, null));
      setPhase({ kind: "idle" });
      if (data.error === "not_xlsx") setError(t("upload.fail.not_xlsx"));
      else setError(t(`upload.error.${data.error && UPLOAD_ERRORS.has(data.error) ? data.error : "unknown"}`));
    } catch {
      setPhase({ kind: "idle" });
      setError(t("upload.error.unknown"));
    }
  }

  const toggle = <T,>(set: Set<T>, v: T) => {
    const next = new Set(set);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    return next;
  };

  const errorLine = error ? (
    <p role="alert" className="text-sm text-red-500">
      {error}
    </p>
  ) : null;

  if (phase.kind === "running" || phase.kind === "sending") {
    const p = phase.kind === "running" ? phase.progress : null;
    return (
      <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-5" aria-live="polite">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Spinner className="size-4" />
          {phase.kind === "sending"
            ? t("upload.sending")
            : p
              ? t("upload.reading", { step: p.step, steps: p.steps, sheet: p.sheet ?? "", row: p.row })
              : t("upload.preparing")}
        </p>
        {phase.kind === "running" && phase.waiting ? (
          <p className="text-xs text-muted-foreground">{t("upload.waiting")}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">{t("upload.keepOpen")}</p>
      </section>
    );
  }

  if (phase.kind === "stalled" || (phase.kind === "idle" && active)) {
    const id = phase.kind === "stalled" ? phase.importId : active!.id;
    return (
      <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
        <p className="text-sm">
          {phase.kind === "stalled" ? t("upload.stalled") : t("upload.active", { date: active!.at })}
        </p>
        {errorLine}
        <Button
          type="button"
          size="sm"
          className="w-fit"
          onClick={() => void drive(id, phase.kind === "idle" && active ? active.progress : null)}
        >
          <Play className="size-4" />
          {t("upload.continue")}
        </Button>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
      <div>
        <h2 className="text-sm font-semibold">{t("upload.title")}</h2>
        <p className="text-xs text-muted-foreground">{t("upload.hint")}</p>
      </div>

      {phase.kind === "done" ? (
        <p role="status" className="text-sm font-medium text-green-600">
          {t("upload.ready")}
          {phase.skipped.length > 0
            ? ` ${t("upload.skipped", {
                pairs: phase.skipped.map((s) => `${s.uf} ${t(`regime.${s.regime}`)}`).join(", "),
              })}`
            : ""}
        </p>
      ) : null}
      {lastFailed && !error && phase.kind === "idle" ? (
        <p className="text-sm text-red-500">
          {t("upload.lastFailed", { date: lastFailed.at })} {failText(lastFailed.error)}
        </p>
      ) : null}

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{t("upload.file")}</span>
        <input
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="text-sm file:mr-3 file:h-9 file:rounded-lg file:border file:border-border file:bg-transparent file:px-3 file:text-sm"
        />
      </label>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 flex items-center gap-3 text-sm font-medium">
          {t("upload.ufs")}
          <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setUfs(new Set(SINAPI_UFS))}>
            {t("upload.all")}
          </button>
          <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setUfs(new Set())}>
            {t("upload.none")}
          </button>
        </legend>
        <div className="grid grid-cols-5 gap-2 sm:grid-cols-9">
          {SINAPI_UFS.map((uf) => (
            <label key={uf} className="flex items-center gap-1.5 text-sm tabular-nums">
              <input type="checkbox" checked={ufs.has(uf)} onChange={() => setUfs((s) => toggle(s, uf))} />
              {uf}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("upload.regimes")}</legend>
        {SINAPI_REGIMES.map((regime) => (
          <label key={regime} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={regimes.has(regime)}
              onChange={() => setRegimes((s) => toggle(s, regime))}
            />
            {t(`regime.${regime}`)}
          </label>
        ))}
      </fieldset>

      {errorLine}
      <Button type="button" size="sm" className="w-fit" onClick={() => void send()}>
        <Upload className="size-4" />
        {t("upload.send")}
      </Button>
    </section>
  );
}
```

- [ ] **Step 3: a página (`src/app/[locale]/app/sinapi/page.tsx`)**

A guarda da área (`guardArea`) continua logo depois do `requireOrgContext`, antes de ler dado (guia 04, `check:page-guards`).
A abandonada expira ao abrir a tela, para qualquer um que a tenha (sem cron, spec §2). O painel e o botão de apagar só
para OWNER/ADMIN; a rota e as actions conferem de novo. O arquivo inteiro fica:

```tsx
import { getTranslations } from "next-intl/server";
import { hasRole, requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { getSinapiUploadState, listSinapiTables, SINAPI_TABLE_LIST_MAX } from "@/lib/queries/sinapi";
import { expireAbandonedImports } from "@/lib/sinapi/import";
import { formatSinapiMonth } from "@/lib/sinapi/format";
import { SinapiUpload } from "@/components/sinapi/sinapi-upload";
import { DeleteTableButton } from "@/components/sinapi/delete-table-button";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

const count = (n: number) => n.toLocaleString("pt-BR");
const day = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const when = (d: Date) =>
  d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

/** "Tabelas SINAPI": the company's ready tables (spec 2026-12-08 §2, "O que se guarda"); for OWNER/ADMIN, the upload
 *  panel and the delete button (7b-2). The "used by N budgets" column arrives in 7c. */
export default async function SinapiPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "sinapi", locale);
  const t = await getTranslations("sinapi");
  const admin = hasRole(ctx.role, "ADMIN");
  // The abandonment without a cron (spec §2): checked when the screen opens, before anything is read.
  await expireAbandonedImports(ctx.organizationId);
  const [tables, upload] = await Promise.all([
    listSinapiTables(ctx.organizationId),
    admin ? getSinapiUploadState(ctx.organizationId) : null,
  ]);
  const label = (r: (typeof tables)[number]) => `${r.uf} · ${formatSinapiMonth(r.month)} · ${t(`regime.${r.regime}`)}`;
  const active = upload?.active
    ? { id: upload.active.id, at: when(upload.active.createdAt), progress: upload.active.progress }
    : null;
  const lastFailed = upload?.lastFailed ? { at: when(upload.lastFailed.createdAt), error: upload.lastFailed.error } : null;

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      {upload ? (
        <SinapiUpload
          lastUfs={upload.lastUfs}
          lastRegimes={upload.lastRegimes}
          active={active}
          lastFailed={lastFailed}
        />
      ) : null}

      {tables.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <>
          {/* Phone: one card per table. */}
          <ul className="flex flex-col gap-2 md:hidden">
            {tables.map((r) => (
              <li key={r.id} className="flex items-start gap-2 rounded-xl border border-border bg-card p-4">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {r.uf} · <span className="tabular-nums">{formatSinapiMonth(r.month)}</span> ·{" "}
                    {t(`regime.${r.regime}`)}
                  </p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {t("col.inputs")}: {count(r.inputCount)} · {t("col.compositions")}: {count(r.compositionCount)} ·{" "}
                    {t("col.noCost")}: {count(r.noCostCount)}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {r.createdByName ?? "—"} · {day(r.createdAt)}
                  </p>
                </div>
                {admin ? <DeleteTableButton id={r.id} label={label(r)} /> : null}
              </li>
            ))}
          </ul>

          <div className="overflow-x-auto rounded-xl border border-border bg-card max-md:hidden">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">{t("col.uf")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.month")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.regime")}</th>
                  <th className="px-5 py-3 text-right font-medium">{t("col.inputs")}</th>
                  <th className="px-5 py-3 text-right font-medium">{t("col.compositions")}</th>
                  <th className="px-5 py-3 text-right font-medium">{t("col.noCost")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.createdBy")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.createdAt")}</th>
                  {admin ? (
                    <th className="px-5 py-3">
                      <span className="sr-only">{t("col.actions")}</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {tables.map((r) => (
                  <tr key={r.id} className="border-b border-border last:border-0">
                    <td className="px-5 py-3 font-medium">{r.uf}</td>
                    <td className="px-5 py-3 tabular-nums">{formatSinapiMonth(r.month)}</td>
                    <td className="px-5 py-3">{t(`regime.${r.regime}`)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{count(r.inputCount)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{count(r.compositionCount)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{count(r.noCostCount)}</td>
                    <td className="px-5 py-3">{r.createdByName ?? "—"}</td>
                    <td className="px-5 py-3 tabular-nums">{day(r.createdAt)}</td>
                    {admin ? (
                      <td className="px-3 py-1 text-right">
                        <DeleteTableButton id={r.id} label={label(r)} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {tables.length === SINAPI_TABLE_LIST_MAX ? (
            <p className="text-xs text-muted-foreground">{t("truncated", { n: count(SINAPI_TABLE_LIST_MAX) })}</p>
          ) : null}
        </>
      )}
    </>
  );
}
```

- [ ] **Step 4: i18n (52 chaves por idioma, todas em `sinapi`) e a contagem**

`col.actions` entra dentro de `sinapi.col` (depois de `createdAt`); `upload` e `delete` entram como as duas últimas
chaves de `sinapi` (depois de `truncated`), nesta ordem:

| chave | pt | en |
|---|---|---|
| `col.actions` | Ações | Actions |
| `upload.title` | Enviar o arquivo do mês | Upload the month's file |
| `upload.hint` | A planilha de referência do SINAPI em .xlsx, como a Caixa publica, com até 30 MB. O mês vem do arquivo. | The SINAPI reference workbook in .xlsx, as Caixa publishes it, up to 30 MB. The month comes from the file. |
| `upload.file` | Arquivo | File |
| `upload.ufs` | Estados | States |
| `upload.all` | Todos | All |
| `upload.none` | Nenhum | None |
| `upload.regimes` | Regimes | Regimes |
| `upload.send` | Enviar e importar | Upload and import |
| `upload.sending` | Enviando o arquivo… | Uploading the file… |
| `upload.preparing` | Conferindo o arquivo… | Checking the file… |
| `upload.reading` | Importando: passo {step} de {steps}, aba {sheet}, linha {row} | Importing: step {step} of {steps}, sheet {sheet}, row {row} |
| `upload.waiting` | Outra importação está usando o servidor. Tentando de novo em alguns segundos… | Another import is using the server. Trying again in a few seconds… |
| `upload.keepOpen` | Deixe esta página aberta até terminar. | Keep this page open until it ends. |
| `upload.ready` | Importação concluída. | Import finished. |
| `upload.skipped` | Já existiam neste mês e foram mantidos: {pairs}. | Already in this month and kept: {pairs}. |
| `upload.active` | Há uma importação em andamento, enviada em {date}. | An import is running, uploaded on {date}. |
| `upload.continue` | Continuar | Continue |
| `upload.lastFailed` | A última importação, de {date}, falhou: | The last import, from {date}, failed: |
| `upload.stalled` | A importação parou no meio. Clique em Continuar para seguir de onde parou. | The import stopped halfway. Click Continue to pick up where it stopped. |
| `upload.pick.file` | Escolha o arquivo. | Choose the file. |
| `upload.pick.uf` | Marque ao menos um estado. | Check at least one state. |
| `upload.pick.regime` | Marque ao menos um regime. | Check at least one regime. |
| `upload.error.forbidden` | Só o dono e os administradores enviam tabelas. | Only the owner and the admins upload tables. |
| `upload.error.in_progress` | Já há uma importação em andamento nesta empresa. | An import is already running in this company. |
| `upload.error.size` | O arquivo passa de 30 MB. | The file is over 30 MB. |
| `upload.error.invalid` | Envio incompleto. Escolha o arquivo e marque os estados e os regimes. | Incomplete upload. Choose the file and check the states and the regimes. |
| `upload.error.type` | Envie a planilha em .xlsx. | Upload the workbook as .xlsx. |
| `upload.error.unknown` | Não deu para enviar. Tente de novo. | Could not upload. Try again. |
| `upload.error.not_found` | A importação não foi encontrada. | The import was not found. |
| `upload.fail.not_xlsx` | O arquivo não é a planilha .xlsx da Caixa. | The file is not Caixa's .xlsx workbook. |
| `upload.fail.sheet_order` | As abas não estão na ordem do arquivo da Caixa. | The sheets are not in the order of Caixa's file. |
| `upload.fail.missing_sheet` | Falta a aba {sheet}. | The sheet {sheet} is missing. |
| `upload.fail.bad_month` | A aba {sheet} não tem o mês de referência na linha 3. | The sheet {sheet} has no reference month in row 3. |
| `upload.fail.month_mismatch` | A aba {sheet} é de outro mês. | The sheet {sheet} is from another month. |
| `upload.fail.bad_label` | A linha 4 da aba {sheet} não diz o regime esperado. | Row 4 of the sheet {sheet} does not state the expected regime. |
| `upload.fail.bad_header` | O cabeçalho da aba {sheet} não é o da Caixa (coluna {column}). | The header of the sheet {sheet} is not Caixa's (column {column}). |
| `upload.fail.missing_uf` | A aba {sheet} não tem a coluna de {uf}. | The sheet {sheet} has no column for {uf}. |
| `upload.fail.bad_cell` | Célula fora do formato: aba {sheet}, linha {row}, coluna {column}. | Cell out of format: sheet {sheet}, row {row}, column {column}. |
| `upload.fail.item_before_head` | Aba {sheet}, linha {row}: item sem a composição acima dele. | Sheet {sheet}, row {row}: an item without its composition above it. |
| `upload.fail.duplicate_row` | Código repetido: aba {sheet}, linha {row}. | Repeated code: sheet {sheet}, row {row}. |
| `upload.fail.duplicate_rows` | Código repetido: aba {sheet}, entre as linhas {row} e {rowTo}. | Repeated code: sheet {sheet}, between rows {row} and {rowTo}. |
| `upload.fail.file_missing` | O arquivo enviado não foi encontrado. Envie de novo. | The uploaded file was not found. Upload it again. |
| `upload.fail.month_in_progress` | Outra importação deste mês está em andamento. | Another import of this month is running. |
| `upload.fail.nothing_new` | Todos os estados e regimes marcados já existem neste mês. | Every state and regime checked already exists in this month. |
| `upload.fail.republished` | O arquivo deste mês mudou desde a primeira importação: a receita não bate com a gravada. Para usar o novo, apague as tabelas do mês e envie de novo. | This month's file changed since the first import: the recipe does not match the stored one. To use the new one, delete the month's tables and upload it again. |
| `upload.fail.abandoned` | A importação ficou mais de 2 horas parada e foi cancelada. | The import was stopped for more than 2 hours and was canceled. |
| `delete.label` | Apagar | Delete |
| `delete.confirm` | Apagar a tabela {table}? Se for a última do mês, o cadastro e a receita do mês saem junto. | Delete the table {table}? If it is the month's last one, the month's catalog and recipe go with it. |
| `delete.error.forbidden` | Só o dono e os administradores apagam tabelas. | Only the owner and the admins delete tables. |
| `delete.error.not_found` | A tabela não foi encontrada ou ainda está sendo importada. | The table was not found or is still being imported. |
| `delete.error.unknown` | Não deu para apagar. Tente de novo. | Could not delete. Try again. |

`CLAUDE.md`: `(4418 hoje)` → `(4470 hoje)`.

Conferir a paridade e a contagem:

```bash
node -e "const f=(o)=>Object.values(o).reduce((n,v)=>n+(v&&typeof v==='object'?f(v):1),0);const pt=require('./src/messages/pt.json'),en=require('./src/messages/en.json');console.log(f(pt),f(en))"
```

Esperado: `4470 4470`.

- [ ] **Step 5: o guia 04**

`docs/guia/04-modulos-e-permissoes.md`, no parágrafo das telas de Orçamentos, o fim que hoje diz:

```markdown
não aparece. Subir e apagar tabela serão de OWNER/ADMIN (7b-2). A tela `orcamentos` mostra só o estado vazio até o 7c.
```

passa a:

```markdown
não aparece. Subir o arquivo, continuar uma importação e apagar tabela são de OWNER/ADMIN: o painel de envio e o botão
de apagar só aparecem para eles, e a rota `POST /api/sinapi/imports` e as actions de
[src/app/actions/sinapi.ts](../../src/app/actions/sinapi.ts) conferem de novo (a tela `sinapi` com o módulo, depois o
papel). Abrir a tela, para qualquer um que a tenha, expira a importação parada há 2 h (sem cron). A tela `orcamentos`
mostra só o estado vazio até o 7c.
```

- [ ] **Step 6: validar e commitar**

Run: `bash $S/cinco.sh </dev/null && npm run check:obras </dev/null && npm run check:page-guards </dev/null && npm run check:painel </dev/null && npm run check:orcamentos </dev/null && npm run check:orcamentos:db </dev/null`
Esperado: tudo verde.

```bash
git add src/components/sinapi "src/app/[locale]/app/sinapi/page.tsx" src/messages CLAUDE.md \
  docs/guia/04-modulos-e-permissoes.md
git commit -F - <<'MSG'
[Orçamentos] - Mostra o envio do SINAPI com o progresso e o botão de apagar tabela

O que muda:
- o painel de envio (estados, regimes, o arquivo) com o laço das fatias, o progresso, o "aguarde" da trava global, a
  importação em andamento com "Continuar" e a última que falhou, com o motivo;
- o botão de apagar tabela, com confirmação;
- a página expira a importação abandonada ao abrir, e o painel e o botão só aparecem para OWNER/ADMIN;
- 52 chaves de i18n por idioma (4470); guia 04.

Por quê: spec 2026-12-08 §2 ("Como sobe" e "Apagar").

Prova: as cinco validações, check:page-guards e os dois checks do SINAPI verdes; a tela no navegador vem na Task 6.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
MSG
```

---

### Task 5: a medição com o arquivo real (`measure:sinapi`) e a spec corrigida

**Files:**
- Create: `scripts/measure-sinapi-slice.ts`
- Modify: `package.json` (o script `measure:sinapi`), `docs/superpowers/specs/2026-12-08-orcamentos-design.md` (§2:
  "Medições" e o item 3 de "Como sobe"), `docs/guia/06-antes-de-commitar.md` (uma linha sobre a medição)

**Interfaces:**
- Consumes (Task 2): `createImport`, `failImport`, `runSlice`, `SliceDeps` (`readBytes`, `makeStop`);
  `assertLocalDatabase`, `assertLocalRedis`, `assertLocalStorage`.
- Produces: nada de código para as outras tasks; os números da seção "A medição de 11/12" do plano e da spec.

O arquivo real da Caixa fica **fora** do repositório e só é lido: nada dele (nem cópia nem trecho) entra no git. O
script lê os bytes a cada fatia de onde o arquivo está (`readBytes`) e grava só no Postgres local, numa empresa
temporária `SINAPI-MEDIR-<carimbo>`, apagada no fim mesmo quando falha. Ele imprime só números.

- [ ] **Step 1: o script (`scripts/measure-sinapi-slice.ts`)**

```ts
/**
 * Measures the SINAPI import in slices with a real file (Orçamentos 7b-2, plan Task 5): the time of each slice, the
 * process's memory (RSS) during it, that exceljs never reaches a temp file, that a 5 s budget writes the same as a
 * 20 s one, and how long cleaning a big import that failed near the end takes. Prints only numbers.
 *
 * The file is read from where it is, at every slice (`readBytes`), never copied into the storage or the repository.
 * Writes only to the local Postgres, in a temporary company (`SINAPI-MEDIR-<stamp>`) that is ALWAYS deleted with all
 * it holds, even when a run fails. A run that is killed leaves it behind: delete by hand the organization whose `slug`
 * starts with `sinapi-medir-` (its sinapi_* rows first).
 *
 * Run: npm run measure:sinapi -- <path of the .xlsx> [UFs, e.g. SP,RJ; default all 27]
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase, assertLocalRedis, assertLocalStorage } from "./lib/local-db";
import { SINAPI_REGIMES, SINAPI_UFS, isSinapiUf, type SinapiUf } from "@/lib/sinapi/layout";
import { createImport, failImport, runSlice, type SliceDeps } from "@/lib/sinapi/import";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("measure:sinapi", connectionString);
assertLocalRedis("measure:sinapi");
assertLocalStorage("measure:sinapi");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

// Any temp file exceljs would write fails the slice and is counted (plan, the finding of 11/12).
const tmp = createRequire(require.resolve("exceljs/lib/stream/xlsx/workbook-reader.js"))("tmp") as {
  file: (...args: unknown[]) => unknown;
};
let tmpCalls = 0;
tmp.file = () => {
  tmpCalls++;
  throw new Error("TMP_FILE_TRAP: exceljs tried to write a temp file");
};

const MB = 1024 * 1024;
const mb = (bytes: number) => Math.round(bytes / MB);
const s = (ms: number) => (ms / 1000).toFixed(1);

type Slice = { ms: number; peakRss: number; status: string };

/** Samples the RSS every 25 ms while `fn` runs; returns its result and the peak. */
async function sampled<T>(fn: () => Promise<T>): Promise<{ value: T; peak: number }> {
  let peak = process.memoryUsage().rss;
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 25);
  try {
    const value = await fn();
    return { value, peak: Math.max(peak, process.memoryUsage().rss) };
  } finally {
    clearInterval(timer);
  }
}

async function counts(organizationId: string) {
  const where = { organizationId };
  return {
    tables: await prisma.sinapiTable.count({ where: { ...where, ready: true } }),
    items: await prisma.sinapiItem.count({ where }),
    lines: await prisma.sinapiRecipeLine.count({ where }),
    prices: await prisma.sinapiPrice.count({ where }),
  };
}

async function wipe(organizationId: string) {
  const where = { organizationId };
  await prisma.sinapiPrice.deleteMany({ where });
  await prisma.sinapiTable.deleteMany({ where });
  await prisma.sinapiItem.deleteMany({ where });
  await prisma.sinapiRecipeLine.deleteMany({ where });
  await prisma.sinapiImport.deleteMany({ where });
}

/** One import to the end, printing each slice. With `failAtRows`, each slice reads that many rows instead of a time
 *  budget, and the import is failed at the first slice that stops in the last step (the Analítico): by then every
 *  price and the catalog are written, the bulk of what a cleanup removes. */
async function run(
  organizationId: string,
  file: string,
  ufs: SinapiUf[],
  budgetMs: number,
  failAtRows?: number,
): Promise<{ slices: Slice[]; cleanupMs: number | null; cleaned: Awaited<ReturnType<typeof counts>> | null }> {
  const created = await createImport(organizationId, {
    ufs,
    regimes: [...SINAPI_REGIMES],
    fileRef: "private:measure",
    createdById: "measure-sinapi",
  });
  assert.notEqual(created, "in_progress");
  const id = (created as { id: string }).id;
  const deps: SliceDeps = {
    readBytes: () => readFile(file),
    makeStop: (startedAt) => {
      if (failAtRows === undefined) return () => Date.now() - startedAt >= budgetMs;
      let rows = 0;
      return () => ++rows >= failAtRows;
    },
  };
  const slices: Slice[] = [];
  for (let n = 1; n <= 500; n++) {
    const started = Date.now();
    const { value, peak } = await sampled(() => runSlice(organizationId, id, deps));
    const slice = { ms: Date.now() - started, peakRss: peak, status: value.status };
    slices.push(slice);
    const where = value.status === "reading" && value.progress ? ` ${value.progress.sheet} ${value.progress.row}` : "";
    console.log(`  slice ${n}: ${s(slice.ms)} s, RSS peak ${mb(peak)} MB, ${value.status}${where}`);
    if (value.status === "failed") throw new Error(`the import failed: ${JSON.stringify(value.error)}`);
    if (value.status === "ready") return { slices, cleanupMs: null, cleaned: null };
    if (failAtRows !== undefined && value.status === "reading" && value.progress?.step === value.progress?.steps) {
      const before = await counts(organizationId);
      const t0 = Date.now();
      assert.equal(await failImport(organizationId, id, { code: "abandoned" }), true);
      return { slices, cleanupMs: Date.now() - t0, cleaned: before };
    }
  }
  throw new Error("more than 500 slices");
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("usage: npm run measure:sinapi -- <path of the .xlsx> [UFs]");
  const repo = path.resolve(process.cwd());
  if (path.resolve(file).startsWith(repo + path.sep)) throw new Error("the file must stay outside the repository");
  const ufs = process.argv[3] ? process.argv[3].split(",").filter(isSinapiUf) : [...SINAPI_UFS];
  const stamp = Date.now().toString(36);
  const org = await prisma.organization.create({
    data: { name: `SINAPI-MEDIR-${stamp}`, slug: `sinapi-medir-${stamp}` },
  });
  try {
    console.log(`Budget 20 s, ${ufs.length} states, both regimes:`);
    const a = await run(org.id, file, ufs, 20_000);
    const countsA = await counts(org.id);
    await wipe(org.id);
    console.log(`Budget 5 s:`);
    const b = await run(org.id, file, ufs, 5_000);
    const countsB = await counts(org.id);
    await wipe(org.id);
    console.log(`20,000 rows per slice, failed in the last step:`);
    const c = await run(org.id, file, ufs, 20_000, 20_000);
    const left = await counts(org.id);
    await wipe(org.id);

    const all = [...a.slices, ...b.slices];
    console.log("\nResult:");
    console.log(`  first slice (checks the file): ${s(a.slices[0].ms)} s`);
    console.log(`  longest slice: ${s(Math.max(...all.map((x) => x.ms)))} s`);
    console.log(`  RSS peak in a slice: ${mb(Math.max(...all.map((x) => x.peakRss)))} MB`);
    console.log(`  process maxRSS: ${Math.round(process.resourceUsage().maxRSS / 1024)} MB`);
    console.log(`  slices: ${a.slices.length} with 20 s, ${b.slices.length} with 5 s`);
    console.log(`  written with 20 s: ${JSON.stringify(countsA)}`);
    console.log(`  same with 5 s: ${JSON.stringify(countsA) === JSON.stringify(countsB) ? "yes" : `NO ${JSON.stringify(countsB)}`}`);
    console.log(
      `  cleaning the import failed in the last step: ${c.cleanupMs === null ? "not reached" : `${s(c.cleanupMs)} s`}, ` +
        `rows before ${JSON.stringify(c.cleaned)}, left ${JSON.stringify(left)}`,
    );
    console.log(`  temp files exceljs tried: ${tmpCalls}`);
  } finally {
    await wipe(org.id);
    await prisma.organization.deleteMany({ where: { id: org.id } });
  }
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
```

`package.json`, em `scripts`, logo depois de `"check:orcamentos:db"`:

```json
    "measure:sinapi": "tsx --tsconfig scripts/tsconfig.server.json --env-file=.env scripts/measure-sinapi-slice.ts",
```

- [ ] **Step 2: medir**

Run (o caminho é o do arquivo de 10/2026, fora do repositório; o script recusa outro banco e outro armazenamento):
`npm run measure:sinapi -- "<caminho do .xlsx de referência de 10/2026>" </dev/null`

Esperado (uns 3 min; números do protótipo, Windows local, 11/12/2026):
- 20 s por fatia: 3 ou 4 fatias (a 1ª, que confere o arquivo, uns 2 s), a maior com até 23 s;
- 5 s por fatia: as mesmas contagens (`same with 5 s: yes`);
- gravado: 54 tabelas, 17.078 itens, 57.096 linhas de receita, 850.392 preços;
- a limpeza da importação que falhou no último passo: até 15 s, e nada sobra;
- `temp files exceljs tried: 0`;
- o pico de RSS do processo: uns 600 MB (561 e 592 MB em duas rodadas do protótipo).

Os cortes, fixados antes de medir: fatia ≤ 23 s, limpeza ≤ 15 s e 0 temporário. A memória segue o critério do
auditor (pico de produção + fatia ≤ 70% do limite da conta), com os números do hPanel na seção "A medição de 11/12".
Se um corte falhar, parar e levar os números ao auditor antes de seguir.

Depois, sem sobra:
`docker exec metodoai-db psql -U metodoai -d metodoai -tAc "select count(*) from organizations where slug like 'sinapi-medir-%'"`
Esperado: `0`.

- [ ] **Step 3: a spec (§2), com os números medidos**

`docs/superpowers/specs/2026-12-08-orcamentos-design.md`. Em "Medições (arquivo real, SP, os dois regimes)", depois do
bloco "**Gravação** no Postgres local":

```markdown
- **A fatia, medida no 7b-2** (11/12/2026; arquivo real, 27 estados, os dois regimes; Postgres local no Windows;
  `npm run measure:sinapi`):
  - 20 s por fatia: 3 fatias, a maior com 20,2 s; 5 s por fatia: 10 fatias, as mesmas linhas;
  - gravado: 54 tabelas, 17.078 itens, 57.096 linhas de receita e 850.392 preços;
  - pico de 561 a 592 MB de RSS no processo (duas rodadas), até uns 490 MB acima da base; a leitura sozinha passa
    de 250 MB, porque cada fatia relê o arquivo do começo (as abas lidas têm de 5,6 a 23,4 MB de XML descompactado);
  - a limpeza de uma importação que falhou no último passo: de 1,5 a 3,8 s;
  - são números do Windows local, não da Hostinger. A conta com o limite de memória da conta está no plano do 7b-2.
- A gravação por `createMany` prendia a memória (pico de 1,1 GB): o Prisma 6.19.3 guarda as últimas 100 entradas do
  log de depuração, cada uma com o plano inteiro da consulta. As linhas do arquivo vão por `INSERT ... SELECT FROM
  unnest(...)` (plano do 7b-2, D22).
```

No item 3 de "Como sobe", a frase "Cada fatia tem pico de ~300 MB dentro do mesmo processo Node que atende todas as
empresas." passa a:

```markdown
   - **Uma fatia por vez no servidor inteiro.** Cada fatia soma uns 490 MB ao processo Node que atende todas as
     empresas (medido no Windows local, ver "Medições").
```

e "O plano do 7b mede o RSS do processo durante a fatia." passa a "O plano do 7b-2 mediu o RSS do processo durante a
fatia (ver "Medições").".

`docs/guia/06-antes-de-commitar.md`, no fim do parágrafo do `check:orcamentos:db` (Task 2), a frase:

```markdown
A medição da fatia com o arquivo real é outro script, `npm run measure:sinapi -- <caminho do .xlsx>`: só números, no
Postgres local, numa empresa temporária apagada no fim; o arquivo fica fora do repositório.
```

- [ ] **Step 4: validar e commitar**

Run: `bash $S/cinco.sh </dev/null && npm run check:obras </dev/null && npm run check:page-guards </dev/null && npm run check:painel </dev/null && npm run check:orcamentos </dev/null && npm run check:orcamentos:db </dev/null`
Esperado: tudo verde. E `git status` sem nenhum `.xlsx`.

```bash
git add scripts/measure-sinapi-slice.ts package.json docs/superpowers/specs/2026-12-08-orcamentos-design.md \
  docs/guia/06-antes-de-commitar.md
git commit -F - <<'MSG'
[Orçamentos] - Mede a fatia do SINAPI com o arquivo real e corrige a spec

O que muda:
- scripts/measure-sinapi-slice.ts (npm run measure:sinapi): o tempo e o RSS de cada fatia, 20 s contra 5 s com as
  mesmas linhas, a limpeza de uma importação grande que falhou e a armadilha do temporário do exceljs; só números,
  numa empresa temporária no Postgres local;
- spec §2: os números medidos no lugar dos "~300 MB", com a ressalva de que são do Windows local;
- guia 06: a linha do script.

Por quê: spec 2026-12-08 §2 e §7 ("o plano do 7b mede de novo a fatia").

Prova: a medição dentro dos cortes (fatia ≤ 23 s, limpeza ≤ 15 s, 0 temporário).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
MSG
```

---

### Task 6: prova ponta a ponta na tela, a rota sem sessão e o PR em rascunho

Antes desta task: avisar o auditor e só então pedir ao Eduardo, pela caixa, o OK para (1) a semente no Postgres
local, (2) o Chrome de automação **clicando o que grava no banco local** (enviar o sintético, continuar e apagar
tabela; nada na produção, nada em empresa de cliente), (3) o push e o PR em rascunho. Cada clique que grava precisa
desse OK. Tela de login: parar e pedir ao Eduardo; nunca digitar senha.

**Files (só no scratchpad, nada no repositório):**
- `$S/7b2/seed-7b2.js` (modos `info`, `up`, `down`)
- `$S/7b2/7b2_tela.py` (fases `envio`, `repetido`, `apagar`, `en`, `membro`)
- `$S/7b2/sintetica-tela.xlsx` (o sintético, gravado por `scripts/sinapi-fixture.ts`)

- [ ] **Step 1: a semente e o arquivo (só no local)**

O `seed-7b2.js` copia a guarda do `seed-7b1.js`: recusa `DATABASE_URL` fora de `localhost:5433` e nunca imprime a URL.
Roda da raiz com `NODE_PATH="$PWD/node_modules"`. Na "MétodoAI Demo":
- `info`: o módulo `orcamentos`, o papel do dono local e as contagens `sinapi_*` e `budget_settings` da empresa;
  antes do `up`, as contagens têm de ser 0 (se não forem, parar e avisar: não apagar o que não foi o teste que criou);
- `up`: instala o módulo `orcamentos` se faltar (ACTIVE) e guarda em `7b2-state.json` o que instalou;
- `down`: apaga as linhas `sinapi_*` e o `budget_settings` da empresa (preços, tabelas, itens, receita, importações),
  os arquivos em `.media-private/sinapi/<empresa>/` e só o módulo que o `up` instalou. Depois, o `info` mostra 0.

O sintético, fora do repositório:
`npx --no-install tsx --tsconfig scripts/tsconfig.server.json scripts/sinapi-fixture.ts "$S/7b2/sintetica-tela.xlsx"`

- [ ] **Step 2: a tela (Chrome de automação; o servidor local na 3000)**

Com `BU_CDP_URL=http://127.0.0.1:9333` e `BH_TELEMETRY=0`, como o dono local, em `/pt/app/sinapi`:
- `envio`: o painel "Enviar o arquivo do mês" aparece; com o sintético, SP e AC marcados e os dois regimes, "Enviar e
  importar" mostra o progresso ("Importando: passo … de …") e termina em "Importação concluída."; a lista ganha 4
  linhas (AC e SP, Onerado e Desonerado), cada uma com 6 insumos, 4 composições e 1 sem custo; recarregar a página
  deixa os estados e os regimes da última escolha marcados;
- `repetido`: enviar de novo só com SP e Onerado dá o erro de nada novo, e a lista continua com 4 linhas;
- `apagar`: apagar "SP · 10/2026 · Desonerado (com desoneração)" pede confirmação com esse nome; depois, 3 linhas;
- `en`: em `/en/app/sinapi`, o painel e a lista em inglês;
- `membro`: se houver um usuário MEMBER local na empresa, entrar com ele (o Eduardo entra; nunca digitar senha) e
  conferir que a lista aparece sem o painel e sem o botão de apagar. Se não houver, registrar no PR que o papel foi
  provado só pela rota e pelas actions (Task 3) e pelo `admin` da página.
- Prints `7b2-*.png` no scratchpad, nunca com segredo.

- [ ] **Step 3: a rota sem sessão**

Run: `curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/sinapi/imports`
Esperado: `401`.

- [ ] **Step 4: limpar, abrir o PR em rascunho e mandar ao auditor**

1. `node $S/7b2/seed-7b2.js down` e `info` com 0; o servidor da 3000 parado (netstat + taskkill, conferindo que é o
   `start-server.js` desta pasta).
2. Se a `main` andou, `git merge origin/main` e as validações de novo.
3. `git push -u origin feature/orcamentos-7b2` e `gh pr create --draft --base main`, com o corpo em
   `$S/7b2/pr-body-7b2.md`: o que entra, a prova (os checks, as mutações, a medição e a tela), o critério de memória
   com os números do hPanel e "Migration em produção: nenhuma (as tabelas são do #363)". Sem id de empresa, telefone,
   nome de pessoa ou segredo; o arquivo real e o nome do ERP de referência não aparecem.
4. A pasta volta para a `main`.
5. O auditor revisa. `gh pr ready` só com o APROVADO dele e o validate verde. O merge é do Eduardo.

---

## Autorrevisão

- **Cobertura da spec (§2 "Como sobe"):** item 1, a escolha só para OWNER/ADMIN e a última lembrada → Tasks 2
  (`saveLastChoice`), 3 (a rota grava) e 4 (o painel marca); item 2, a rota nova pelo guia 05 → Task 3; item 3, as
  fatias e a trava global → Tasks 1 (`readSlice`) e 2 (`runSlice`, `tryLockSinapiSlice`), com a medição na Task 5;
  item 4, a validação na 1ª fatia → Task 1 (`validateWorkbook`) e D6; item 5, só vale inteira → `ready` e
  `failImport` (Task 2); item 6, o arquivo apagado no fim → Task 2 (READY e `failImport`); item 7, a abandonada sem
  cron → Tasks 2 (`expireAbandonedImports`), 3 (na rota) e 4 (na página); item 8, duas importações → D3, D4 (o desvio
  do par travado), D5 e D8; item 9, o arquivo vem de fora → Task 1 (a fórmula como texto, a célula fora do formato com
  a aba e a linha, os textos cortados). "Regras": a exclusão com a trava do mês e a última tabela levando o cadastro →
  Task 2 (`removeSinapiTable`), Tasks 3 e 4 (a action e o botão); o `Restrict` do orçamento chega no 7c.
- **§7:** `check:orcamentos` (Tasks 1 e 3, no CI) e `check:orcamentos:db` (Task 2, local); a medição → Task 5.
- **§8 (documentação no mesmo PR):** guias 03 (Task 2), 05 (Task 3), 04 (Task 4) e 06 (Tasks 1, 2 e 5); spec §2
  (Task 5); `CLAUDE.md` (Task 4).
- **As notas (a), (b) e (c) do auditor** → seção "As notas do auditor e os 6 pontos do 7b-1"; **as seis exigências da
  D22** → D22, a Task 2 (o módulo, os casos 14 a 16 e as mutações B11 a B22) e o guia 03 (a lista das exceções); **o
  ajuste da aprovação** (toda gravação por id da fatia confere a contagem) → D10, Task 2 (`nextSlice`) e B23 a B25.
- **Contagem do i18n:** 52 chaves na Task 4 (4418 → 4470), iguais nos dois idiomas.
- **Nomes conferidos entre as tasks:** `PriceRow` (`uf`, `regime`, `kind`, `code`, `value`), `SinapiWriteScope`,
  `SinapiWriteMismatch`, `insertSinapiItems`, `insertSinapiPrices`, `insertSinapiRecipeLines`, `runSlice`,
  `failImport`, `expireAbandonedImports`, `hasActiveImport`, `createImport`, `removeSinapiTable`, `saveLastChoice`,
  `getSinapiUploadState`, `runSinapiSlice`, `deleteSinapiTable`, `acceptedSinapiType`, `markedUfs`, `markedRegimes`,
  `assertLocalStorage`.
- **Fechado depois do código:** os dois números do hPanel (o limite de memória da conta e o pico de 7 dias), para o
  critério "pico de produção + fatia ≤ 70% do limite", chegaram em 11/12 e estão na seção "A medição de 11/12": a
  conta dá uns 34% do limite e passa.
