# Módulo Obras — etapa 1 (Obra + RDO) — design

Data: 01/12/2026. Pedido do Eduardo: um módulo de gestão de obras que substitua, no grupo, o ERP de obras que usam
hoje (o "manual funcional" que o chefe mandou é a referência). O escopo e a ordem foram debatidos com o auditor e
aprovados pelo Eduardo em 01/12/2026.

**Nome:** o módulo se chama **Obras** na tela, no código (`obras`), na i18n, nos commits e nos PRs. O ERP de
referência é marca de terceiro e o repositório é público: o nome dele não aparece em lugar nenhum.

## Roteiro (todas as etapas)

O grupo usa o ERP de referência inteiro, então o roteiro cobre tudo. A ordem vem do uso diário (RDO, compras e
financeiro todo dia; orçamento uma vez por obra nova) e das dependências entre as partes. Cada etapa tem a sua
spec, o seu plano e os seus PRs, e é usável sozinha.

1. **Obra + RDO** (este documento): cadastro, lista, ficha e painel da obra; RDO no celular; ocorrências; linha do
   tempo; documentos; mapa; clima automático; campo "Obra" em compras, lançamentos e tarefas; "Criar obra" na
   oportunidade ganha.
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
exportação (Excel/CSV) do sistema atual. Fora desta etapa.

## Quem usa (como é hoje)

- A "conta chefe" (Amanda) cria o trabalho e as tarefas: **OWNER/ADMIN criam, editam e arquivam obras**.
- O funcionário (João) mexe no RDO e na documentação: **quem tem a tela `obras` faz RDO, ocorrências e documentos**.
- **Aprovar e reabrir RDO:** OWNER/ADMIN (`hasRole(ctx.role, "ADMIN")`).
- **Acesso:** todos com a tela veem todas as obras da empresa. Restringir por obra fica para depois, se precisar.

## 1. Módulo e permissões

- `src/config/modules.ts`: módulo `obras` (nome "Obras", ícone `HardHat`, categoria `operacao`, preço simulado
  **R$ 149**), `dependsOn: []`, `integratesWith: ["supplies", "finance", "hr", "crm", "tasks"]`, `screens: ["obras"]`,
  `unlocks: ["obras"]` (nova `Feature`).
- `src/config/screens.ts`: tela gateável `obras`. Menu: grupo novo "Obras" com `/app/obras`.
- Layout `/app/obras`: `requireScreen(ctx, "obras")` + `requireModule(ctx, "obras")`. Toda action e rota repete
  `canUseScreen(ctx, "obras")` (guias 04 e 05); as que só o admin faz conferem também `hasRole(ctx.role, "ADMIN")`.
- Ligações com outros módulos: o servidor resolve `hasModule` **e** `canUseScreen` e passa por prop. O painel só
  mostra valores do Financeiro a quem tem a tela `finance`; compras, a quem tem `supplies`.
- Desinstalar = `DORMANT` (nada é apagado). O campo "Obra" some das telas de compras, lançamentos e tarefas quando o
  módulo não está ativo; a coluna fica.

## 2. Dados (Prisma)

Toda tabela nova tem `organizationId`, entra em `TENANT_MODELS` (`src/lib/tenant-db.ts`) e ganha caso no
`check:isolation`. Trabalho por id com `findFirst` + `updateMany`/`deleteMany` (sem `upsert`).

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
  technicalLeadId String?    // userId do responsável técnico
  foremanId       String?    // userId do encarregado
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
  id                String      @id // gerado no cliente (UUID) para o salvamento ser idempotente
  organizationId    String
  obraId            String
  number            Int         // sequencial por obra
  date              DateTime    @db.Date
  status            RdoStatus   @default(DRAFT)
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
  submittedAt       DateTime?
  approvedAt        DateTime?
  approvedById      String?
  createdAt         DateTime    @default(now())
  updatedAt         DateTime    @updatedAt
  @@unique([obraId, number])
  @@unique([obraId, date])
  @@index([organizationId, obraId, date])
  @@map("rdos")
}

model RdoLabor {            // mão de obra: empresa (própria = null, ou empreiteiro) + função + quantidade
  id             String  @id @default(cuid())
  organizationId String
  rdoId          String
  supplierId     String? // Supplier, quando é empreiteiro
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
  name           String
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
  uploadedById   String?
  createdAt      DateTime     @default(now())
  @@index([organizationId, obraId])
  @@index([organizationId, rdoId])
  @@map("obra_files")
}

model StatusTransition {     // histórico genérico de mudança de status (RDO agora; compras e outros depois)
  id             String   @id @default(cuid())
  organizationId String
  entity         String   // "Rdo"
  entityId       String
  from           String?
  to             String
  userId         String?
  note           String?
  createdAt      DateTime @default(now())
  @@index([organizationId, entity, entityId, createdAt])
  @@map("status_transitions")
}
```

Colunas novas, só id, sem FK entre módulos (o padrão do `FinanceEntry`): `obraId String?` com índice
`(organizationId, obraId)` em **`FinanceEntry`**, **`PurchaseOrder`** e **`Task`**. A action que grava confere que a
obra é da empresa (`tenantDb` + `findFirst`).

Migration única por PR, aplicada pelo Eduardo no Supabase **antes** do merge (guia 07).

## 3. Telas e rotas

- `/app/obras` — lista: filtros por status, cliente e responsável, busca por nome/código; cartões no celular, tabela
  no desktop; contador de RDOs aguardando aprovação.
- `/app/obras/new` e `/app/obras/[id]/edit` — formulário (só ADMIN+). CEP preenche o endereço (`address.ts`, já
  existe). `?opp=<id>` pré-preenche a partir da oportunidade.
- `/app/obras/[id]` — ficha com abas: **Geral**, **RDO**, **Ocorrências**, **Documentos**, **Linha do tempo**.
- `/app/obras/[id]/rdo/[rdoId]` — RDO (criar/editar no celular).
- `/api/obras/[id]/files/[fileId]` — download/exibição de documento ou foto (`privateFileResponse`; imagem e PDF
  inline, o resto como anexo), tela `obras`, tela conferida antes da linha (guia 05).
- `/api/obras/[id]/files` (POST) — upload, com `declaredTooLarge` e `putPrivate`.
- `/api/obras/[id]/rdo/[rdoId]/document` — PDF do RDO pela página de impressão (`documentHtmlHeaders` +
  `AUTO_PRINT_SCRIPT`; as fotos pela rota acima, `img-src 'self'` já liberado no `DOCUMENT_CSP`).

## 4. Painel "Geral"

Dias decorridos (desde `startDate`), RDOs (total, aguardando aprovação, data do último), efetivo do último RDO e média
dos 7 últimos (soma de `RdoLabor.quantity`), ocorrências abertas, tarefas abertas da obra, mapa. Com a tela `finance`:
despesas e receitas com `obraId` × `contractValue`. Com a tela `supplies`: compras da obra em aberto.

## 5. RDO

- **Um por dia** por obra (`@@unique([obraId, date])`); número = maior + 1, com nova tentativa no conflito do
  `@@unique([obraId, number])`.
- **Rascunho salvo sozinho:** o cliente gera o id (UUID) ao abrir um RDO novo; `saveRdoDraft(id, obraId, data)`
  cria na primeira vez e atualiza nas seguintes, só em `DRAFT` e só da mesma obra. Reenviar não duplica. Uma cópia
  do texto fica no `localStorage` (com try/catch) até o servidor confirmar.
  O id precisa ser um UUID válido; se ele já existir (de outra empresa ou de outra obra), o `create` falha pelo
  `@id` único e a action responde `conflict`, sem revelar nada do registro alheio.
- **Excluir RDO:** só em `DRAFT`, por quem criou ou por ADMIN+; as fotos saem do armazenamento junto.
- **Estados:** `DRAFT → SUBMITTED` (quem tem a tela) → `APPROVED` (ADMIN+). `SUBMITTED → DRAFT` (ADMIN+ devolve, com
  motivo) e `APPROVED → DRAFT` (ADMIN+ reabre, com motivo). Edição só em `DRAFT`. O mapa de transições permitidas
  fica em código (`src/lib/obras/rdo-status.ts`, puro).
- **`transition()`** (helper único, `src/lib/status/transition.ts`): `updateMany({ where: { id, status: from } })`;
  `count === 0` = alguém já mudou (recusa, sem aprovação dupla); grava o `StatusTransition` na mesma transação.
- **Mão de obra:** linhas de empresa (própria ou empreiteiro, `Supplier` se Suprimentos estiver instalado; senão texto)
  + função + quantidade. **Equipamentos:** nome + quantidade + horas, com `Asset` opcional.
- **Clima:** manhã, tarde e noite (claro, nublado, chuva, tempestade) + praticável. A sugestão vem do clima automático
  (§7) e quem preenche confirma.
- **Fotos:** comprimidas no aparelho (lado maior ~1600 px, JPEG ~0,7), uma a uma, com nova tentativa, separadas do
  salvamento do formulário; até **20 por RDO**, teto de 2 MB por arquivo no servidor; `takenAt` informado pelo
  aparelho. Removíveis só em `DRAFT`.
- **PDF:** cabeçalho da obra, campos, mão de obra, equipamentos, fotos e quem enviou/aprovou.
- **LGPD e trabalhista:** o RDO registra função × quantidade, nunca nome, CPF ou conta. Não é ponto e não se chama
  "ponto" em lugar nenhum.

## 6. Ocorrências, documentos e linha do tempo

- **Ocorrências:** data, tipo, descrição, fotos (`ObraFile` com `occurrenceId`), impacto em prazo (dias) e em custo
  (valor), "resolvida" (com data). Quem tem a tela cria e resolve.
- **Documentos:** upload livre na obra (PDF, imagem, Office), até 10 MB cada, privados.
- **Linha do tempo:** consulta derivada, sem tabela própria: criação da obra, RDOs (envio, aprovação, reabertura pelo
  `StatusTransition`), ocorrências, documentos. Ordem decrescente, paginada.

## 7. Mapa e clima automático

- **Geocodificação** ao salvar a obra quando o endereço muda: Nominatim (OpenStreetMap) pelo `safeFetch`, com
  User-Agent genérico do app (sem dados do usuário), no máximo 1 por segundo. Falhou: a obra fica sem coordenadas e
  sem mapa, sem erro para o usuário.
- **Mapa:** embed do OpenStreetMap na ficha (carregado sob demanda) e link "Abrir no mapa". Sem biblioteca nova.
- **Clima:** Open-Meteo (sem chave) pelo `safeFetch`, para a data do RDO e as coordenadas da obra; o código WMO de
  cada período (06–12, 12–18, 18–24) vira claro/nublado/chuva/tempestade. Sem coordenadas ou sem resposta: sem
  sugestão.
- Mapeamento WMO → `RdoWeather` e a montagem das URLs ficam em funções puras, testadas no `check:obras`.

## 8. Ligações

- **Compras, lançamentos e tarefas:** campo "Obra" (seletor) nos formulários, só com o módulo ativo e a tela `obras`;
  o servidor confere que a obra é da empresa.
- **Oportunidade ganha → obra:** na oportunidade com status ganho, botão "Criar obra" (ADMIN+, módulo e tela `obras`),
  que abre `/app/obras/new?opp=<id>` com nome, cliente, contato e valor.

## 9. Erros

- Sem a tela: 403 nas rotas, `unauthorized` nas actions. Sem papel (criar/editar obra, aprovar RDO): `forbidden`.
- RDO de outra obra ou de outra empresa: 404/`not_found`. Editar RDO fora de `DRAFT`: `locked`. Transição que outra
  pessoa já fez: `conflict`. Segundo RDO no mesmo dia: `duplicate_date`.
- Upload acima do limite ou tipo não aceito: `size`/`type`; foto além de 20: `count`.

## 10. Testes

- `npm run check:obras` (puro): transições permitidas do RDO, mapeamento WMO, URLs do Nominatim e do Open-Meteo,
  numeração, validação dos campos.
- `check:isolation`: casos para `Obra`, `Rdo`, `RdoLabor`, `RdoEquipment`, `ObraOccurrence`, `ObraFile`,
  `StatusTransition`.
- Ponta a ponta no servidor local (dados só no Postgres local): admin cria obra; membro cria RDO, salva rascunho duas
  vezes com o mesmo id (sem duplicar), envia; admin aprova; edição travada; reabertura registrada; segundo RDO no mesmo
  dia recusado; membro não cria obra; outra empresa 404; foto sobe privada e abre pela rota; PDF abre.
- Mapa e clima no teste local com servidores falsos em 127.0.0.1 (nada de rede externa no teste).
- Tela no celular (360 px) no Chrome de automação, com a autorização do Eduardo.
- As cinco checagens do `CLAUDE.md`.

## 11. Entrega

1. **PR 1 — módulo e obra:** módulo, tela, menu, `Obra`, `ObraFile` (documentos), `StatusTransition`, lista, cadastro,
   ficha com Geral e Documentos, rota de arquivos.
2. **PR 2 — RDO:** `Rdo`, `RdoLabor`, `RdoEquipment`, rascunho salvo, estados e `transition()`, fotos, PDF.
3. **PR 3 — o resto da etapa:** ocorrências, linha do tempo, mapa, clima, `obraId` em `FinanceEntry`/`PurchaseOrder`/
   `Task`, "Criar obra" na oportunidade.

Cada PR: migration aplicada antes do merge, i18n pt/en com as mesmas chaves, guias 03/04/05/06 e README §7 no mesmo
commit, auditor antes do merge.

## Fora desta etapa

Tudo das etapas 2 a 8; acesso por obra (encarregado vendo só as dele); RDO 100% offline (fila de fotos em IndexedDB,
PWA), que só entra se o teste no canteiro pedir; migração dos dados do sistema atual.
