# Módulo Obras — etapa 1 (Obra + RDO) — design

Data: 01/12/2026. Pedido do Eduardo: um módulo de gestão de obras que substitua, no grupo, o ERP de obras que usam
hoje (o "manual funcional" que o chefe mandou é a referência). O escopo e a ordem foram debatidos com o auditor e
aprovados pelo Eduardo em 01/12/2026. Revisado com o auditor no mesmo dia (versão 2).

**Nome:** o módulo se chama **Obras** na tela, no código (`obras`), na i18n, nos commits e nos PRs. O ERP de
referência é marca de terceiro e o repositório é público: o nome dele não aparece em lugar nenhum.

## Roteiro (todas as etapas)

O grupo usa o ERP de referência inteiro, então o roteiro cobre tudo. A ordem vem do uso diário (RDO, compras e
financeiro todo dia; orçamento uma vez por obra nova) e das dependências entre as partes. Cada etapa tem a sua
spec, o seu plano e os seus PRs, e é usável sozinha.

1. **Obra + RDO** (este documento).
2. **Cronograma enxuto:** EAP em níveis, datas, duração, valor orçado digitado por item, % vindo do RDO, curva S
   física e financeira; o RDO passa a apontar atividades.
3. **Suprimentos da obra:** solicitação ligada à obra e à atividade; aprovação de compra por valor (até X o gestor,
   acima a diretoria), configurável por empresa; ordem de execução = compra aprovada; histórico de preços.
4. **Orçamento com composições** (catálogo de recursos com preço unitário, importação do SINAPI) e o comparativo
   **planejado × comprometido × apropriado**, que depende dele.
5. **Contratos estruturados** (valor, parcelas, aditivos), relatórios em tabela dinâmica e relatórios salvos, painel
   de indicadores.
6. **RH na obra:** alocação do colaborador na obra, fichas de EPI (no RH, por pessoa; a obra é filtro), diárias e
   demissões. O **ponto** entra por integração com um sistema homologado (Portaria 671/2021), não construído aqui.
7. **Cronograma avançado** (predecessoras, linha de base, caminho crítico, Gantt) e **Qualidade** (depende de como o
   grupo usa: PBQP-H, fichas de verificação de serviço).
8. **Integrações pagas:** nota fiscal pela SEFAZ (certificado A1 + serviço de distribuição) e Open Finance (agregador
   autorizado).

Em paralelo, fora de Obras: conciliação por OFX no Financeiro (barata, serve a todos).

**Migração do ERP atual:** no fim de cada etapa, quando ela puder substituir a parte correspondente, com uma
exportação (Excel/CSV) do sistema atual. Fora desta etapa. A geocodificação dessa migração passa pelo mesmo limitador
da §7.

## Quem usa (como é hoje)

- A "conta chefe" (Amanda) cria o trabalho e as tarefas: **OWNER/ADMIN criam, editam e arquivam obras**.
- O funcionário (João) mexe no RDO e na documentação: **quem tem a tela `obras` faz RDO, ocorrências e documentos**.
- **Aprovar, devolver e reabrir RDO:** OWNER/ADMIN (`hasRole(ctx.role, "ADMIN")`).
- **Acesso:** todos com a tela veem todas as obras da empresa. Restringir por obra fica para depois, se precisar.
- Quem preenche o RDO precisa ser membro da empresa e ocupa uma vaga (`LIMITS.seatLimit`, 25 hoje).

## 1. Módulo e permissões

- `src/config/modules.ts`: módulo `obras` (nome "Obras", ícone `HardHat`, categoria `operacao`, preço simulado
  **R$ 149**), `dependsOn: []`, `integratesWith: ["supplies", "finance", "hr", "crm", "tasks"]`, `screens: ["obras"]`,
  `unlocks: []`. Sem `Feature` nova: o gating usa `requireModule`/`hasModule` e `canUseScreen`, como o Baixador
  (uma `Feature` que ninguém lê seria código morto).
- **Prévia:** o merge de cada PR publica em produção, e o grupo usa primeiro ("uso interno primeiro", decisão do
  Eduardo em 01/12/2026). O módulo nasce com `preview: true`: fica fora do site, das boas-vindas, da Loja e dos
  pacotes (o "Completo" soma só os módulos prontos), e `installModule`/`applyPreset`/`completeOnboarding` recusam
  instalar, exceto nas empresas de `PREVIEW_MODULES_ORG_IDS` (hPanel;
  leitor único `src/lib/modules/preview.ts`). Quando a etapa estiver pronta para clientes, tira-se a flag.
- `src/config/screens.ts`: tela gateável `obras`. Menu: grupo novo "Obras" com `/app/obras`.
- Layout `/app/obras`: `requireScreen(ctx, "obras")` + `requireModule(ctx, "obras")`. Toda action e rota repete
  `canUseScreen(ctx, "obras")` (guias 04 e 05); as que só o admin faz conferem também `hasRole(ctx.role, "ADMIN")`.
- Ligações com outros módulos: o servidor resolve `hasModule` **e** `canUseScreen` e passa por prop. O painel só
  mostra valores do Financeiro a quem tem a tela `finance`; compras, a quem tem `supplies`; tarefas, a quem tem a
  tela `tasks` (`canUseScreen`, como no `attachKindsFor`).
- Desinstalar = `DORMANT` (nada é apagado). O campo "Obra" some das telas de compras, lançamentos e tarefas quando o
  módulo não está ativo; a coluna fica.
- `src/config/limits.ts`: `obraPhotosPerMonth` (3.000 por empresa por mês), contra laço ou bug no envio de fotos.

## 2. Dados (Prisma)

Toda tabela nova tem `organizationId`, entra em `TENANT_MODELS` (`src/lib/tenant-db.ts`) e ganha caso no
`check:isolation`. Trabalho por id com `findFirst` + `updateMany`/`deleteMany` (sem `upsert`). Os ids são `cuid`
do servidor, como em todo o resto.

```prisma
enum ObraStatus { ACTIVE PAUSED DONE ARCHIVED }

model Obra {
  id              String     @id @default(cuid())
  organizationId  String
  code            String     // "0001/26", sequencial por empresa e ano, como o PurchaseOrder
  name            String
  status          ObraStatus @default(ACTIVE)
  companyId       String?    // cliente (Company, núcleo)
  contactId       String?
  technicalLeadId String?    // userId do responsável técnico (membro da empresa)
  foremanId       String?    // userId do encarregado (membro da empresa)
  artNumber       String?    // número da ART, opcional
  zip             String?
  street          String?
  number          String?
  complement      String?
  neighborhood    String?
  city            String?
  uf              String?
  latitude        Float?
  longitude       Float?
  startDate       DateTime?  @db.Date // prevista
  endDate         DateTime?  @db.Date // prevista
  workStart       String?    // "07:00"
  workEnd         String?    // "17:00"
  contractValue   Decimal?   @db.Decimal(14, 2)
  notes           String?
  opportunityId   String?    // origem, quando veio do CRM
  createdById     String?
  createdAt       DateTime   @default(now())
  updatedAt       DateTime   @updatedAt
  @@unique([organizationId, code])
  @@index([organizationId, status])
  @@map("obras")
}

enum RdoStatus { DRAFT SUBMITTED APPROVED }
enum RdoWeather { CLEAR CLOUDY RAIN STORM }

model Rdo {
  id                String      @id @default(cuid())
  organizationId    String
  obraId            String
  number            Int         // sequencial por obra
  date              DateTime    @db.Date // dia em America/Sao_Paulo
  status            RdoStatus   @default(DRAFT)
  version           Int         @default(0) // cada salvamento soma 1 (concorrência otimista)
  weatherMorning    RdoWeather?
  weatherAfternoon  RdoWeather?
  weatherNight      RdoWeather?
  workableMorning   Boolean?    // praticável
  workableAfternoon Boolean?
  workableNight     Boolean?
  workStart         String?
  workEnd           String?
  productiveHours   Decimal?    @db.Decimal(5, 2)
  activitiesDone    String?
  activitiesStopped String?
  materialsReceived String?
  materialsUsed     String?
  visits            String?
  comments          String?
  createdById       String?
  submittedAt       DateTime?   // primeiro envio; nunca volta a null
  approvedAt        DateTime?
  approvedById      String?
  createdAt         DateTime    @default(now())
  updatedAt         DateTime    @updatedAt
  @@unique([obraId, number])
  @@unique([obraId, date])
  @@index([organizationId, obraId, date])
  @@index([organizationId, status])
  @@map("rdos")
}

model RdoLabor {            // mão de obra: empresa (própria ou empreiteiro) + função + quantidade
  id             String  @id @default(cuid())
  organizationId String
  rdoId          String
  supplierId     String? // Supplier, quando é empreiteiro e Suprimentos está instalado
  companyName    String? // nome da empresa como estava no dia (cópia; o Supplier pode mudar ou sumir)
  role           String  // função (pedreiro, servente…); nunca nome, CPF ou conta
  quantity       Int
  @@index([organizationId, rdoId])
  @@map("rdo_labor")
}

model RdoEquipment {
  id             String   @id @default(cuid())
  organizationId String
  rdoId          String
  assetId        String?  // Asset de Suprimentos, quando houver
  name           String   // cópia do nome, como no RdoLabor
  quantity       Int
  hours          Decimal? @db.Decimal(5, 2)
  @@index([organizationId, rdoId])
  @@map("rdo_equipment")
}

enum ObraOccurrenceKind { WEATHER NONCONFORMITY ACCIDENT OTHER }

model ObraOccurrence {
  id              String             @id @default(cuid())
  organizationId  String
  obraId          String
  date            DateTime           @db.Date
  kind            ObraOccurrenceKind
  description     String
  impactsSchedule Boolean            @default(false)
  impactDays      Int?
  impactsCost     Boolean            @default(false)
  impactValue     Decimal?           @db.Decimal(14, 2)
  resolvedAt      DateTime?
  createdById     String?
  createdAt       DateTime           @default(now())
  @@index([organizationId, obraId, date])
  @@map("obra_occurrences")
}

enum ObraFileKind { DOCUMENT PHOTO }

model ObraFile {             // documentos da obra e fotos do RDO e das ocorrências, sempre no armazenamento privado
  id             String       @id @default(cuid())
  organizationId String
  obraId         String
  rdoId          String?
  occurrenceId   String?
  kind           ObraFileKind
  name           String
  mime           String
  size           Int
  url            String       // referência private:
  takenAt        DateTime?    // data e hora informadas pelo aparelho (a compressão apaga o EXIF)
  deletedAt      DateTime?    // remoção lógica: foto de RDO que já foi aprovado sai só da tela
  uploadedById   String?
  createdAt      DateTime     @default(now())
  @@index([organizationId, obraId])
  @@index([organizationId, rdoId])
  @@map("obra_files")
}

model StatusTransition {     // histórico genérico de mudança de status (RDO agora; compras e outros depois)
  id             String   @id @default(cuid())
  organizationId String
  entity         String   // união de tipos no TS: "Rdo" (e as próximas)
  entityId       String
  from           String?
  to             String
  userId         String?
  note           String?
  snapshot       Json?    // na transição para APPROVED: o conteúdo aprovado (campos, mão de obra, equipamentos, ids das fotos)
  createdAt      DateTime @default(now())
  @@index([organizationId, entity, entityId, createdAt])
  @@map("status_transitions")
}
```

Colunas novas, só id, sem FK entre módulos (o padrão do `FinanceEntry`): `obraId String?` com índice
`(organizationId, obraId)` em **`FinanceEntry`**, **`PurchaseOrder`** e **`Task`**.

**Todo id recebido é conferido contra a empresa** (`tenantDb` + `findFirst`) antes de gravar: `obraId`, `companyId`,
`contactId`, `opportunityId`, `supplierId`, `assetId`, e `technicalLeadId`/`foremanId` precisam ser **membros** da
empresa (`membership`).

Migration por PR, aplicada pelo Eduardo no Supabase **antes** do merge (guia 07).

## 3. Telas e rotas

- `/app/obras` — lista: filtros por status, cliente e responsável, busca por nome/código; cartões no celular, tabela
  no desktop. Filtro **"Aguardando aprovação"**, que vira a fila da conta chefe: as obras com RDO enviado esperando.
- `/app/obras/new` e `/app/obras/[id]/edit` — formulário (só ADMIN+). CEP preenche o endereço (`address.ts`, já
  existe). `?opp=<id>` pré-preenche a partir da oportunidade.
- `/app/obras/[id]` — ficha com abas: **Geral**, **RDO**, **Ocorrências**, **Tarefas** (com o módulo `tasks`),
  **Documentos**, **Linha do tempo**. A aba Tarefas só aparece com `canUseScreen(ctx, "tasks")`.
- `/app/obras/[id]/rdo/[rdoId]` — RDO (criar/editar no celular).
- `/api/obras/[id]/files/[fileId]` — download/exibição de documento ou foto (`privateFileResponse`; imagem e PDF
  inline, o resto como anexo), tela conferida antes da linha (guia 05). Arquivo com `deletedAt` dá 404, sempre
  (nesta etapa nenhuma tela nem PDF mostra a versão aprovada; o snapshot só fica guardado como prova). "Ver a versão
  aprovada" fica para depois, com a rota aceitando `deletedAt` só quando o arquivo está no snapshot pedido.
- `/api/obras/[id]/files` (POST) — upload, com `declaredTooLarge` e `putPrivate`.
- `/api/obras/[id]/rdo/[rdoId]/document` — PDF do RDO pela página de impressão (`documentHtmlHeaders` +
  `AUTO_PRINT_SCRIPT`; as fotos pela rota acima, `img-src 'self'` já liberado no `DOCUMENT_CSP`).
- `/api/obras/[id]/rdo/document?from=&to=&fotos=` — PDF dos RDOs de um período (a medição do mês), os mesmos blocos
  em sequência. **Sem fotos por padrão** (22 RDOs × 20 fotos passariam de 100 MB no navegador); com `fotos=1`, no
  máximo 4 fotos por RDO. Se não couber no PR 3, vai para a etapa 5.

## 4. Painel "Geral"

Dias decorridos (desde `startDate`, contados em America/Sao_Paulo), RDOs (total, aguardando aprovação, data do
último), efetivo do último RDO e média dos 7 últimos (soma de `RdoLabor.quantity`), ocorrências abertas, tarefas
abertas da obra, mapa. Com a tela `finance`: despesas e receitas com `obraId` × `contractValue`. Com a tela
`supplies`: compras da obra em aberto. O **valor do contrato** aparece só para ADMIN+ ou para quem tem a tela
`finance` (o encarregado que faz o RDO não precisa dele).

## 5. RDO

**Data e fuso.** O "hoje" e a `date` do RDO são calculados em **America/Sao_Paulo** (o servidor roda em UTC: depois
das 21h de Brasília, o dia do servidor já é o seguinte). A `date` (`@db.Date`) é gravada como **meia-noite UTC do dia
de Brasília** (`new Date("AAAA-MM-DDT00:00:00Z")`), nunca como meia-noite local. Data futura é recusada. A data só pode mudar enquanto o RDO
nunca foi enviado (`submittedAt == null`).

**Um por dia por obra.** "Novo RDO" chama `getOrCreateRdo(obraId, date)` no servidor: acha pelo par `(obraId, date)`
ou cria; se duas chamadas criarem juntas e der P2002, refaz o `findFirst`. Número = maior + 1, com nova tentativa no
conflito do `@@unique([obraId, number])`.

**Regras pelo status da obra.** Sem RDO novo em `DONE` ou `ARCHIVED`. Em `PAUSED`, pode (a obra paralisada registra o
dia).

**Rascunho salvo sozinho, sem sobrescrever ninguém.**
- `saveRdo(id, version, campos)` faz `updateMany({ where: { id, status: "DRAFT", version } })` com `version + 1` e
  troca as linhas de mão de obra e equipamentos na mesma transação. `count === 0` = alguém salvou antes: responde
  `conflict` ("alguém editou este RDO; recarregue").
- O cliente manda **um salvamento por vez**, juntando as mudanças, para dois autosaves da mesma pessoa não brigarem.
- Uma cópia do texto fica no `localStorage` (chave `obraId + data`, com try/catch) até o servidor confirmar. Quando o
  sinal volta: `getOrCreateRdo` e depois `saveRdo` com a `version`.
- Se esse envio responde `conflict`, a cópia local **não** é descartada: a tela mostra "Há alterações suas não
  enviadas", com o texto à mão para a pessoa copiar ou reaplicar sobre a versão nova. A cópia só sai quando a pessoa
  reaplica ou descarta de propósito.

**Copiar do dia anterior.** Botão que traz a mão de obra e os equipamentos do RDO anterior da mesma obra para o
rascunho de hoje (o maior ganho de tempo no celular).

**Estados e histórico.**
- `DRAFT → SUBMITTED` (quem tem a tela; grava `submittedAt` no primeiro envio) → `APPROVED` (ADMIN+).
- `SUBMITTED → DRAFT` (ADMIN+ devolve, com motivo) e `APPROVED → DRAFT` (ADMIN+ reabre, com motivo).
- Edição só em `DRAFT`. O mapa de transições permitidas fica em código (`src/lib/obras/rdo-status.ts`, puro).
- **`transition()`** (helper único, `src/lib/status/transition.ts`): `updateMany({ where: { id, status: from } })`
  com `version + 1`; `count === 0` = alguém já mudou (`conflict`, sem aprovação dupla); grava o `StatusTransition` na
  mesma transação. Como a versão também sobe, a aba antiga de quem editava recebe `conflict` depois de qualquer
  mudança de status, e não só depois de um salvamento.
- Na transição para `APPROVED`, o `StatusTransition` guarda o **snapshot** do conteúdo aprovado (campos, mão de obra,
  equipamentos e ids das fotos), para a versão aprovada continuar existindo depois de uma reabertura.

**Excluir.** Só o RDO que **nunca foi enviado** (`submittedAt == null`), por quem criou ou por ADMIN+. Depois do
primeiro envio, nunca se exclui: o caminho é devolver ou reabrir. Dia sem trabalho vira um RDO "não praticável".
Ordem: apaga a linha no banco primeiro, os arquivos no armazenamento depois.

**Fotos.**
- Comprimidas no aparelho (lado maior ~1600 px, JPEG ~0,7), uma a uma, com nova tentativa, separadas do salvamento
  do formulário. Até **20 por RDO**, contando só as fotos ativas (sem `deletedAt`), para um RDO reaberto poder trocar
  fotos; teto de 2 MB por arquivo; e `obraPhotosPerMonth` por empresa, contando **todas** as fotos enviadas no mês de
  Brasília, inclusive as removidas (senão "remover e subir de novo" fura o limite).
- O servidor confere os **bytes iniciais** (JPEG, PNG ou WebP) para `kind = PHOTO`, não só o tipo declarado.
- HEIC: se o canvas não decodificar, mostra o erro; o original nunca sobe.
- `takenAt` vem do aparelho, à parte (a compressão apaga o EXIF).
- Remover foto: só em `DRAFT`. A linha **sempre** fica, com `deletedAt` (o limite do mês conta as removidas, e a rota
  de arquivo responde 404). O arquivo sai do armazenamento quando **nenhum snapshot de aprovação lista a foto**, e fica
  quando algum lista. Excluir um RDO nunca enviado faz o mesmo com as fotos dele: linhas com `deletedAt` e `rdoId` nulo
  (a chave `obra_files.rdoId → rdos` é RESTRICT), arquivos apagados. *(Ajustado no PR 2b, 02/12/2026: a versão
  anterior mandava apagar a linha, o que tirava a foto da contagem do mês.)*

**Clima.** Manhã, tarde e noite (claro, nublado, chuva, tempestade) + praticável, **preenchidos por quem faz o RDO**.
O clima automático ficou fora: a API gratuita do Open-Meteo é só para uso não comercial (o nosso é comercial) e
exige atribuição. **Decisão do Eduardo em 01/12/2026: o clima fica manual.** Se um dia mudar, entra com assinatura
paga ou outro serviço, sem mexer no modelo de dados.

**Avisos** (o model `Notification` já existe): RDO enviado avisa os ADMIN+ da empresa; RDO devolvido ou reaberto
avisa o autor, com o motivo.

**PDF:** cabeçalho da obra (com a ART, se houver), campos, mão de obra, equipamentos, fotos e quem enviou e aprovou.

**LGPD e trabalhista:** o RDO registra função × quantidade, nunca nome, CPF ou conta. Não é ponto e não se chama
"ponto" em lugar nenhum.

## 6. Ocorrências, documentos, tarefas e linha do tempo

- **Ocorrências:** data, tipo, descrição, fotos (`ObraFile` com `occurrenceId`), impacto em prazo (dias) e em custo
  (valor), "resolvida" (com data). Quem tem a tela cria, edita, resolve, reabre e mexe nas fotos (até **10** por
  ocorrência, no mesmo `obraPhotosPerMonth`); **excluir** é do autor ou de ADMIN+, com as fotos soltas (linha com
  `deletedAt`, `occurrenceId` nulo) e os arquivos apagados. *(Detalhado no PR 3a, 02/12/2026.)*
- **Documentos:** upload livre na obra (PDF, imagem, Office), até 10 MB cada, privados. Excluir: quem enviou ou
  ADMIN+, de verdade (a linha e depois o arquivo), porque documento não entra em snapshot.
- **Tarefas** (com a tela `tasks`, `canUseScreen`): a lista de tarefas com `obraId` e "Nova tarefa nesta obra", pelo `TasksManager`
  com a obra fixa (o mesmo componente que já aparece na oportunidade e no contato).
- **Linha do tempo:** consulta derivada, sem tabela própria: criação da obra, RDOs (envio, devolução, aprovação,
  reabertura pelo `StatusTransition`), ocorrências, documentos. Ordem decrescente, paginada.

## 7. Mapa

- **Coordenadas, nesta ordem:**
  1. a BrasilAPI CEP v2, que o `address.ts` já chama, às vezes devolve `location.coordinates`: usar quando vier;
  2. senão, Nominatim (OpenStreetMap) pelo `safeFetch`, com User-Agent que identifica o app,
     `MetodoAI/1.0 (+https://metodotia.com)`, sem dado de usuário.
- **Limite do Nominatim:** 1 requisição por segundo **para o app inteiro** (política da OSMF). Limitador na Upstash
  com chave global (`geocode:all`, 1/s), que **fecha** em caso de falha: limitado ou Upstash fora = não geocodifica e
  tenta de novo no próximo salvamento. É política de terceiro, não proteção nossa.
- Geocodifica ao salvar a obra quando o endereço muda. Falhou: a obra fica sem coordenadas e sem mapa, sem erro.
- **Mapa:** embed do OpenStreetMap, carregado **só no clique** (o iframe envia à OSM o IP de quem abre e as
  coordenadas, e a obra pode ser a casa de um cliente pessoa física), e link "Abrir no mapa". Sem biblioteca nova. A
  atribuição (ODbL) já vem no embed. Guia 05: se um dia entrar CSP global nas páginas, ela precisa de `frame-src` para
  `www.openstreetmap.org`.
- A montagem das URLs (BrasilAPI e Nominatim) fica em funções puras, testadas no `check:obras`.

## 8. Ligações

- **Compras, lançamentos e tarefas:** campo "Obra" (seletor) nos formulários, só com o módulo ativo e a tela `obras`;
  o servidor confere que a obra é da empresa.
- **Oportunidade ganha → obra:** na oportunidade com status ganho, botão "Criar obra" (ADMIN+, módulo e tela `obras`),
  que abre `/app/obras/new?opp=<id>` com nome, cliente, contato e valor.

## 9. Erros

- Sem a tela: 403 nas rotas, `unauthorized` nas actions. Sem papel (criar/editar obra, aprovar, devolver, reabrir):
  `forbidden`.
- Id de outra empresa (obra, RDO, cliente, contato, fornecedor, ativo, oportunidade) ou responsável que não é membro:
  404/`not_found` ou `invalid`, sem revelar nada do registro alheio.
- Editar RDO fora de `DRAFT`: `locked`. Salvamento ou transição que outra pessoa já fez: `conflict`. Data futura ou
  data alterada depois do envio: `invalid`. RDO novo em obra concluída ou arquivada: `closed`. Excluir RDO já enviado:
  `locked`.
- Upload acima do limite ou tipo não aceito (inclusive bytes que não batem com o tipo): `size`/`type`; foto além de 20:
  `count`; além do limite do mês: `quota`.

## 10. Testes

- `npm run check:obras` (puro): transições permitidas do RDO; "hoje" em America/Sao_Paulo (caso às 22h de Brasília,
  que em UTC já é o dia seguinte: a `date` sai como meia-noite UTC do dia de Brasília) e recusa de data futura; numeração; validação dos campos; URLs da BrasilAPI e do
  Nominatim; reconhecimento dos bytes de JPEG/PNG/WebP.
- `check:isolation`: casos para `Obra`, `Rdo`, `RdoLabor`, `RdoEquipment`, `ObraOccurrence`, `ObraFile`,
  `StatusTransition`.
- Ponta a ponta no servidor local (dados só no Postgres local): admin cria obra; membro abre o RDO do dia duas vezes
  (o mesmo RDO), salva, outra sessão salva com a versão velha (`conflict`), envia; admin aprova (snapshot gravado);
  edição travada; reabertura registrada com a versão aprovada preservada; RDO enviado não se exclui; segundo RDO no
  mesmo dia é o mesmo registro; RDO em obra arquivada recusado; membro não cria obra; outra empresa 404; responsável
  de fora da empresa recusado; foto sobe privada e abre pela rota; arquivo com bytes falsos recusado; avisos gerados;
  PDF abre.
- Mapa no teste local com servidores falsos em 127.0.0.1 e a Upstash falsa (nada de rede externa no teste).
- Tela no celular (360 px) no Chrome de automação, com a autorização do Eduardo.
- As cinco checagens do `CLAUDE.md`.

## 11. Entrega

1. **PR 1 — módulo e obra:** módulo em prévia, tela, menu, `Obra`, `ObraFile` (documentos), lista, cadastro, ficha com
   Geral e Documentos, rota de arquivos, validação de todos os ids, obra só arquivada (nunca apagada).
2. **PR 2 — RDO:** `Rdo`, `RdoLabor`, `RdoEquipment`, `StatusTransition` + `transition()`, `getOrCreateRdo`, salvamento
   com versão, copiar do dia anterior, estados com snapshot, fotos (`obraPhotosPerMonth` no LIMITS), avisos, PDF do RDO,
   filtro "Aguardando aprovação" na lista.
3. **PR 3 — o resto da etapa:** ocorrências, aba Tarefas, linha do tempo, mapa, `obraId` em
   `FinanceEntry`/`PurchaseOrder`/`Task`, "Criar obra" na oportunidade, PDF por período.

Cada PR: migration aplicada antes do merge, i18n pt/en com as mesmas chaves, guias 03/04/05/06 e README §7 no mesmo
commit, auditor antes do merge.

## Fora desta etapa

Tudo das etapas 2 a 8; clima automático (licença); acesso por obra (encarregado vendo só as dele); RDO 100% offline
(fila de fotos em IndexedDB, PWA), que só entra se o teste no canteiro pedir; migração dos dados do sistema atual.
