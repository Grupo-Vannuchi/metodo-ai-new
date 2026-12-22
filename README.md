# MétodoAI

Plataforma **SaaS modular** de CRM/ERP multi-tenant para PMEs brasileiras: o cliente instala só os módulos que precisa (CRM, Financeiro, RH, Suprimentos, Obras e Orçamentos (em prévia), Marketing, Atendimento WhatsApp, IA, Tarefas, Baixador) e cada um soma na mensalidade. Uma conta pode ter **várias empresas**, com dados isolados.

> **Este README é o documento de handoff.** Foi escrito para um dev novo conseguir rodar, entender a arquitetura e fazer deploy do zero. Leia a seção **Runbook de produção** com atenção — ela concentra o conhecimento operacional que mais dá dor de cabeça.

- **Repositório:** `Grupo-Vannuchi/metodo-ai-new`
- **Branches:** `feature/<nome>` ou `fix/<nome>` a partir da `main`, com PR para a `main` = produção (deploy sai da `main`). A `dev` não é usada desde 01/10/2026. Fluxo completo: [docs/guia/07-como-trabalhamos.md](docs/guia/07-como-trabalhamos.md).
- **Node:** ≥ 20.9

---

## 1. O que é o produto (visão atual)

O MétodoAI **deixou de ser um SaaS de planos fixos** e virou uma **plataforma modular** ("MetodoLoja"):

- O núcleo é "cru" (sem funções de negócio). O cliente **compra módulos na Loja** (`/app/loja`) e cada módulo habilita telas/funções e soma um preço na mensalidade (cobrança **simulada** — não há gateway de pagamento real ainda).
- **Multi-empresa:** uma conta (o usuário **dono**) pode ter até 5 empresas (`Organization`), cada uma com dados totalmente isolados (funil, financeiro, RH…). O seletor de empresas fica na sidebar (só para o dono).
- **Módulos são comprados na conta** (`AccountModule`), cobrados 1× e **instaláveis em qualquer empresa** sem custo extra (`OrganizationModule` = ativo naquela empresa).
- **IA (copiloto)** consegue consultar dados de qualquer empresa da conta a partir de qualquer ponto.

### Módulos (registro em `src/config/modules.ts`)

| id | Nome | Telas | Observações |
|---|---|---|---|
| `crm` | CRM Comercial | crm, proposals, contacts, companies | Funil Kanban, oportunidades, propostas, metas, automações |
| `finance` | Financeiro | finance | Lançamentos, fluxo de caixa, DRE |
| `hr` | Pessoas (RH) | hr | Funcionários, folha, férias, documentos |
| `supplies` | Suprimentos | supplies | Estoque, solicitações e compras com aprovação e histórico de preços, patrimônio, manutenção, equip. de clientes |
| `marketing` | Marketing | campaigns, prospecting | Campanhas WhatsApp/e-mail, prospecção (Google Places) |
| `inbox` | Atendimento WhatsApp | inbox | Caixa de entrada multi-conversa (Evolution) + Conversas (Oficial) pela Cloud API — piloto |
| `ia` | Inteligência Artificial | — | Copiloto no sistema + agente que responde no WhatsApp |
| `tasks` | Tarefas | tasks | To-do da equipe (grátis) |
| `downloader` | Baixador | downloader | Baixa vídeos IG/X/YouTube por link (MVP, ver §7) |
| `obras` | Obras | obras | Obras, cronograma (em até 4 níveis, na tela ou por planilha), documentos, o diário de obra (RDO) com fotos e PDF, ocorrências, solicitações de compra, o custo por atividade, linha do tempo e a obra em tarefas, lançamentos e compras. **Em prévia:** só para as empresas de `PREVIEW_MODULES_ORG_IDS` (ver §7) |
| `orcamentos` | Orçamentos | orcamentos, sinapi | Tabelas SINAPI por mês, estado e regime; o orçamento (código, cliente, tabela, BDI e Impostos) e o padrão da empresa; a montagem, a proposta e o previsto da obra chegam nos PRs seguintes. **Em prévia** (ver §7) |

---

## 2. Stack

| Camada | Tecnologia |
|---|---|
| Framework | **Next.js 16** (App Router, Server Components, Server Actions) |
| Linguagem | **TypeScript** (strict) |
| UI | **Tailwind CSS v4** (`@theme`, dark por classe `.dark`), **lucide-react** |
| Formulários | **react-hook-form** + **zod 4** |
| Banco | **PostgreSQL** + **Prisma 6** (client Rust-free) |
| i18n | **next-intl 4** (pt/en) — chaves em `src/messages/{pt,en}.json` |
| Auth | **jose** (JWT HS256, cookie de sessão) + **bcryptjs**; OAuth Google/Microsoft/LinkedIn |
| Jobs/Cache | **Upstash QStash** (jobs, opcional) + **Upstash Redis** (limites de tentativas; sem ele nenhum limite vale, ver §8) |
| Storage | **Supabase Storage** (mídia do inbox, bucket público `media`) em produção. Vercel Blob fica só como alternativa antiga, e no desenvolvimento a mídia vai para o disco (`.media/`). A escolha é pelo env, em `src/lib/storage/blob.ts`. **Arquivos privados** (os documentos de funcionário do RH, desde 24/11/2026, e os anexos de oportunidade, proposta, tarefa e e-mail em massa, desde a mudança de 01/12/2026) vão para o bucket `private` do Supabase (ou `.media-private/` no disco): a linha guarda uma referência `private:…`, nunca uma URL (o e-mail guarda só a chave), e o arquivo só sai por uma rota que confere login, empresa e a tela (`/api/hr/documents/[id]` e `/api/{opportunities,proposals,tasks}/[id]/attachments/[attachmentId]`, pelo `privateFileResponse` de `src/lib/storage/serve.ts`); o anexo do e-mail só é lido pelo despachante. O bucket é criado sozinho, e o código se recusa a gravar se alguém o tornar público. Nenhum documento de RH ficou no bucket público (a consulta em produção de 01/12/2026 deu 0); os anexos de antes vão ao privado pelo comando único de §8 ("Anexos: mover os antigos para o privado"). Ficam **públicos**, porque quem recebe precisa abrir: as imagens do corpo do e-mail e dos modelos de proposta, as fotos de perfil e as mídias das conversas |
| E-mail | **Resend** (conta da plataforma): transacional (verificação, convites, reset) e o submenu E-mail (envio em massa, com domínio próprio de cada empresa) |
| IA | **Anthropic** (copiloto/agente) + **OpenAI** (transcrição de áudio, imagens) |
| WhatsApp | **Evolution API** (não-oficial) numa **VPS separada** + **WhatsApp Cloud API** direto na Meta (piloto) |

---

## 3. Arquitetura

### 3.1 Multi-tenancy (isolamento por empresa)
- **Toda tabela de negócio carrega `organizationId`** e é filtrada por ela. A regra é sagrada — nunca consulte tabela de negócio sem o filtro de org.
- A DAL (`src/lib/queries/*`) usa `tenantDb(orgId)` (`src/lib/tenant-db.ts`) — um Prisma `$extends` que injeta a org em `create`/`where`. O que o extends não cobre (`findUnique`/`update`/`delete`/`upsert`) usa `findFirst` + `updateMany`/`deleteMany` filtrando por `{ id }`.
- Contextos de sistema (webhooks, jobs) usam o `prisma` cru com `organizationId` explícito.
- `npm run check:isolation` prova que o Postgres respeita um filtro de `organizationId` — não que
  `tenantDb`, a DAL ou as actions estão de fato passando esse filtro (o script usa Prisma cru, sem
  passar por nenhum dos dois). Vermelho é sinal real de fronteira furada; verde não garante que a
  aplicação isola. Detalhe em [docs/guia/03-multi-tenancy.md](docs/guia/03-multi-tenancy.md).

### 3.2 Conta & multi-empresa
- **Conta = usuário dono.** `Organization.ownerId` aponta pro dono. "Empresas da conta" = orgs com aquele `ownerId`.
- **Multi-membership:** um usuário pode ter várias `Membership` (o `@@unique([userId])` foi removido). Na prática, só o **dono** cria/alterna empresas (via `createCompany`/`switchCompany` em `src/app/actions/account-companies.ts`); convidados continuam em uma empresa só (o convite bloqueia multi-org).
- `getOrgContext()`/`requireOrgContext()` (`src/lib/tenant.ts`) resolvem a org ativa da sessão, o papel, o template de acesso, as telas permitidas, **os módulos instalados**, o `accountOwnerId` e `isAccountOwner`.
- Trocar de empresa = re-selar o cookie de sessão com outro `organizationId`.
- **E-mail de login sem diferenciar maiúsculas.** Desde 27/11/2026 todo e-mail de usuário é gravado em minúsculas
  (os esquemas zod de cadastro, login, convite e troca de e-mail convertem; os provedores OAuth já convertiam). Contas
  antigas podem ter maiúsculas, e o `@unique` do `User.email` diferencia, então **toda busca de usuário por e-mail passa
  por `src/lib/user-email.ts`** (`findUserIdByEmail`, `isEmailTaken`), nunca por `findUnique({ where: { email } })`.
  Antes disso, o cadastro e o login social criavam uma segunda conta para a mesma caixa.

### 3.3 Sistema modular & gating
- **Fonte única:** `src/config/modules.ts` (registro dos módulos, telas, dependências, detalhes da Loja) e `src/config/limits.ts` (limites globais — não há mais planos).
- **Comprar** (conta): `AccountModule (ownerUserId, moduleId)` → cobrado 1×. **Instalar** (empresa): `OrganizationModule (organizationId, moduleId, status ACTIVE|DORMANT)`. Desinstalar = DORMANT (dados preservados).
- Gating de tela: `hasModule(ctx.modules, id)` / `requireModule` + `availableScreens()`. Gating de feature: `hasFeatureByModules` / `assertFeatureByModules`.
- **Gating cross-módulo:** uma opção que depende de outro módulo só aparece se ele estiver instalado (ex.: "lançar no Financeiro" em Compras/Folha; anexos do mural/chat só de módulos instalados). Padrão: o server resolve `hasModule(...)` e passa como prop pro client.

### 3.4 Controle de acesso (por membro)
- `src/config/screens.ts` lista as telas gateáveis. `src/lib/access.ts` resolve as telas permitidas a partir do `AccessTemplate` do membro; OWNER/ADMIN têm acesso livre. Protege nav + `layout.tsx`/`page.tsx` de cada tela (`requireScreen`).
- Nav final = `allowedScreens ∩ availableScreens(modules)`.

### 3.5 Modelo de dados (Prisma) — principais
`Organization` (com `ownerId`), `User`, `Membership`, `AccountModule`, `OrganizationModule`, `AccessTemplate`, `Invitation`, `AuthToken`, `Account` (OAuth), `UserProfile` · CRM: `Company`, `Contact`, `ContactFolder`, `ContactFolderLink`, `Pipeline`, `Stage`, `Opportunity`, `ProductService`, `Automation`, `Goal` · Financeiro: `FinanceEntry`, `FinanceCategory` · RH: `Employee`, `PayrollRun`, `TimeOff` · Suprimentos: `SupplyItem`, `PurchaseOrder`, `Asset`, `MaintenanceEvent`, `Supplier`, `ClientEquipment` · Marketing: `MessageTemplate`, `Campaign`, `CampaignRecipient`, `ExtractionJob`, `ExtractedLead` · Inbox: `IntegrationConnection`, `Conversation`, `Message`, `WhatsappAgent` · Colaboração: `TeamChat*`, `FeedPost*`, `Notification`, `PinnedItem` · `AuditLog`.

---

## 4. Estrutura de pastas

```
src/
  app/[locale]/
    (auth)/            # login, cadastro, verify, verify-email, invite, reset
    app/               # o produto (dashboard, crm, finance, hr, supplies,
                       #   campaigns, prospecting, inbox, feed, downloader,
                       #   loja, settings/*, hr/*, supplies/*, crm/* ...)
    api/               # webhooks (evolution/genérico), cron, jobs, inbox,
                       #   assistant, downloader/fetch, team-chat, ...
    (landing/pricing/privacy)  # vitrine pública + Política de Privacidade (URL da Meta)
  components/          # UI por domínio (app, crm, finance, hr, supplies,
                       #   campaigns, inbox, downloader, modules, settings, ...)
  config/              # modules.ts, limits.ts, screens.ts (FONTES DE VERDADE)
  lib/
    queries/           # DAL por domínio (sempre via tenantDb)
    tenant.ts, tenant-db.ts, access.ts, session.ts, env.ts
    integrations/      # channels (evolution/email), crypto, evolution-creds
    downloader/        # resolvers YouTube/X/Instagram
    assistant/         # copiloto: tools, system prompt, threads
    whatsapp/          # inbound parser + ingest + media; group-add/ (contatos
                       #   do CRM num grupo: regras, executor, serviço)
  messages/            # pt.json, en.json (next-intl) — mantenha PARIDADE
prisma/
  schema.prisma, migrations/, seed.ts
scripts/               # create-project-task.ts, check-isolation.ts, ...
```

---

## 5. Rodando localmente

```bash
# 1. Postgres local (Docker) — container "metodoai-db"
docker compose up -d

# 2. Dependências
npm install

# 3. .env (ver tabela §6). O mínimo p/ subir: DATABASE_URL, DIRECT_URL,
#    SESSION_SECRET, INTEGRATION_ENC_KEY, NEXT_PUBLIC_SITE_URL.

# 4. Banco
npm run db:migrate        # aplica migrations (dev)
npm run db:seed           # cria org/owner inicial (usa SEED_* do .env)

# 5. App
npm run dev               # http://localhost:3000
```

Antes de commitar: **`npm run typecheck` + `npm run lint` + `npm run build` + `npm run check:isolation` + `npm run check:node`** devem passar. (Webhooks em dev exigem túnel — ex.: ngrok — com `NEXT_PUBLIC_SITE_URL` apontando pra ele; localhost não recebe webhook.)

### Scripts (`package.json`)
| Comando | O que faz |
|---|---|
| `dev` / `build` / `start` | ciclo Next.js — o `build` usa webpack, não Turbopack (§8, gotcha 4) |
| `typecheck` | `tsc --noEmit` |
| `lint` | ESLint |
| `check:isolation` | prova que o banco respeita o filtro de org quando ele é escrito (não que o código o escreva — ver §3.1) |
| `check:node` | falha se alguma dependência exigir Node acima do major do `.nvmrc` (produção é Hostinger, travada em 20.x) |
| `db:migrate` / `db:deploy` / `db:push` / `db:seed` / `db:studio` | Prisma |
| `db:dump` / `db:restore` | snapshot do Postgres (container `metodoai-db`) |

---

## 6. Variáveis de ambiente

Validadas em `src/lib/env.ts` (zod). Obrigatórias faltando derrubam o boot.

**Na Hostinger, salvar a variável no hPanel não basta: reinicie o app.** O `env.ts` lê as variáveis na subida do processo, e um valor novo ou trocado só vale depois do reinício. Um deploy também reinicia, mas não conte com isso para uma variável que precisa valer já.

| Variável | Obrigatória | Uso |
|---|---|---|
| `DATABASE_URL` | **sim** | Postgres (runtime) |
| `DIRECT_URL` | **sim** | conexão direta p/ Prisma Migrate |
| `SESSION_SECRET` | **sim** | assina o JWT de sessão (≥ 32 chars) |
| `INTEGRATION_ENC_KEY` | **sim** | AES-256-GCM p/ credenciais (64 hex = 32 bytes) |
| `NEXT_PUBLIC_SITE_URL` | **recomendada** | URL pública (webhooks, links de e-mail) |
| `EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_INSTANCE` | p/ WhatsApp | servidor Evolution compartilhado (VPS) |
| `META_APP_SECRET` | p/ WhatsApp oficial | confere `X-Hub-Signature-256` do webhook; sem ela o webhook recusa tudo |
| `META_WEBHOOK_VERIFY_TOKEN` | p/ WhatsApp oficial | responde ao GET de verificação do webhook |
| `META_GRAPH_VERSION` | não | versão da Graph API (padrão `v26.0`) |
| `WHATSAPP_CLOUD_ORG_IDS` | não | empresas liberadas para a tela oficial (ids separados por vírgula); vazio = ninguém |
| `WHATSAPP_UNLIMITED_NUMBERS_ORG_IDS` | não | empresas (ids separados por vírgula) **sem limite** de números de WhatsApp conectados: as do Grupo Vannuchi. As outras seguem `LIMITS.whatsappNumbersLimit` (10). Vazia = todas com o limite. Mudou, reinicie o app. Leitor único: `src/lib/whatsapp/numbers-limit.ts` |
| `PREVIEW_MODULES_ORG_IDS` | não | empresas (ids separados por vírgula) que veem e instalam os módulos ainda em construção (hoje, Obras): as do grupo. Fora da lista, o módulo não aparece no site, nas boas-vindas, na Loja nem nos pacotes, e não instala. Vazia = ninguém. Mudou, reinicie o app. Leitor único: `src/lib/modules/preview.ts` |
| `WHATSAPP_DEV_ALLOWED_NUMBERS` | só fora de produção | números (ou JIDs de grupo), separados por vírgula, que podem receber WhatsApp em desenvolvimento; vazia = nada sai. Ignorada em produção. Trava em `src/lib/whatsapp/dev-guard.ts` |
| `WHATSAPP_GROUP_ADD_ORG_IDS` | p/ grupos do WhatsApp | empresas (ids separados por vírgula) que veem o "Adicionar a grupo do WhatsApp" durante o piloto; **vazia = ninguém**. Chave em `src/lib/whatsapp/group-add/pilot.ts` |
| `ANTHROPIC_API_KEY` | p/ IA | copiloto + agente WhatsApp |
| `OPENAI_API_KEY` | p/ IA | transcrição de áudio, geração de imagem |
| `RESEND_API_KEY`, `EMAIL_FROM` | p/ e-mail | verificação, convites, reset e o envio em massa do submenu E-mail |
| `RESEND_WEBHOOK_SECRET` | não | segredo do webhook de entrega do E-mail em massa (painel Resend → Webhooks) |
| `MICROSOFT_MAIL_CLIENT_ID`, `MICROSOFT_MAIL_CLIENT_SECRET` | opcional | envio de e-mail em massa pela caixa Microsoft da empresa (app "MetodoIA" no Entra); sem as duas, a opção "Pela conta Microsoft" não aparece |
| `GOOGLE_MAIL_CLIENT_ID`, `GOOGLE_MAIL_CLIENT_SECRET`, `GOOGLE_MAIL_PILOT_ORG_IDS` | opcional | envio de e-mail em massa pela conta Google da empresa (projeto "MetodoIA E-mail" no Google Cloud, separado do projeto do "Entrar com Google"; escopo `gmail.send`); sem as duas primeiras, a opção "Pela conta Google" não aparece; `GOOGLE_MAIL_PILOT_ORG_IDS` é uma lista de ids de empresa separados por vírgula que restringe a opção a elas até a Google aprovar o app (vazia = todas as empresas) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | p/ mídia em produção | Supabase Storage (mídia do inbox, bucket `media`, criado sozinho na primeira gravação). Com as duas, têm prioridade sobre o Blob |
| `BLOB_READ_WRITE_TOKEN` | não | Vercel Blob, alternativa antiga ao Supabase. Sem nenhum dos dois, a mídia vai para o disco local (`.media/`, só desenvolvimento) |
| `QSTASH_TOKEN`, `QSTASH_URL`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | p/ jobs | fila (prospecção, mídia). Sem eles, degrada. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | p/ limites em produção | limites de tentativas (login, senha, cadastro, convite, troca de e-mail, IA, MCP, teto do disparo). Sem as duas, nenhum limite vale; com elas, uma falha do Redis deixa passar em vez de bloquear. Roteiro no §8 ("Limites de tentativas") |
| `GOOGLE_CLIENT_ID/SECRET`, `MICROSOFT_*`, `LINKEDIN_*` | não | login OAuth. Na Microsoft, o e-mail só vale para entrar numa conta existente ou criar uma nova quando é de conta pessoal ou quando o app pede o claim opcional `xms_edov` (Entra → Configuração de token → claim opcional do ID token). Sem esse claim, conta corporativa entra só por uma identidade já ligada ("Conectar", no perfil) |
| `CRON_SECRET` | p/ cron | autentica os endpoints `/api/cron/*` |
| `MCP_API_KEY` | não | chave do servidor MCP de leitura (`/api/mcp`); sem ela o endpoint responde 404 |
| `SEED_OWNER_EMAIL`, `SEED_OWNER_PASSWORD`, `SEED_ORG_NAME` | não | usadas pelo seed |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | recomendada, só produção | chave fixa das server actions (base64 de 32 bytes). Deixa o id de cada action igual entre builds feitos na mesma pasta; na Hostinger, que parece alternar duas pastas de build, **não** evita o erro da aba aberta durante o deploy. Lida pelo Next no **build**, não pelo `env.ts`. §8, "Server actions: a chave fixa" |

A `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` é a exceção à primeira linha desta seção: quem a lê é o próprio Next, durante o
`next build`, e não o código da app. Por isso ela não está no `env.ts`, não falta no boot e não vai para o `.env` local
(no desenvolvimento, o Next gera uma chave sozinho). E vale a partir do **próximo build**, não do reinício. Salvar
variáveis no hPanel também dispara um rebuild do site, sem merge (visto em 09/12/2026).

> **Nunca commite segredos.** `.env` está no `.gitignore`.

---

## 7. Módulos/áreas com detalhes que salvam tempo

- **Inbox WhatsApp (Evolution):** conexão por usuário (`IntegrationConnection.ownerId`), credenciais **criptografadas**. Envio: `src/app/actions/inbox.ts` → adapter `WHATSAPP_EVOLUTION`. **Sempre resolva as credenciais com `resolveEvoCreds()`** (`src/lib/integrations/evolution-creds.ts`) — conexões "de plataforma" guardam só o `instance`; `baseUrl`/`apiKey` vêm do env. Passar credenciais cruas quebra o envio ("Conexão Evolution incompleta"). Recebimento: webhook por conexão `/api/webhooks/evolution/[connectionId]/[token]` → `lib/whatsapp/inbound.ts` + `ingest.ts`. Histórico exige instância criada com `syncFullHistory` (número já conectado precisa desconectar+reconectar). Mídia é assíncrona (QStash → baixa → Supabase Storage). **Quem age em quê (por usuário, inclusive admin):** toda ação de conversa (enviar, reagir, marcar como lida, fixar, renomear, apagar, mover) só vale numa conversa de um número que a própria pessoa conectou (`canAccessConversation`, `lib/queries/inbox.ts`); pedir o QR de uma conexão é só do dono, e ver o status ou desconectar é do dono ou de ADMIN+ (`src/lib/integrations/connection-access.ts`). O agente de IA de um número também é só do dono: a action `saveWhatsappAgent` recusa os outros e a página da conexão só mostra o formulário a ele, porque o agente responde conversas que só o dono lê; para parar o agente de um número abandonado, um ADMIN+ desconecta o número.
- **Conversas (Oficial) — WhatsApp Cloud API (piloto):** tela `/app/inbox-oficial`, código em `src/lib/whatsapp-cloud/`, tabelas `WhatsappCloud*`. Por vendedor (cada um conecta o próprio número com Phone Number ID, WABA ID e token). Webhook único `/api/webhooks/whatsapp-cloud` (GET de verificação + POST assinado). Texto livre só dentro da janela de 24h; fora dela, modelo aprovado. Campanhas com canal "WhatsApp Oficial" disparam modelos pelo número do criador. **Regras do disparo oficial (revisão do PR #206, 12/11/2026), porque cada modelo é cobrado pela Meta:** só o dono do número dispara ou retoma a campanha (a tela troca o botão por um aviso para os outros); campanha oficial sem ninguém na fila já foi enviada e não recomeça do zero (para enviar de novo, crie outra); um envio sem resposta da Meta (falha de rede ou HTTP 5xx sem código) pode ter saído, então o destinatário fica como falha "incerta", **nunca é reenviado sozinho**, e a campanha pausa para uma Meta fora do ar não marcar a lista inteira como falha (se era o último da fila, ela termina); a reserva de um processo que morreu no meio da chamada (redeploy, restart do Passenger) vence em 10 minutos e vira a mesma falha incerta; os códigos em que a Meta diz que falhou (2, 131000, 131016) e o limite de velocidade voltam para a fila; tirar a empresa de `WHATSAPP_CLOUD_ORG_IDS` pausa a campanha em andamento, e só o "Retomar" do dono a solta com a empresa de volta à lista; e a trava de dev (`WHATSAPP_DEV_ALLOWED_NUMBERS`) também segura o envio oficial, em `postMessage` (`meta-api.ts`), por onde passam a tela e as campanhas oficiais, e no adaptador antigo `integrations/channels/meta-cloud.ts`. Testes: `npm run test:wa-cloud` (puros) e `npm run check:wa-cloud:e2e` (disparo contra o banco local e uma Graph API falsa). Design: [spec de 28/09/2026](docs/superpowers/specs/2026-09-28-whatsapp-cloud-inbox-design.md). Simulador local: `scripts/wa-cloud-webhook.ts`. **Configurar a Meta:** (1) App Secret em *Configurações do app → Básico* → `META_APP_SECRET`; (2) em *WhatsApp → Configuração*, URL de retorno `https://metodotia.com/api/webhooks/whatsapp-cloud` e token = `META_WEBHOOK_VERIFY_TOKEN`, assinando `messages`, `message_template_status_update` e `user_id_update` (se listado); (3) token permanente: Gerenciador de Negócios → *Usuários do sistema* → admin → atribuir app e WABA → gerar token com `whatsapp_business_messaging` e `whatsapp_business_management`; (4) número de teste: cadastrar até 5 destinos em *Configuração da API*; (5) número real: PIN da verificação em duas etapas, informado no formulário de conexão.

- **Contatos do CRM num grupo do WhatsApp ("Adicionar a grupo do WhatsApp", em `/app/contacts`, piloto):** só para as empresas listadas em `WHATSAPP_GROUP_ADD_ORG_IDS` (vazia = ninguém; fora da lista, o botão some, a tela de acompanhamento dá 404, as actions recusam e o executor pausa a rodada como `pilot_off`; com a empresa de volta à lista, nada a retoma sozinho, só o "Retomar" de quem a começou). Adiciona os contatos de uma pasta, ou de uma seleção, direto num grupo do WhatsApp, pelo número que a própria pessoa conectou em Conversas (a conexão `EVOLUTION` dela, `ownerId = userId`, sempre por `resolveEvoCreds()`). A pasta é lida pelos vínculos de contato com pasta (`contact_folder_links`, do contato em várias pastas, nunca a coluna antiga `contacts."folderId"`): um contato em duas pastas entra pela rodada de qualquer uma delas, e a origem "Sem pasta" é quem não tem vínculo nenhum, como a tela de Contatos mostra. Spec e plano: `docs/superpowers/specs/2026-10-28-crm-grupo-whatsapp-design.md` e `docs/superpowers/plans/2026-10-28-crm-grupo-whatsapp.md`. Exige a tela `contacts` e os módulos `crm` e `inbox`: o servidor resolve e passa `canAddToGroup` como prop, e as actions conferem de novo. Só duas escritas saem para o WhatsApp: adicionar o participante (`POST /group/updateParticipant`, um número por chamada) e, quando a privacidade da pessoa recusa a adição (código `403`), o texto do convite pelo privado, com o link do grupo (`GET /group/inviteCode`, pedido uma vez por rodada) sempre numa linha própria no fim. Nunca `sendInvite`, remover, promover, rebaixar nem mexer na configuração do grupo, e o `check:group-add` falha se qualquer um aparecer em `src/lib/whatsapp/group-add/` ou no cliente da Evolution. Ritmo e limites: uma pessoa a cada 30 a 90 s (aleatório), só das 8h às 20h de São Paulo, todos os dias; no máximo 100 pessoas por dia por número (contam `ADDED`, `INVITED` e `FAILED`) e 1.024 participantes por grupo; quem tem opt-out nunca é adicionado nem recebe convite. Uma rodada `RUNNING` por número (`senderKey`, os dígitos do `ownerJid`, em qualquer empresa): as outras ficam `QUEUED`, e uma `PAUSED` segura a fila. A rodada fica presa ao número com que foi planejada: no começo de cada visita do executor, antes de voltar sozinha e no "Retomar", ela confere que a instância ainda é desse número; se Conversas foi reconectado com outro telefone, pausa como `number_changed` ("O WhatsApp conectado agora é outro número") e só volta pelo "Retomar", com o número de antes conectado de novo. Um número desconectado em Conversas (conexão `INACTIVE`, instância apagada) pausa a rodada como `disconnected` e não custa chamada à Evolution até ser reconectado. A rodada grava um item por contato (`whatsapp_group_add_runs` e `whatsapp_group_add_items`); quem ficou `PROCESSING` numa queda vira `FAILED` com motivo `interrupted` e nunca é refeito. O mesmo vale para as outras respostas em que a adição ou o convite pode ter saído (`UNCERTAIN_REASONS` em `core.ts`: a adição sem resposta, com um 2xx sem código ou com o 502, 503 ou 504 de um gateway, e o texto do convite sem resposta ou com um desses três): a tela diz "Não foi possível confirmar…" e a rodada seguinte do mesmo grupo pula a pessoa (`previous_uncertain`); um 4xx ou um 500 é recusa ("O WhatsApp recusou a adição (código N)"), e a rodada seguinte tenta de novo. Código: regras puras em `src/lib/whatsapp/group-add/core.ts` (plano, leitura dos códigos, janela, ritmo, convite, previsão); executor em `runner.ts` (contexto de sistema: Prisma cru com `organizationId` explícito, lease em `lastDispatchAt`, fila por número); o que a pessoa faz em `service.ts` (por `tenantDb`: listar grupos, conferir, começar, pausar, retomar, cancelar, cutucar); leituras em `src/lib/queries/whatsapp-group-add.ts`; actions em `src/app/actions/whatsapp-group-add.ts` (a auditoria guarda o nome do grupo, nunca o JID, o telefone ou o texto); chamadas da Evolution em `src/lib/integrations/evolution-client.ts` e `evolution-groups.ts`; cron recomendado em `src/app/api/cron/whatsapp-groups/route.ts` e job `whatsapp-group-add` em `src/lib/jobs/index.ts`. Telas: o botão da pasta aberta e o da barra de seleção (`contacts-grid.tsx`, `bulk-bar.tsx`, `folder-explorer.tsx`), a janela de dois passos (`group-add-dialog.tsx`, `group-add-picker.tsx`, `group-add-review.tsx`), o acompanhamento em `/app/contacts/grupos/[runId]` (`group-add-run.tsx`, relê a página a cada 5 s enquanto a rodada anda, e a cada minuto enquanto ela espera a janela, o teto do dia ou a Evolution) e a seção "Grupos do WhatsApp" em `/app/contacts/[id]`. Pausar e cancelar são de quem começou a rodada ou de ADMIN para cima; retomar é só de quem começou, porque a rodada sai do WhatsApp pessoal dessa pessoa. **Sem fila (como na produção)**, a rodada roda dentro do processo do site (`after()`) e só as pausas de 30 a 90 s são dormidas lá; uma espera mais longa (a janela das 8h, o teto do dia, uma Evolution que não responde) solta a rodada, e quem a retoma é o cron (recomendado) ou quem abre a tela de acompanhamento (a abertura cutuca a rodada, uma vez por abertura, nunca a cada releitura). A rodada que espera, ou que um restart cortou, segue `RUNNING`, só com "Pausar" e "Cancelar": o "Retomar" é só da rodada pausada. Um redeploy (todo merge na `main`) ou um restart do Passenger interrompe a rodada em andamento, sem adicionar ninguém duas vezes. Testes: `npm run check:group-add` (regras puras e as guardas de escrita e de auditoria), `npm run check:group-add:e2e` (contra a Evolution falsa em loopback, `scripts/shims/fake-evolution.ts`, e o Postgres local) e `npm run check:groups` (a leitura dos grupos da Evolution, que o recurso divide com a importação de grupo para o CRM). Os códigos `200`, `403` e `409` do Baileys e o campo `announce` ainda esperam o teste real, com o roteiro no §8 ("WhatsApp: contatos do CRM num grupo — primeiro uso real").
- **IA/Copiloto:** `src/lib/assistant/*` (tools read-only + ações com confirmação). Tools aceitam `companyId` opcional para consultar outra empresa da conta (owner-only); as ações gravam sempre na empresa atual. **Criar oportunidade** (`create_opportunity`, 08/12/2026):
  - O cartão de confirmação mostra funil › etapa, o valor em R$ e os nomes da empresa, do contato e do responsável, lidos da empresa. Um id que não existe aparece como "(não encontrado nesta empresa)".
  - O executor confere a tela e o módulo `crm` e cria em modo estrito, pela mesma `createOpportunityFor` da tela (guia 03).
  - `list_pipeline_stages` devolve todos os funis; `list_members` só o id, o nome e o papel; `search_crm` devolve o id.
  - Testes: `check:assistant-opp` e `check:assistant-opp:db`.
- **Agente de IA do WhatsApp:** `src/lib/whatsapp-agent/` (entrada em `pipeline.ts`). **Trava temporária de teste** desde 29/10/2026:
  - em `test-lock.ts`, numa conexão listada (hoje só a da NILLOW, agente "N8tão"), o agente só responde aos telefones de teste, cada um com e sem o 9;
  - quem não está na lista não recebe resposta automática, mas a mensagem chega normalmente nas Conversas;
  - se alguém da NILLOW disser que "o robô não responde", é a trava, não um defeito;
  - como abrir: §10, item 6.
- **E-mail em massa (submenu E-mail):** `src/lib/email-broadcast/` e as tabelas `email_broadcasts`, `email_broadcast_recipients` e `email_suppressions`. Um destinatário por endereço por envio, garantido por `@@unique`. Planilhas (.xlsx/.csv) são lidas no navegador (`spreadsheet.ts`): se a primeira linha de uma aba tiver a coluna `email` (e as colunas `nome`, `sobrenome` e `empresa`), cada endereço leva da própria linha o `{{nome}}` (nome + sobrenome) e o `{{empresa}}`, guardados no `audience` do rascunho (`imports[].people`); sem essa linha, só os endereços. Se o endereço também vier do CRM, o cadastro do CRM vence e a planilha só completa o que faltar. Lotes de 100 com `Idempotency-Key` (um 409 `concurrent_idempotent_requests` repete com a mesma chave; política em `retry-policy.ts`); sem QStash, roda em `after()` com lease verificado por dono e tem o botão "Retomar envio". A cota conta também os endereços ainda na fila de envios em andamento. O webhook de entrega é o webhook único da plataforma: `/api/email/webhook` (segredo `RESEND_WEBHOOK_SECRET`), com assinatura Svix; se aplicar o evento falha, apaga o evento guardado e responde 500 para o Svix repetir. Envia pela conta Resend da plataforma (`RESEND_API_KEY`). O remetente é digitado em cada envio e o domínio dele precisa estar em `email_sender_domains` daquela empresa (comando `email:dominio`, runbook §8). O ritmo é de ~2 req/s somando todos os envios em andamento (a conta Resend aceita 10 req/s por equipe), para preservar os e-mails de login e reset. O descadastro é próprio (`/email-unsubscribe/...` e o one-click `/api/email/unsubscribe/...`) e **não** altera `Contact.optedOut`. Imagens no corpo: botão "Imagem" do editor (opção desligada por padrão no `RichTextEditor`, as Propostas não usam), por upload em `/api/email/image` (mesmo gating da tela, guarda via `putMedia`) ou link https; podem ser clicáveis (`<a><img></a>`), e no envio ganham estilo responsivo e base64 é removido (`prepareEmailImages`). Anexos: até 10 arquivos e 10 MB por envio, com os tipos da lista fechada em `src/lib/email-broadcast/attachments.ts`. Sobem por `/api/email/attachment` (mesmo gating da tela) para o storage, na pasta `email-attachments/<org>/`. O envio guarda só as chaves, na coluna `attachments`, e o servidor confere que são da empresa. Com anexo, o despachante lê os arquivos uma vez por execução (`readMedia`) e manda um e-mail por chamada, porque o `/emails/batch` do Resend não aceita anexos; o ritmo fica em ~2 e-mails/s, e a confirmação mostra o tempo estimado. Se um arquivo não puder ser lido, o envio pausa (`attachment_unavailable`) sem mandar nada. Com anexo, um envio de algumas centenas de destinatários leva minutos e roda dentro do processo da app (`after()`): um redeploy (todo merge na `main`) ou um restart do Passenger o interrompe — ninguém recebe duas vezes e "Retomar envio" continua de onde parou; evite mergear na `main` enquanto um envio com anexo estiver rodando. Assinaturas: `/app/email/signatures`, aberta pelo formulário do e-mail ("Gerenciar assinaturas" ou "Criar assinatura"); a página E-mail não tem mais abas desde 19/10/2026. São da empresa e têm dois tipos: "Texto e imagens" (o editor do corpo) ou "Imagem pronta" (imagem, link opcional e texto alternativo obrigatório). Cada empresa tem no máximo uma padrão e no máximo 20 assinaturas, e quem tem acesso ao E-mail gerencia. O rascunho guarda `signatureId`. Ao iniciar o envio, a assinatura é montada e sanitizada (`composeSignature`) e congelada em `signatureHtml`/`signatureText` no próprio envio: o despachante só lê essa cópia, e editar ou excluir a assinatura não muda envios feitos. Tabela `email_signatures`; regras puras em `src/lib/email-broadcast/signature.ts`. Specs: `docs/superpowers/specs/2026-10-06-email-em-massa-design.md`, para a conta da plataforma e os domínios, `docs/superpowers/specs/2026-10-08-email-dominios-plataforma-design.md`, para os anexos, `docs/superpowers/specs/2026-10-09-email-anexos-design.md`, e, para as assinaturas, `docs/superpowers/specs/2026-10-13-email-assinaturas-design.md`. Envio pela conta Microsoft (spec `docs/superpowers/specs/2026-10-15-email-conta-microsoft-design.md`): cada empresa conecta uma caixa Outlook/Microsoft 365 (`email_sender_accounts`, uma por provedor por empresa; rotas `/api/email/microsoft/*`, app "MetodoIA" no Entra, `MICROSOFT_MAIL_CLIENT_*`). "Novo e-mail" pergunta o canal, e a página E-mail também: sempre pergunta ao entrar e lista só os envios do canal escolhido (`/app/email?canal=plataforma|microsoft|google|smtp`, regras em `src/lib/email-broadcast/list-channel.ts`). Os cartões da plataforma e do SMTP aparecem para toda empresa com o E-mail; o da Microsoft só com o app configurado e o da Google só para as empresas do piloto. Como sempre há o SMTP além da plataforma, as duas telas sempre perguntam: não existe mais o atalho direto para a plataforma de quando nenhuma caixa estava disponível. Pela Microsoft, o despachante monta MIME (`nodemailer` só como montador) e envia por `sendMail` ou por rascunho + anexos (`Mail.ReadWrite`). O ritmo é de ~28/min por caixa e há um limite diário estimado (300 no Outlook pessoal, 10.000 no Microsoft 365), com pausa e "Retomar envio". Cada destinatário é reservado antes da chamada, e o que sobra numa queda vira "Situação incerta", sem reenvio. Envios pela Microsoft não contam na cota da plataforma (a barra de cota mensal fica oculta no formulário) nem têm rastreio de entrega/abertura. Envio pela conta Google (spec `docs/superpowers/specs/2026-10-19-email-conta-google-design.md`): a empresa conecta uma conta Gmail ou Google Workspace, no máximo uma por provedor, então a mesma empresa pode ter uma Google e uma Microsoft (`@@unique([organizationId, provider])`; rotas `/api/email/google/*`, cookies `gg_mail_*`, projeto "MetodoIA E-mail" no Google Cloud, separado do projeto do "Entrar com Google", `GOOGLE_MAIL_CLIENT_*`). O escopo é só `gmail.send` (mais a identidade), nunca leitura: o `hd` do token de identidade separa Workspace de Gmail pessoal, e uma conta Google sem Gmail é recusada na conexão (`no_gmail`). O laço de envio é um só para as caixas conectadas (`mailbox/deliver.ts`), com três adaptadores, um por provedor (`microsoft/`, `google/adapter.ts` e `smtp/adapter.ts`), e confere que o provedor da conta é o canal do envio. O e-mail sai por `messages.send` com o MIME montado pelo servidor: upload simples até 5 MB e retomável acima disso; uma falha na chamada que entrega o e-mail vira "Situação incerta", sem reenvio. O ritmo é de ~28/min por conta e o limite diário estimado é de 500 (Gmail pessoal) e 2.000 (Workspace), com pausa e "Retomar envio"; se o Gmail estiver desligado na conta, o envio pausa inteiro sem marcar ninguém como falha. Envios pelo Google também não contam na cota da plataforma nem têm rastreio de entrega/abertura. Piloto: com `GOOGLE_MAIL_PILOT_ORG_IDS` preenchida (ids de empresa separados por vírgula), só essas empresas veem a opção Google e as rotas e actions recusam as outras (as actions respondem `sender_account_missing`; só as rotas usam `not_configured`); vazia, todas veem. Enquanto o projeto Google estiver em Testing, a autorização de cada conta vence em 7 dias e a conta passa a "precisa reconectar". Runbook no §8. Caixa de entrada (20/10/2026): a página do canal Microsoft tem as abas "Envios" e "Caixa de entrada" (`?canal=microsoft&aba=caixa`, com `filtro`, `q` e `msg`). A aba lê a pasta Caixa de Entrada da caixa conectada pelo Microsoft Graph a cada visita, com a mesma permissão `Mail.ReadWrite` (nada novo para o cliente autorizar). Mostra os 50 e-mails mais recentes, com busca enquanto digita (a partir de 3 letras; Enter busca na hora) e os filtros "Não lidas" e "Respostas aos envios". Abrir um e-mail o marca como lido. A resposta sai pela própria caixa (`/reply` do Graph), na mesma conversa. Nada da caixa é guardado no banco. O corpo aparece num `iframe` sandbox, sem scripts e com CSP; imagens embutidas (`cid:`) até 1,5 MB viram data URI. "Resposta ao envio" é uma estimativa: quem escreveu recebeu um envio pela Microsoft antes, e o assunto (sem "Re:" etc.) é o do envio (com `{{nome}}`/`{{empresa}}`, os trechos fixos batem do começo ao fim). Quem vê a aba: dono e admins, e membros cujo modelo de acesso marque `email` e `emailInbox`; membro sem modelo não vê (`OPT_IN_SCREENS`, guia 04). Links do corpo abrem em nova aba sem acesso ao app (`neutralizeOpeners`). Uma visita faz no máximo 3 chamadas simultâneas à caixa (a Microsoft aceita 4 por app e caixa) e repete uma vez num 429. O anexo baixado passa em streaming (`/$value`), sem ser montado na memória. Código em `src/lib/email-broadcast/microsoft/inbox*.ts` e `src/components/email/inbox/`; anexos por `/api/email/microsoft/attachment`. Envio por SMTP (21/10/2026, spec `docs/superpowers/specs/2026-10-21-email-conta-smtp-design.md`): a empresa envia pelo servidor SMTP de qualquer provedor que peça login (o primeiro cliente usa a KingHost), com no máximo uma conta por empresa, ao lado da Microsoft e da Google (`email_sender_accounts`, provedor `SMTP`, `accountKind = "smtp"`). Não há variável de ambiente nova nem piloto: o cartão "Por outro provedor (SMTP)" aparece para toda empresa com o E-mail. A conta é preenchida em `/app/email/smtp` (conta nova, edição e reconexão) com servidor, porta (465, 587 ou 2525; a 25 é recusada), segurança (SSL ou STARTTLS), usuário e senha. Servidor, porta, segurança, usuário e senha ficam criptografados em `credentials` (`INTEGRATION_ENC_KEY`), e a senha nunca vai ao navegador, ao log nem à auditoria. A action `saveSmtpAccount` testa a conexão (TLS ou STARTTLS e login, sem mandar e-mail) em todo salvamento e só grava se o teste passar; o certificado é sempre conferido. Só um teste roda por vez por empresa em cada processo (a trava fica na memória; o segundo recebe `busy`), e cada empresa faz no máximo 10 testes a cada 10 minutos, também por processo (o 11º recebe `too_many_tests`, sem conectar), para o formulário não servir para testar senha atrás de senha num servidor. A senha guardada só é reaproveitada na edição se servidor, porta, segurança e usuário continuarem iguais: senão, alguém com acesso ao E-mail poderia apontar o servidor para um seu e receber a senha guardada durante o teste. Proteção de endereço (`smtp/address.ts`): quem preenche o formulário escolhe para onde o servidor do MétodoAI conecta, então, antes de cada conexão (no teste e em cada envio), o nome é resolvido e recusado se qualquer endereço for de rede interna (loopback, redes privadas, link-local, CGNAT, reservadas), e a conexão vai ao IP conferido, com o nome original no SNI e na conferência do certificado. O envio usa o mesmo laço da Microsoft e da Google (`mailbox/deliver.ts`, com o adaptador `smtp/adapter.ts`, o envio em `smtp/send.ts` e as regras puras em `smtp/core.ts`): uma conexão por e-mail, com o MIME de sempre entregue cru. Os limites são informados pela empresa, porque o MétodoAI não conhece os do provedor: o por hora só espaça os envios (intervalo de `max(2,1 s, 3.600.000 ms ÷ limite)`, vezes os envios da mesma conta em andamento) e nunca pausa; o por dia pausa e espera "Retomar envio". Os padrões são 100 por hora e 500 por dia, e os máximos 1.700 por hora e 10.000 por dia (`LIMITS.smtp*`), com o limite por hora sempre menor ou igual ao do dia. Uma trava consultiva por conta (`pg_advisory_xact_lock`) faz envios simultâneos dela respeitarem os dois limites, e cada tentativa tem teto de 75 s para caber no lease de 90 s. Uma falha de rede ou tempo esgotado na entrega vira "Situação incerta", sem reenvio (três seguidas pausam o envio com `provider_error`, porque o servidor está derrubando a entrega sem responder), mas uma recusa do servidor nunca é incerta (nem a resposta de código 400 ou mais seguida de conexão fechada, como o `421` com PIPELINING). O `421` é do servidor (repete e depois pausa); a recusa de um destinatário só falha esse destinatário, sem pausar o envio por si (3 falhas seguidas continuam pausando, como nos outros canais); e um login recusado (535, 534 ou 530) marca a conta "precisa reconectar" (`NEEDS_RECONNECT`) e pausa o envio. O envio em massa não deixa cópia na pasta Enviados do provedor (só as respostas da caixa de entrada, abaixo, deixam), não há rastreio de entrega nem de abertura, e o envio não conta na cota da plataforma. Ler as respostas por IMAP é opcional: dá a aba "Caixa de entrada" no canal SMTP, com a resposta pela própria conta e uma cópia dela na pasta Enviados. Código do IMAP em `src/lib/email-broadcast/imap/` (conexão, leitura e resposta), com os anexos em `/api/email/smtp/attachment`; o `npm run check:imap` testa contra um servidor de verdade (Ethereal) e por isso precisa de internet e do Postgres do Docker (leva uns 4 min). Runbook e notas de suporte do SMTP e do IMAP no §8 ("E-mail: caixa de entrada por IMAP").
- **Kanban de Tarefas (`/app/tasks?view=kanban`):** colunas livres da empresa (tabela
  `task_board_columns`, até 20), montadas na primeira abertura com as 5 antigas e cada tarefa onde
  aparecia (horário de Brasília). Tarefa nova nasce com `tasks.boardColumnId` nulo ("ainda não colocada")
  e `tasks.boardOrder` com padrão no banco (instante da criação). Ao abrir `/app/tasks`, `placeNewTasks` põe
  cada uma na coluna da data dela no dia em que foi criada (`task_board_columns.dateBucket`: "Atrasadas",
  "Hoje", "Em breve", "Sem data"; `columnForNewTask`); sem essa coluna, vai para a entrada (★). Logo
  depois, `placeTasksByDeadline` leva para "Atrasadas" (a coluna marcada `dateBucket = "overdue"`) toda
  tarefa aberta com prazo antes de hoje (horário de Brasília), de qualquer coluna menos a de concluídas,
  e tira de lá a que deixou de estar vencida (prazo mudou) para a coluna da data dela, ou para a entrada
  (`columnForDeadline`, desde 20/10/2026). Não há cron: roda a cada abertura da tela, e é por isso que um
  card vencido arrastado para fora de "Atrasadas" volta logo depois de solto (a tela recarrega). Sem a
  coluna "Atrasadas", nada se move por prazo. Fora isso, só muda de coluna se alguém mover ou concluir.
  Assim nenhum caminho que cria tarefa
  (formulário, recorrência, Copiloto, automações, WhatsApp) precisa conhecer o quadro. A coluna de concluídas
  (`task_board_columns.isDone`, ✓) recebe toda tarefa concluída: concluir (check, status "Concluída" ou soltar
  o card nela) leva o card para ela, e reabrir (desmarcar ou arrastar para fora) leva para a
  coluna da data dela no dia da reabertura, ou para a entrada (`columnForDoneChange`, `doneAfterMove`,
  `placeTaskByDoneState`). Ela não pode ser excluída nem virar a entrada. Dentro de cada coluna os cards vão
  pelo prazo, do mais próximo ao mais distante (no mesmo dia, pelo horário), com as sem prazo no fim; a de
  concluídas mostra a concluída mais recentemente primeiro (`cardOrderFor`, desde 20/10/2026). Arrastar só
  troca a coluna; `tasks.boardOrder` continua gravado, mas nenhuma tela ordena por ele. A visão em lista (`/app/tasks`) usa as mesmas colunas como abas, na mesma ordem (`tasksOfColumn`); "Meus itens" e as listas do CRM seguem com as abas por prazo. Toda alteração que depende do estado do quadro (mover card, criar, reordenar, trocar a entrada, excluir coluna)
  passa pela mesma trava por empresa (`lockTaskBoard`); renomear é uma única escrita. Regras puras em
  `src/lib/tasks/board-core.ts` (`npm run check:tasks`).
- **Painel (`/app`, a visão de vendas do CRM):** uma barra de filtros no topo, "Funil" (só com 2+ funis; "Geral" é
  o primeiro e o padrão) e "Período" (Mês, 30 dias, Ano, Tudo ou "Personalizado": de/até pelo calendário, em dias de
  Brasília com o "até" inteiro; `resolveDashboardPeriod`, em `src/lib/dashboard-range.ts`). Com `from`/`to` na URL, eles
  vencem o `period`, e um par inválido volta a Mês. As metas (do mês) e a tendência (6 meses) não seguem o período, e a
  tela avisa. Os "mais orçados" contam as propostas criadas no período, as "cidades" as oportunidades criadas, e os
  ganhos pela data de fechamento; cada cartão diz isso. O ranking "Serviços ganhos por região" (`getWonByRegion`, com
  o agrupamento puro em `src/lib/crm/won-by-region.ts`) mostra as 6 cidades do cliente com mais valor ganho no período
  e no funil, cada uma com os 3 serviços (o Produto/serviço da oportunidade) de maior valor; "Sem serviço" entra pelo
  valor, e "Sem cidade" fica numa linha à parte. O cartão "Ganhos no período" abre a lista dessas vendas na
  tela Fechadas (`/app/crm/closed?status=WON&…`, montado por `closedListHref`, em `src/lib/crm/closed-list.ts`), com o
  mesmo período e o mesmo funil; a quantidade bate com a do cartão. A Fechadas resolve o período pela mesma regra
  (padrão "Tudo"), mostra o período e o funil ativos com "Limpar", as colunas Serviço e Cidade (`companyCity`, em
  `src/lib/crm/company-city.ts`, a mesma regra das "cidades" do Painel) e pagina de 50 em 50 (`?page=`, por links no
  servidor) na ordem `closedAt desc` (as antigas sem `closedAt` no fim, com "≈" na data), `updatedAt` e `id`. A data
  "Fechada em" é a de Brasília, no idioma da página. O funil vem do `?funnel=` ou, sem ele, do cookie
  `dashboard_funnel` (o último escolhido neste navegador) e é resolvido entre os funis da empresa
  (`resolveDashboardFunnel`, em `src/lib/queries/insights.ts`): id de outra empresa, "all" ou lixo viram "Geral".
  Ele filtra os cartões, as barras (em "Geral", uma por funil), a pizza (a rota `/api/dashboard/pie` resolve de novo),
  o relatório, os rankings e a tendência; **as metas somam todos os funis** (a tela avisa). Os abertos são de agora;
  os ganhos e perdidos contam no período em que fecharam (`closedIn`, em `src/lib/crm/closed-in.ts`: o
  `closedAt`, e o `updatedAt` só para quem fechou antes de o campo existir), a mesma regra das metas, do
  `/app/goals`, do Copiloto e do conector. Com todas as etapas com abertas em 0%, a previsão mostra "—" e o link
  para configurar. A pizza junta no servidor as 7 maiores fatias e "Outros" (`finalizePie`), e a cor segue a
  entidade (a ordem do estágio, do status, do membro), nunca a posição. O mês ("Este mês", "Este ano", a tendência e
  as metas) é o de Brasília, pelos ajudantes de `src/lib/obras/dates.ts` (`brasiliaMonth`, `monthStartInstant`,
  `shiftMonth`): o servidor roda em UTC e, às 21h do último dia, já contaria o mês seguinte. As cotas mensais (disparos,
  prospecção, e-mail e o quadro "Uso e cotas") também viram à meia-noite de Brasília (`brasiliaMonthStart`;
  `npm run check:limits:db`). `npm run check:dashboard-funnel:db`.
- **Dias e meses de Brasília no CRM e no Financeiro** (`src/lib/obras/dates.ts`; `npm run check:datas-brasilia:db`):
  o período do quadro do CRM e da lista de propostas ("hoje", "este mês", "este ano" e os dias escolhidos no
  calendário) é de Brasília: `periodStart` e `brasiliaDayRange`, nunca `new Date("AAAA-MM-DDT00:00:00")`, que no
  servidor em UTC começaria o dia às 21h. O Financeiro grava `dueDate` como meia-noite UTC do dia escolhido, então o
  DRE, os cartões "este mês" e o fluxo de caixa usam `monthDayBounds` para os limites e `brasiliaMonth` para saber qual é
  o mês atual. O `settledAt` do "marcar como pago" é um instante, e o fluxo de caixa ainda o põe no mês UTC (`paymentDay`
  daria o dia de Brasília): pendência registrada.
- **Número das propostas** ("PROP-0007/26"): o maior da empresa no ano de Brasília + 1, sob a trava da empresa, por
  `takeProposalNumber` (`src/lib/crm/proposal-code.ts`, sobre o `takeYearlyNumber` que as oportunidades também usam),
  com índice único (empresa, ano, número) desde 09/12/2026. Todo caminho que cria proposta passa por ele, inclusive o
  "Gerar proposta" do Orçamentos. Guia 03; `npm run check:proposal-code:db`.
- **Prospecção:** Google Places com **chave do próprio cliente (BYO)**, assíncrona via QStash, descarte LGPD.
- **Baixador (MVP frágil):** `src/lib/downloader/` — YouTube via `@distube/ytdl-core` (quebra quando o YouTube muda; atualizar a lib ajuda), X via endpoint de syndication, Instagram via `og:video` (só público). Download passa por `/api/downloader/fetch` (proxy com allowlist de host anti-SSRF, gateado por módulo). **Se o YouTube for crítico, migrar para `yt-dlp` numa VPS é o caminho estável.**
- **Obras (em prévia):** tela `obras`; spec e planos em `docs/superpowers/specs/2026-12-01-obras-etapa-1-design.md` e `docs/superpowers/plans/2026-12-01-obras-pr1.md` (roteiro de 8 etapas). Criar e editar obra é de OWNER/ADMIN (`src/app/actions/obras.ts`, que confere contra a empresa todo id novo do formulário); quem tem a tela vê todas as obras e envia documentos, sempre no armazenamento privado (`/api/obras/[id]/files`). Obra não se apaga: arquiva. Datas `@db.Date` são meia-noite UTC do dia de Brasília (`src/lib/obras/dates.ts`). Em prévia: `preview: true` em `modules.ts` + `PREVIEW_MODULES_ORG_IDS` (§6); quando a etapa estiver pronta para clientes, tira-se a flag. Testes puros: `npm run check:obras` e `npm run check:obras-geo`. **RDO** (plano `docs/superpowers/plans/2026-12-02-obras-pr2a-rdo.md`): um por obra por dia de Brasília (`getOrCreateRdo`), salvo com versão (`saveRdo`), estados só por `src/lib/status/transition.ts` (histórico em `status_transitions`, snapshot na aprovação), avisos no sino, cópia local no aparelho até o servidor confirmar; **fotos** do RDO (plano `docs/superpowers/plans/2026-12-02-obras-pr2b-rdo-fotos-pdf.md`): reduzidas no aparelho, até 20 ativas por RDO e `obraPhotosPerMonth` por empresa contando as removidas (a foto removida fica como linha com `deletedAt`; o arquivo só fica se um snapshot de aprovação a lista), tipo conferido pelos bytes, rota própria `POST /api/obras/[id]/rdo/[rdoId]/photos`; **PDF** do RDO em `/api/obras/[id]/rdo/[rdoId]/document` (`?format=pdf` abre a impressão). **Ocorrências** (plano `docs/superpowers/plans/2026-12-02-obras-pr3a-ocorrencias-linha-do-tempo.md`): registro com tipo, impacto em prazo e custo, até 10 fotos e resolvida/reaberta, por quem tem a tela; excluir é do autor ou de OWNER/ADMIN. **Linha do tempo** derivada (`src/lib/queries/obra-timeline.ts`), sem tabela, 30 por página. **Vínculos** (plano `docs/superpowers/plans/2026-12-03-obras-pr3b-vinculos.md`): tarefa, lançamento e compra têm `obraId` (só o id, sem FK); o campo "Obra" e a obra mostrada nas listas pedem a tela `obras`, e as actions repetem a conferência (sem a tela, o `obraId` recebido conta como ausente). A ficha ganha a aba Tarefas (tela `tasks`) e, no Geral, recebido, a receber, pago e a pagar (`finance`), compras em aberto fora do Financeiro (`supplies`) e tarefas abertas (`tasks`). A oportunidade ganha mostra "Criar obra" (OWNER/ADMIN com a tela `obras`), ou "Abrir obra <código>" quando já tem uma. A compra lançada no Financeiro e a próxima ocorrência de uma tarefa recorrente herdam a obra. **Mapa** (plano `docs/superpowers/plans/2026-12-03-obras-pr3c-mapa-pdf-periodo.md`): ao criar ou editar uma obra com endereço novo, depois da resposta (`after()`), o CEP vai para a BrasilAPI; sem CEP, ou sem ponto na BrasilAPI, rua, número, cidade e UF vão para o Nominatim (OpenStreetMap Foundation, fora do Brasil), um pedido por segundo para o app inteiro, pelo limitador que fecha na falha (`makeStrictRateLimiter`). Nunca vai o nome do cliente, da obra ou da empresa. A Upstash está configurada em produção desde 27/11/2026, então lá o Nominatim roda; sem Upstash (como no `.env` local), só a BrasilAPI. A coordenada fica gravada na obra (`latitude`/`longitude`), que é o cache que a política de uso do Nominatim pede; mudar o endereço apaga a antiga. Na ficha, o mapa do OpenStreetMap só carrega no clique, porque manda ao OSM o IP de quem vê. **PDF do período**: `/api/obras/[id]/rdo/document?from=&to=` (até 31 dias; na aba RDO, o padrão é o mês de Brasília até hoje), com capa e os RDOs enviados e aprovados, um por página; os rascunhos só são contados; fotos só com `fotos=1`, até 4 por RDO. **Cronograma** (spec `docs/superpowers/specs/2026-12-03-obras-etapa-2-design.md`, plano `docs/superpowers/plans/2026-12-03-obras-pr4a-cronograma.md`): aba Planejamento da obra, tabela `obra_activities` com o pai na própria tabela (RESTRICT). Até 500 itens e 4 níveis; o código "1.2.3" nunca é gravado, sai da ordem entre irmãos (`buildSchedule` em `src/lib/obras/schedule.ts`), e a posição só ordena. Grupo tira datas e valor dos filhos. Quem tem a tela vê; OWNER/ADMIN criam, editam, movem, apagam e importam (`src/app/actions/obra-activities.ts`), e toda mudança toma a trava da obra (`lockObraSchedule`, `pg_advisory_xact_lock`) antes de ler. A planilha (.xlsx ou .csv) é lida no navegador, que manda só as cinco colunas que interessam (`projectScheduleRows`), e lida **de novo** no servidor pelo mesmo código (`parseScheduleRows`); com qualquer erro, nada grava. O valor orçado só sai do servidor para OWNER/ADMIN ou tela `finance` (a consulta tira antes de devolver). **Avanço** (plano `docs/superpowers/plans/2026-12-04-obras-pr4b-avanco-rdo.md`): no RDO, a seção "Avanço das atividades" (até 50 linhas, % acumulado, tabela `rdo_progress`); o % oficial vem do RDO aprovado de dia mais recente, calculado na leitura (`src/lib/obras/progress.ts`), então reabrir um RDO tira o % na hora; o % do grupo é ponderado pelo valor quando toda atividade tem valor, senão pela duração; o `saveRdo` com linhas toma a trava da obra; atividade com avanço não se apaga, não vira grupo, e a obra com avanço não importa planilha. **Curva S** (plano `docs/superpowers/plans/2026-12-04-obras-pr4c-curva-s.md`): na aba Planejamento, a física (previsto × realizado, só RDO aprovado) para quem tem a tela `obras` e a financeira (planejado × medido) para OWNER/ADMIN ou tela `finance`; a linha do pago (despesas quitadas com o `obraId`, pelo dia do pagamento) só com a tela `finance`. Sem a permissão, a consulta tira todo R$ da curva antes de devolver. Um ponto por semana; passando de 104 semanas, por mês; passando de 20 anos, só um aviso. Obra concluída ou arquivada para no fim da última atividade ou do último RDO aprovado, nunca depois de hoje. Tudo calculado na leitura (`src/lib/obras/scurve.ts`), sem tabela nova. O Geral ganha o quadro Cronograma: previsto hoje × realizado, atividades atrasadas e a programação da semana, sem R$.
- **Orçamentos (em prévia):** telas `orcamentos` e `sinapi`; spec `docs/superpowers/specs/2026-12-08-orcamentos-design.md` (entrega em 10 PRs, §8). No 7b-1, as tabelas do SINAPI no banco (`sinapi_*` e `budget_settings`, guia 03) e a lista "Tabelas SINAPI" (`listSinapiTables`, só as prontas). No 7c-1, as tabelas do orçamento (`budgets`, `budget_versions`, `budget_nodes` e `budget_input_prices`, guia 03), a criação com o código, o cabeçalho, a lista e o padrão da empresa; a tabela SINAPI usada por um orçamento não se apaga. No 7c-3b-1, as versões: a nova versão (cópia da última, com os ajustes), aprovar (OWNER/ADMIN, com os bloqueios), apagar o rascunho e o orçamento nunca aprovado, e o índice de `budget_nodes.parentId` para a exclusão em cascata. No 7d, gerar a proposta da versão aprovada (por etapa, subetapa ou serviço), travada, com `proposals.budgetVersionId` (FK NO ACTION, guia 03), a unidade e a quantidade com 3 casas nos itens. No 7e, a versão aprovada vira o previsto da obra (o custo por item, sem datas, numa obra aberta ou nova). Em prévia como Obras: `preview: true` + `PREVIEW_MODULES_ORG_IDS`.
- **Aprovação de compra (Suprimentos, etapa 3 de Obras):** plano `docs/superpowers/plans/2026-12-04-obras-pr5a-aprovacao-compras.md`.
  - A compra passa por aprovação: rascunho → `PENDING_MANAGER` → (acima do limite) `PENDING_DIRECTOR` → `APPROVED`.
  - Configuração por empresa em `/app/supplies/approvals` (`purchase_approval_policies`).
  - Sem configuração, OWNER/ADMIN aprovam de uma vez.
  - Toda mudança leva a versão (`purchase_orders.version`), com histórico em `status_transitions` e avisos no sino.
- **Solicitação de compra (Obras → Suprimentos, etapa 3):** plano
  `docs/superpowers/plans/2026-12-04-obras-pr5b-solicitacao.md`.
  - A obra pede material (aba Compras, sem preço); Suprimentos gera compra das linhas, recusa ou encerra.
  - Tabelas `purchase_requests` e `purchase_request_items`; o vínculo em `purchase_order_items.requestItemId`.
  - Códigos "SC 0001/26" e, desde este PR, o código da compra é único por empresa (o maior do ano de Brasília + 1).
- **Histórico de preços (Suprimentos, etapa 3 de Obras):** plano
  `docs/superpowers/plans/2026-12-07-obras-pr5c-historico-precos.md`.
  - `/app/supplies/prices` (subaba Preços de Compras): os preços pagos por item, só de compras aprovadas em diante,
    com o último, o menor e o maior do período. Linha sem item ou com preço zero não entra. Sem tabela: lido das
    linhas de compra.
  - No formulário da compra, os 3 últimos preços pagos de cada item.
  - No Geral da obra, o número de solicitações de compra abertas.
- **Atividade na compra e no lançamento, e encerrar com o recebido (Obras, etapa 4, parte 1):** plano
  `docs/superpowers/plans/2026-12-07-obras-pr6a-atividade-encerrar.md`.
  - `purchase_orders.activityId` e `finance_entries.activityId` (só o id): a atividade com datas da obra,
    conferida sob a trava da obra. O cronograma segura a atividade com compra ou lançamento (`has_costs`).
  - A compra `PARTIAL` não se cancela: encerra com o recebido (`RECEIVED`; as linhas sem recebimento saem).
  - Apagar a despesa de uma compra devolve a compra a "não lançada".
- **Custo da obra (Obras, etapa 4, parte 1, PR 6b):** plano
  `docs/superpowers/plans/2026-12-07-obras-pr6b-custo-comparativo.md`.
  - Aba Custos (depois de Planejamento): previsto, comprometido, gasto, saldo e % usado por atividade do cronograma,
    com "Sem atividade" e o total; clicar numa linha abre as despesas e as compras não lançadas.
  - No Geral, o card Custo ("R$ X de R$ Y previstos (Z%)"). Os dois só com a tela `finance`.
- **Contrato do cliente (Obras, etapa 5, PR 8a):** spec `docs/superpowers/specs/2026-12-22-obras-contratos-design.md`,
  plano `docs/superpowers/plans/2026-12-22-obras-contratos-8a.md`.
  - A aba Contrato (8a: o contrato do cliente por data, com as parcelas e as contas a receber; só com o valor da obra
    à vista). Criar, editar, apagar e "Lançar no Financeiro" são de OWNER/ADMIN; a obra arquivada deixa só leitura.
  - Com contrato, o valor da obra vem dele: a edição da obra e o "valor do contrato" do orçamento (7e) recusam outro
    (`has_contract`). No Financeiro, a conta do contrato tem a etiqueta "Contrato", não muda tipo, valor, vencimento,
    obra nem atividade, e não se apaga por lá.

---

## 8. Runbook de produção ⚠️ (leia antes de qualquer deploy)

**Produção é `https://metodotia.com`.** É o único endereço oficial do sistema.

**Infra:** app na **Hostinger** (Node via Passenger/CloudLinux — **NÃO Vercel**) + banco no **Supabase** (só produção) + **Evolution numa VPS separada** (WhatsApp).

> **Sobre a Vercel.** Não há mais nada. O projeto `metodo-ai-new` da conta da Vercel — resquício da
> fase em que se decidia a plataforma — foi **apagado em 24/09/2026**, depois de um push na `dev` o
> despertar e fazer o app ser servido publicamente em paralelo com a produção real (veja o incidente
> mais abaixo). Se alguém recriar um projeto na Vercel a partir deste repositório, lembre que a branch
> de produção de lá estava apontada para a `dev`, não para a `main`.

### Migrações (Supabase) — processo MANUAL
Nunca rode `prisma migrate dev`, `migrate deploy` ou `migrate reset` contra produção: a tabela
`_prisma_migrations` do Supabase não tem o histórico completo, então o Prisma toma por pendentes
migrations já aplicadas e tenta rodá-las de novo. As migrations são aplicadas à mão, uma a uma, **antes do merge**
do PR que as traz. O passo a passo está no [guia 07](docs/guia/07-como-trabalhamos.md) ("Mudou o banco?"). Em resumo:

- **Caminho principal: o SQL Editor do Supabase.** Primeiro, confira que ele está no projeto de **produção** (o
  `information_schema.tables` tem de mostrar `proposals`, `opportunities` e `obras` em `public`; guia 07). Num editor
  vazio, `BEGIN;`, o `migration.sql` inteiro e `COMMIT;`, e Run: tudo ou nada. Confira num editor **separado** com um `SELECT` na tabela ou coluna nova. Exceção: migration
  com `ALTER TYPE … ADD VALUE` (valor novo de enum) roda sem o `BEGIN`/`COMMIT`: o valor novo não pode ser usado na
  mesma transação.
- **Pelo terminal, só o registro** (`migrate resolve`); a migration em si vai pelo SQL Editor. O schema tem
  `directUrl = env("DIRECT_URL")`, e os comandos de migration usam a `DIRECT_URL`: sem as **duas** URLs do Supabase, o
  comando vai, em silêncio, para o `.env` local, o banco do seu computador (aconteceu em 02/12 e em 09/12/2026, sem
  dano na produção). Use o bloco abaixo inteiro, num PowerShell aberto na pasta do projeto, trocando só o `<pasta>`
  pelo nome da pasta da migration. Ele pede as duas URLs com asteriscos na tela, só segue se as duas forem URLs válidas
  do Supabase (`*.supabase.com` ou `*.supabase.co`), roda o registro e apaga as variáveis no fim, mesmo se der erro.
  Cole cada URL só quando a pergunta aparecer, e mande print **só** da última linha ("marked as applied"), nunca da tela
  com a URL. **Se a senha do banco tiver `#`, `/`, `?` ou `@`, a URL fica inválida e o bloco recusa:** gere no Supabase
  uma senha só com letras e números (ou codifique esses caracteres na URL: `%23`, `%2F`, `%3F`, `%40`). O `prisma.cmd`
  passa pela política de execução do Windows, que bloqueia o `npx.ps1`:
  ```powershell
  & {
    $ErrorActionPreference = 'Stop'
    if (-not (Test-Path .\node_modules\.bin\prisma.cmd)) { throw "Abra o terminal na pasta do projeto." }
    $db = [Net.NetworkCredential]::new('', (Read-Host "Cole a URL do Supabase (pooler) e aperte Enter" -AsSecureString)).Password
    $direct = [Net.NetworkCredential]::new('', (Read-Host "Cole a URL do Supabase (conexão direta, porta 5432) e aperte Enter" -AsSecureString)).Password
    foreach ($u in @($db, $direct)) {
      $p = $null
      if (-not $u -or -not [uri]::TryCreate($u, [UriKind]::Absolute, [ref]$p) -or $p.Host -notmatch '\.supabase\.(com|co)$') {
        throw "URL vazia, inválida ou fora do Supabase: nada foi feito."
      }
    }
    $env:DATABASE_URL = $db; $env:DIRECT_URL = $direct
    try { .\node_modules\.bin\prisma.cmd migrate resolve --applied <pasta> }
    finally { Remove-Item Env:DATABASE_URL, Env:DIRECT_URL -ErrorAction SilentlyContinue }
  }
  ```
  O `& { … }` com `$ErrorActionPreference = 'Stop'` faz o bloco parar inteiro no primeiro erro: colado linha a linha,
  como o de antes, a conferência só imprimia o host e a linha seguinte rodava mesmo assim; e um `[uri]` que estoura, sem
  o `Stop`, mostrava a URL inteira na tela e seguia adiante (o `TryCreate` não estoura). Se a URL apareceu num print,
  troque a senha do banco.
- O `migrate resolve --applied` é **opcional**: só registra na `_prisma_migrations`, que a produção não usa (ela nunca
  roda `migrate deploy`).

**Trava no GitHub (desde 27/11/2026):** um PR que muda `prisma/migrations/` só fica com o check
`migration-aplicada` verde depois de receber o label `migration-aplicada`, que se põe quando a
migration já foi aplicada e conferida no Supabase (guia 07). Migration que precisa entrar **depois**
do deploy (as destrutivas, como a de `feature/email-assinatura-sem-texto` abaixo) vai num PR
separado, só com a pasta da migration, aberto depois que o código novo estiver no ar.

**Antes do merge da branch `feature/email-em-massa`:** aplicar no Supabase o SQL de `prisma/migrations/20261006120000_email_broadcasts/migration.sql` (só cria tabelas, índices e a FK da tabela nova — nada destrutivo). A Hostinger não roda migrations.

**Antes do merge da branch `feature/email-anexos`:** aplicar no Supabase
`prisma/migrations/20261009120000_email_broadcast_attachments/migration.sql` com `npx prisma db execute --file
prisma/migrations/20261009120000_email_broadcast_attachments/migration.sql --schema prisma/schema.prisma` e depois
`npx prisma migrate resolve --applied 20261009120000_email_broadcast_attachments` (aditiva: só a coluna `attachments`
com default `[]`). **Não** use `migrate deploy`.

**Antes do merge da branch `feature/email-assinaturas`:** aplicar no Supabase `prisma/migrations/20261013120000_email_signatures/migration.sql` com `npx prisma db execute --file prisma/migrations/20261013120000_email_signatures/migration.sql --schema prisma/schema.prisma` e depois `npx prisma migrate resolve --applied 20261013120000_email_signatures`. Ela só adiciona: o enum, a tabela `email_signatures` e as colunas `signatureId`/`signatureHtml`/`signatureText` em `email_broadcasts`. **Não** use `migrate deploy`.

**Depois do merge e do deploy da branch `feature/email-assinatura-sem-texto`** (ordem invertida de propósito: o código anterior ainda lê `introText`, então apagar a coluna antes do deploy quebra as telas de assinatura): aplicar no Supabase `prisma/migrations/20261013180000_email_signatures_drop_intro_text/migration.sql` com `npx prisma db execute --file prisma/migrations/20261013180000_email_signatures_drop_intro_text/migration.sql --schema prisma/schema.prisma` e depois `npx prisma migrate resolve --applied 20261013180000_email_signatures_drop_intro_text`. Ela apaga a coluna `introText` de `email_signatures` (destrutiva: o texto acima da imagem das assinaturas existentes se perde; envios já feitos guardam a cópia congelada e não mudam). **Não** use `migrate deploy`.

**Antes do merge da branch `feature/crm-contato-varias-pastas` (fase 1):**
1. Aplicar no Supabase `prisma/migrations/20261029120000_contact_folder_links/migration.sql` com `npx prisma db execute --file prisma/migrations/20261029120000_contact_folder_links/migration.sql --schema prisma/schema.prisma` e depois `npx prisma migrate resolve --applied 20261029120000_contact_folder_links`. Ela cria `contact_folder_links`, copia os vínculos atuais e cria o gatilho `contacts_folder_link_sync` (espelha em `contact_folder_links` o que o código antigo gravar em `contacts.folderId` até o deploy). **Não** use `migrate deploy`.
2. Conferir no Supabase, antes do merge:
   - nenhum contato com `folderId` ficou sem vínculo (precisa dar 0): `SELECT count(*) FROM contacts c WHERE c."folderId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contact_folder_links l WHERE l."contactId" = c.id AND l."folderId" = c."folderId");`
   - o gatilho existe (precisa voltar 1 linha): `SELECT 1 FROM pg_trigger WHERE tgname = 'contacts_folder_link_sync';`
   - nenhum vínculo aponta para contato ou pasta de outra organização (precisa dar 0): `SELECT count(*) FROM contact_folder_links l JOIN contacts c ON c.id = l."contactId" JOIN contact_folders f ON f.id = l."folderId" WHERE c."organizationId" <> l."organizationId" OR f."organizationId" <> l."organizationId";`
3. Fazer o merge. Com o build no ar, testar uma movimentação e uma adição em produção. A fase 2 (outro PR, dias depois) apaga o campo legado: schema → merge e deploy → só então a migration que apaga gatilho, função, FK, índice e coluna.

**Se o merge precisar ser revertido**, o código antigo volta a ler `contacts.folderId`, que o código novo nunca grava e por isso ficou parado no que era no deploy: as segundas pastas e tudo o que o código novo arquivou (movimentações, adições, importações) não aparecem nele. Quem entrou numa segunda pasta continua só na primeira, e um contato importado pelo código novo aparece em "Sem pasta". Os vínculos continuam em `contact_folder_links` para quando o código novo voltar.

**Antes do merge da branch `feature/email-dominios-plataforma`:**
1. Aplicar no Supabase `prisma/migrations/20261008120000_email_sender_domains/migration.sql` com
   `prisma db execute --file … --schema prisma/schema.prisma` e depois
   `prisma migrate resolve --applied 20261008120000_email_sender_domains` (aditiva: tabela nova + coluna nula).
   **Não** use `migrate deploy` aqui.
2. Envios em andamento da época da conexão por cliente ficam sem remetente. Conferir:
   `SELECT id, "organizationId", status FROM email_broadcasts WHERE status IN ('SENDING','PAUSED');`
   Se vier linha, deixe terminar antes do merge ou encerre (troque `<ids>`):
   ```sql
   UPDATE email_broadcast_recipients SET status = 'FAILED', error = 'Envio encerrado na troca para a conta de e-mail da plataforma' WHERE status = 'QUEUED' AND "broadcastId" IN (<ids>);
   UPDATE email_broadcasts SET status = 'DONE', "finishedAt" = now(), "lastDispatchAt" = NULL WHERE id IN (<ids>);
   ```
3. Contas Resend de clientes que usaram o E-mail antes desta mudança podem ter um webhook apontando para
   `/api/webhooks/resend/<id>` (agora responde 404): apague-o no painel do Resend do cliente.

**Antes do merge da branch `feature/tarefas-kanban-colunas`:** aplicar no Supabase
`prisma/migrations/20261008150000_task_board_columns/migration.sql` com `prisma db execute --file … --schema
prisma/schema.prisma` e depois `prisma migrate resolve --applied 20261008150000_task_board_columns` (aditiva:
tabela nova, duas colunas em `tasks` e FK com `SET NULL`). **Não** use `migrate deploy`.

**Antes do merge da branch `feature/tarefas-concluir-move-coluna`:** aplicar no Supabase
`prisma/migrations/20261014120000_task_board_done_column/migration.sql` com `prisma db execute --file … --schema
prisma/schema.prisma` e depois `prisma migrate resolve --applied 20261014120000_task_board_done_column`. Ela
acrescenta `task_board_columns.isDone`, liga a flag na coluna "Concluídas"/"Done" de cada empresa, leva as
tarefas concluídas que estavam em outras colunas para o topo dela e as abertas que estavam nela para o fim da
entrada. Não apaga nada, e o código anterior ignora a flag. **Não** use `migrate deploy`.

**Antes do merge da branch `feature/tarefas-coluna-pela-data`:** aplicar no Supabase
`prisma/migrations/20261014160000_task_board_date_buckets/migration.sql` com `prisma db execute --file … --schema
prisma/schema.prisma` e depois `prisma migrate resolve --applied 20261014160000_task_board_date_buckets`. Ela
acrescenta `task_board_columns.dateBucket` (único por empresa), liga a marca nas colunas "Atrasadas", "Hoje",
"Em breve" e "Sem data" (ou "Overdue", "Today", "Upcoming", "No date") e coloca as tarefas que nunca foram
colocadas (sem coluna; caíam na entrada) na coluna da data delas **no dia da migration** (horário de São Paulo),
as concluídas em "Concluídas" e, sem a coluna, na entrada. Não apaga nada, e o código anterior continua funcionando com ela.
**Não** use `migrate deploy`.

Sempre **backup antes** de migração destrutiva. Não confie no `npx prisma migrate status` em produção:
pelo mesmo histórico incompleto, ele lista como pendentes migrations que já estão aplicadas. Confira a
tabela ou coluna nova direto no Supabase.

**Antes do merge da branch `feature/email-conta-microsoft`:**

1. Aplicar no Supabase `prisma/migrations/20261015120000_email_sender_accounts/migration.sql` com `prisma db execute --file … --schema prisma/schema.prisma` e depois `prisma migrate resolve --applied 20261015120000_email_sender_accounts`. É aditiva: tabela nova, duas colunas com padrão, dois valores de enum e FK `SET NULL`. **Não** use `migrate deploy`.
2. Pôr `MICROSOFT_MAIL_CLIENT_ID` e `MICROSOFT_MAIL_CLIENT_SECRET` no hPanel (as duas) e reiniciar o app — as variáveis são lidas na subida.
3. O retorno de produção (`https://metodotia.com/api/email/microsoft/callback`) já está cadastrado no app.
4. Depois que houver envios pela Microsoft em produção, não volte o código para antes desta branch: os status `SENDING`/`UNCERTAIN` dos destinatários quebram a leitura no código antigo. Corrija para frente.

**Segredo do app Microsoft do E-mail:** o segredo "Envio de e-mail 2026-10-15" vence em **14/10/2028**. Para trocar: Azure → Registros de aplicativo → MetodoIA → Certificados e segredos → Novo segredo; atualizar `.env` e hPanel; apagar o antigo. Sem troca, os envios pela Microsoft pausam com erro do provedor até o segredo ser trocado; depois da troca, basta clicar em “Retomar envio” (as contas não precisam ser reconectadas).

**Antes do merge da branch `feature/email-conta-google`:**

1. Aplicar no Supabase `prisma/migrations/20261019120000_email_sender_google/migration.sql` com `prisma db execute --file … --schema prisma/schema.prisma` e depois `prisma migrate resolve --applied 20261019120000_email_sender_google`. Ela acrescenta o valor `GOOGLE` aos enums `EmailChannel` e `EmailSenderProvider` e troca o índice único de `email_sender_accounts` de `(organizationId)` para `(organizationId, provider)`; não apaga dado algum, e o código atual da produção continua funcionando com ela. **Não** use `migrate deploy`.
2. Pôr `GOOGLE_MAIL_PILOT_ORG_IDS`, `GOOGLE_MAIL_CLIENT_ID` e `GOOGLE_MAIL_CLIENT_SECRET` no hPanel (a primeira com os ids das empresas do piloto, separados por vírgula) e reiniciar o app — as variáveis são lidas na subida. **Ordem:** a lista do piloto entra antes ou junto com o client id e o secret, nunca depois: com as duas credenciais e sem a lista, todas as empresas já veem a opção Google. Sem o client id e o secret, a opção Google não aparece em lugar nenhum; sem a lista, todas as empresas a veem. Para achar os ids, rode no SQL editor do Supabase (só leitura) `select id, name, slug from organizations where slug in ('...');` (ou filtre por nome, `where name ilike '%...%'`) e cole os ids, separados por vírgula, na variável.
3. Projeto "MetodoIA E-mail" no Google Cloud (separado do projeto do "Entrar com Google", que usa `GOOGLE_CLIENT_*`): cliente OAuth Web com os retornos `https://metodotia.com/api/email/google/callback` e `http://localhost:3000/api/email/google/callback`, escopos `openid`, `userinfo.email`, `userinfo.profile` e `gmail.send`, tipo de usuário External e status **Testing**, com as contas de teste cadastradas como usuários de teste (até 100). Em Testing a autorização de cada conta vence em **7 dias**: a conta aparece como "precisa reconectar" e basta conectar de novo.
4. **Não publicar o projeto ("In production") antes da aprovação da Google.** Sem ela aparece a tela de "app não verificado" e há um teto **vitalício** de 100 contas novas no projeto, que não pode ser zerado.
5. A aprovação do escopo `gmail.send` é pedida pelo dono do projeto (spec §3: página inicial e política de privacidade em `metodotia.com`, domínio confirmado no Search Console, vídeo não listado no YouTube, em inglês, e a justificativa de cada escopo). **Depois de aprovar:** mudar o projeto para "In production" e **apagar `GOOGLE_MAIL_PILOT_ORG_IDS`** no hPanel, reiniciando o app, para todas as empresas verem a opção. Tirar também do catálogo (`pt.json` e `en.json`, as mesmas chaves) o que só vale no período de teste: em `emailBroadcast.channel.googleError.cancelled`, a frase “Enquanto o envio pelo Google está em teste, só contas da lista de teste conseguem conectar.” / “While sending through Google is in testing, only accounts on the test list can connect.”; em `emailBroadcast.channel.googleReconnectBody`, o trecho “a conexão de teste de 7 dias venceu” / “the 7-day test connection expired” (a lista fica “senha trocada ou acesso revogado” / “password changed or access revoked”).
6. Depois que houver conta Google conectada em produção, não volte o código para antes desta branch: o código antigo pega a primeira conta da empresa sem olhar o provedor. Corrija para frente.

**Segredo do cliente OAuth Google do E-mail:** o segredo do cliente "MetodoIA E-mail" não vence por padrão, então não há data de troca. Se vazar: Google Cloud → APIs e serviços → Credenciais → cliente "MetodoIA E-mail" → criar um segredo novo; atualizar `GOOGLE_MAIL_CLIENT_SECRET` no `.env` e no hPanel (e reiniciar o app); só então apagar o antigo.

**Antes do merge da branch `feature/email-conta-smtp`:**

1. Aplicar no Supabase `prisma/migrations/20261021120000_email_sender_smtp/migration.sql` com `prisma db execute --file … --schema prisma/schema.prisma` e depois `prisma migrate resolve --applied 20261021120000_email_sender_smtp`. Ela acrescenta o valor `SMTP` aos enums `EmailChannel` e `EmailSenderProvider` e as colunas opcionais `hourlyLimit` e `dailyLimit` em `email_sender_accounts`; não apaga dado algum, e o código atual da produção continua funcionando com ela. **Não** use `migrate deploy`. **Sem ela, o deploy quebra o E-mail de todas as empresas, não só das que vão usar SMTP:** o cartão SMTP aparece para todas, então a página E-mail e o formulário do novo e-mail (que consultam o provedor `SMTP`) e o laço de envio da Microsoft e da Google (que lê as colunas `hourlyLimit` e `dailyLimit` da conta antes de cada e-mail) falham até a migration entrar.
2. Nenhuma variável nova no hPanel: o canal só usa o que já existe, a `INTEGRATION_ENC_KEY` (criptografa a senha; se ela mudar, as senhas guardadas deixam de abrir e a conta vira "precisa reconectar") e a `NEXT_PUBLIC_SITE_URL` (de onde sai o nome dito ao servidor no EHLO). A única dependência do ambiente é a Hostinger deixar sair a conexão para o servidor SMTP do cliente (ela confirmou que deixa); o primeiro "Testar e salvar" em produção prova isso.
3. Depois do merge e do deploy, cadastrar a conta do cliente em `/app/email/smtp` e fazer um envio pequeno de teste, só para endereços autorizados.
4. Depois que houver conta ou envio SMTP em produção, não volte o código para antes desta branch: o código antigo não conhece o valor `SMTP` dos enums e quebra ao ler esses envios. Corrija para frente.

**Envio por SMTP, notas de suporte** (spec `docs/superpowers/specs/2026-10-21-email-conta-smtp-design.md`, §4.1, §5.3 e §10):

- `tls_failed` ("Não foi possível abrir a conexão segura com servidor:porta"): primeiro, conferir a segurança: SSL/TLS na 465; STARTTLS na 587 e na 2525. A 587 ou a 2525 com SSL/TLS dá "wrong version number", e um servidor que não aceita o STARTTLS também cai aqui. Com a segurança certa, o certificado não confere com o nome: a pessoa deve usar o servidor que o provedor indica para programas de e-mail (o nome do próprio provedor), e não `smtp.<domínio do cliente>`, cujo certificado costuma ser de outro nome. O certificado é sempre conferido e não há opção para desligar.
- `too_many_tests`: a empresa fez 10 testes de conexão em 10 minutos (a conta é por processo, na memória). Cada teste libera a vaga 10 minutos depois de começar; é só esperar.
- `connection_failed` na porta 465: tentar a 587 com STARTTLS. Se a falha vier em servidores e portas que respondem de fora, suspeite de bloqueio de saída da hospedagem; a saída seria um relay por HTTPS, fora desta fase.
- `auth_failed` no teste, ou envio pausado com a conta "precisa reconectar" (`NEEDS_RECONNECT`): o servidor recusou o usuário ou a senha. A pessoa informa a senha nova em `/app/email/smtp` e clica em "Retomar envio".
- Envio pausado com `account_blocked`: o servidor recusou o endereço do remetente (ou o relay) para esse login, em geral porque o e-mail da conta não é um endereço que o usuário do login pode usar.
- Limite por hora baixo deixa o envio lento: 100 por hora é um e-mail a cada 36 s, então 500 destinatários levam cerca de 5 h. O envio roda dentro do processo do site (`after()`, sem fila), e um restart do Passenger ou um redeploy (todo merge na `main`) o interrompe até alguém clicar em "Retomar envio". Ninguém recebe duas vezes (o e-mail que estava no ar vira "Situação incerta"), mas evite mergear na `main` com um envio longo em andamento. Um cron que retome sozinho fica para depois.
- Os limites do provedor não são conhecidos pelo MétodoAI: a empresa informa os dela. Se o provedor recusar por limite, o envio pausa com `daily_limit` e continua com "Retomar envio" quando a janela do provedor liberar.

**Antes do merge da branch `feature/crm-grupo-whatsapp-piloto` (o "Adicionar a grupo do WhatsApp", que substitui o PR #262):** aplicar no Supabase `prisma/migrations/20261028120000_whatsapp_group_add/migration.sql` com `npx prisma db execute --file prisma/migrations/20261028120000_whatsapp_group_add/migration.sql --schema prisma/schema.prisma` e depois `npx prisma migrate resolve --applied 20261028120000_whatsapp_group_add`. Ela é aditiva: dois enums (`WhatsappGroupAddStatus` e `WhatsappGroupAddItemStatus`) e duas tabelas (`whatsapp_group_add_runs` e `whatsapp_group_add_items`, com os índices e a FK dos itens para a rodada, `ON DELETE CASCADE`). Não altera tabela nem dado existente, e o código atual da produção continua funcionando com ela. **Não** use `migrate deploy`. **Aplicada no Supabase em 12/11/2026; PR #265 juntado no mesmo dia.**

**Antes do merge da branch `feature/whatsapp-oficial-piloto` (o WhatsApp oficial, que substitui o PR #206):**
1. Aplicar no Supabase `prisma/migrations/20261112120000_whatsapp_cloud/migration.sql` com `npx prisma db execute --file prisma/migrations/20261112120000_whatsapp_cloud/migration.sql --schema prisma/schema.prisma` e depois `npx prisma migrate resolve --applied 20261112120000_whatsapp_cloud`. Ela é aditiva: um enum (`WhatsappCloudMessageType`) e cinco tabelas (`whatsapp_cloud_numbers`, `_conversations`, `_messages`, `_templates` e `_campaigns`), com chaves estrangeiras só entre elas. **Sem ela, o deploy quebra campanhas e o limite de números de WhatsApp de todas as empresas** (veja o aviso em "Deploy"). A pasta nasceu como `20260928120000_whatsapp_cloud` no PR #206 e foi renomeada ao trazer a `main`, para vir depois das migrations que a `main` já levou ao Supabase. **Não** use `migrate deploy`. **Aplicada no Supabase em 17/11/2026, numa transação, e conferida pelas tabelas.**
2. Na Hostinger: `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` e `WHATSAPP_CLOUD_ORG_IDS` só com a empresa do piloto (vazia = ninguém vê a tela oficial nem dispara campanha oficial). Depois de salvar, **reinicie o app no hPanel**: as variáveis só são lidas na subida. Em 17/11/2026 elas foram salvas e só passaram a valer depois do reinício.
3. Na Meta, depois do deploy: a URL de retorno `https://metodotia.com/api/webhooks/whatsapp-cloud` com o mesmo `META_WEBHOOK_VERIFY_TOKEN` (§7, "Configurar a Meta"). Use só letras e números no token, e um valor diferente do usado no teste local. Na tabela "Campos do webhook", no fim da mesma tela, os campos vêm **todos desligados**: assine `messages` e `message_template_status_update`. Sem isso, nenhuma resposta nem status chega (teste real de 17/11/2026).

**Antes do merge da branch `feature/crm-status-declinada` (o status "Declinada" da oportunidade):**
- Aplicar no Supabase `prisma/migrations/20261124120000_opportunity_declined/migration.sql`:
  `npx prisma db execute --file prisma/migrations/20261124120000_opportunity_declined/migration.sql --schema prisma/schema.prisma`;
  depois, `npx prisma migrate resolve --applied 20261124120000_opportunity_declined`.
- Ela só acrescenta o valor `DECLINED` ao enum `OpportunityStatus` (`ADD VALUE IF NOT EXISTS`). Não mexe em linha nem em coluna, e o
  código atual da produção continua funcionando com ela.
- **Não** use `migrate deploy`.
- Sem ela, o deploy funciona até alguém escolher "Declinada"; aí a gravação falha.
- **Aplicada no Supabase em 24/11/2026; PRs #280, #281 e #282 juntados no mesmo dia.**

**Antes do merge da branch `feature/crm-contato-cpf` (o CPF no contato):**
- Aplicar no Supabase `prisma/migrations/20261124130000_contact_cpf/migration.sql`:
  `npx prisma db execute --file prisma/migrations/20261124130000_contact_cpf/migration.sql --schema prisma/schema.prisma`;
  depois, `npx prisma migrate resolve --applied 20261124130000_contact_cpf`.
- Ela só acrescenta a coluna `cpf` (texto, opcional) na tabela `contacts` (`ADD COLUMN IF NOT EXISTS`). Não mexe em linha
  existente, e o código atual da produção continua funcionando com ela.
- **Não** use `migrate deploy`.
- **Sem ela, o deploy quebra as telas de contato:** o Prisma lê a coluna `cpf` em toda consulta de contato.
- **Aplicada no Supabase em 24/11/2026; PR #283 juntado no mesmo dia.**

**Antes do merge da branch `fix/seguranca-identidade` (versão da sessão do usuário):**
- Aplicar no Supabase `prisma/migrations/20261125120000_user_session_version/migration.sql`:
  `npx prisma db execute --file prisma/migrations/20261125120000_user_session_version/migration.sql --schema prisma/schema.prisma`;
  depois, `npx prisma migrate resolve --applied 20261125120000_user_session_version`.
- Ela só acrescenta a coluna `sessionVersion` (inteiro, padrão 0) na tabela `users` (`ADD COLUMN IF NOT EXISTS`). Toda
  linha existente fica com 0, que é o que as sessões abertas antes da mudança carregam: ninguém é desconectado por ela, e o
  código atual da produção continua funcionando com ela.
- **Não** use `migrate deploy`.
- **Sem ela, o deploy derruba o login de todo mundo:** a sessão é conferida contra essa coluna a cada pedido.

**Antes do merge da branch `feature/obras-etapa-1` (módulo Obras, PR 1):**
- Aplicar no Supabase `prisma/migrations/20261201185513_obras/migration.sql`:
  `npx prisma db execute --file prisma/migrations/20261201185513_obras/migration.sql --schema prisma/schema.prisma`;
  depois, `npx prisma migrate resolve --applied 20261201185513_obras`.
- Ela só **cria**: os tipos `ObraStatus` e `ObraFileKind`, as tabelas `obras` e `obra_files`, quatro índices
  (`obras_organizationId_code_key` único, `obras_organizationId_status_idx`, `obra_files_organizationId_obraId_idx`,
  `obra_files_organizationId_rdoId_idx`) e a chave `obra_files_obraId_fkey` (RESTRICT). Não mexe em nenhuma tabela que já
  existe nem apaga nada. Conferir depois com `SELECT count(*) FROM obras;` (deve dar 0).
- **Não** use `migrate deploy`.
- Sem ela, só as telas de Obras falham (o resto do app não lê essas tabelas, e o módulo está em prévia).
- **Depois do deploy:** preencher `PREVIEW_MODULES_ORG_IDS` no hPanel com os ids das empresas do grupo e reiniciar o
  app. Vazia, o módulo não aparece para ninguém.
- **Aplicada no Supabase em 02/12/2026** pelo SQL Editor (BEGIN/COMMIT), conferida com `SELECT count(*) FROM obras;`.

**Antes do merge da branch `feature/obras-rdo` (módulo Obras, PR 2a: RDO):**
- Aplicar no Supabase `prisma/migrations/20261202144646_obras_rdo/migration.sql` pelo **SQL Editor**: num editor vazio,
  `BEGIN;`, o arquivo inteiro e `COMMIT;` (guia 07). Ela não tem `ALTER TYPE … ADD VALUE`, então vai inteira na
  transação.
- Ela só **cria**: os tipos `RdoStatus` e `RdoWeather`, as tabelas `rdos`, `rdo_labor`, `rdo_equipment` e
  `status_transitions`, os índices (com os únicos `rdos_obraId_number_key` e `rdos_obraId_date_key`) e as chaves das
  tabelas novas (`rdos` → `obras` RESTRICT; `rdo_labor` e `rdo_equipment` → `rdos` CASCADE). Não mexe em tabela que
  já existe nem apaga nada. Conferir num editor separado com `SELECT count(*) FROM rdos;` (deve dar 0).
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- Sem ela, só a aba RDO e as telas de RDO falham (o módulo está em prévia).
- **Aplicada no Supabase em 02/12/2026** pelo SQL Editor (BEGIN/COMMIT), conferida com `SELECT count(*) FROM rdos;`.

**Antes do merge da branch `feature/obras-rdo-fotos` (módulo Obras, PR 2b: fotos e PDF do RDO):**
- Num editor do SQL Editor, conferir antes `SELECT count(*) FROM obra_files WHERE "rdoId" IS NOT NULL;` (deve dar 0:
  nenhuma linha aponta para um RDO ainda, então a chave entra sem conflito).
- Aplicar `prisma/migrations/20261202170505_obras_rdo_photos/migration.sql` num editor vazio: `BEGIN;`, o arquivo
  inteiro e `COMMIT;` (guia 07).
- Ela só acrescenta a chave `obra_files_rdoId_fkey` (`obra_files.rdoId` → `rdos.id`, RESTRICT). Não cria nem apaga
  tabela. Conferir num editor separado com
  `SELECT conname FROM pg_constraint WHERE conname = 'obra_files_rdoId_fkey';` (1 linha) e pôr o label
  `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- Sem ela, o app funciona igual: o Prisma lê a relação sem a chave, que é só proteção a mais (um RDO não some com
  fotos penduradas).
- **Aplicada no Supabase em 02/12/2026** pelo SQL Editor (BEGIN/COMMIT), conferida em `pg_constraint`
  (`confdeltype` = `r`). A primeira execução entrou; uma segunda acusou `42710` (já existe) e não mudou nada.

**Antes do merge da branch `feature/obras-etapa-1-pr3` (módulo Obras, PR 3a: ocorrências e linha do tempo):**
- Num editor do SQL Editor, conferir antes `SELECT count(*) FROM obra_files WHERE "occurrenceId" IS NOT NULL;` (deve
  dar 0).
- Aplicar `prisma/migrations/20261202180429_obras_occurrences/migration.sql` num editor vazio: `BEGIN;`, o arquivo
  inteiro e `COMMIT;` (guia 07). Ela não tem `ALTER TYPE … ADD VALUE`, então vai inteira na transação.
- Ela só **cria** o tipo `ObraOccurrenceKind`, a tabela `obra_occurrences`, o índice
  `obra_occurrences_organizationId_obraId_date_idx` e as chaves `obra_occurrences_obraId_fkey` e
  `obra_files_occurrenceId_fkey` (as duas RESTRICT). Não apaga nada. Conferir num editor separado:
  `SELECT count(*) FROM obra_occurrences;` (0) e
  `SELECT conname FROM pg_constraint WHERE conname IN ('obra_occurrences_obraId_fkey', 'obra_files_occurrenceId_fkey');`
  (2 linhas). Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, a ficha de toda obra quebra ao abrir:** a aba Geral, que abre por padrão, conta as ocorrências abertas
  (`openOccurrenceCount`), e as abas Ocorrências e Linha do tempo também leem a tabela nova. Por isso ela vai **antes**
  do merge (o módulo está em prévia, então só as empresas de `PREVIEW_MODULES_ORG_IDS` seriam afetadas).

**Antes do merge da branch `feature/obras-etapa-1-pr3b` (módulo Obras, PR 3b: a obra em tarefas, lançamentos e compras):**
- Aplicar `prisma/migrations/20261203141537_obras_links/migration.sql` num editor vazio: `BEGIN;`, o arquivo inteiro e
  `COMMIT;` (guia 07). Ela não tem `ALTER TYPE … ADD VALUE`, então vai inteira na transação.
- Ela só **acrescenta** a coluna `obraId` (texto, vazia, sem chave estrangeira) em `tasks`, `finance_entries` e
  `purchase_orders`, e os índices `tasks_organizationId_obraId_idx`, `finance_entries_organizationId_obraId_idx` e
  `purchase_orders_organizationId_obraId_idx`. Não apaga nada. Conferir num editor separado:
  `SELECT table_name FROM information_schema.columns WHERE column_name = 'obraId' AND table_name IN ('tasks', 'finance_entries', 'purchase_orders');`
  (3 linhas; o filtro é porque `obra_files`, `rdos` e `obra_occurrences` já têm `obraId`) e
  `SELECT indexname FROM pg_indexes WHERE indexname IN ('tasks_organizationId_obraId_idx', 'finance_entries_organizationId_obraId_idx', 'purchase_orders_organizationId_obraId_idx');`
  (3 linhas). Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, Tarefas, Financeiro e Compras quebram para todas as empresas**, não só as da prévia: as leituras dessas
  três tabelas passam a pedir a coluna `obraId`. Por isso ela vai **antes** do merge, sem exceção.

**Antes do merge da branch `feature/obras-etapa-2` (módulo Obras, PR 4a: cronograma):**
- Aplicar `prisma/migrations/20261203181232_obras_activities/migration.sql` num editor vazio: `BEGIN;`, o arquivo
  inteiro e `COMMIT;` (guia 07). Ela não tem `ALTER TYPE … ADD VALUE`, então vai inteira na transação.
- Ela só **cria** a tabela `obra_activities`, os índices `obra_activities_organizationId_obraId_idx` e
  `obra_activities_organizationId_parentId_idx` e as chaves `obra_activities_obraId_fkey` e
  `obra_activities_parentId_fkey` (as duas RESTRICT). Não apaga nada. Conferir num editor separado:
  `SELECT count(*) FROM obra_activities;` (0) e
  `SELECT conname FROM pg_constraint WHERE conname IN ('obra_activities_obraId_fkey', 'obra_activities_parentId_fkey');`
  (2 linhas). Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, a aba Planejamento de toda obra quebra ao abrir** (o Geral ainda não lê a tabela nova). O módulo está em
  prévia, então só as empresas de `PREVIEW_MODULES_ORG_IDS` seriam afetadas; mesmo assim ela vai **antes** do merge.

**Antes do merge da branch `feature/obras-etapa-2-pr4b` (módulo Obras, PR 4b: avanço no RDO):**
- Aplicar `prisma/migrations/20261204134357_obras_rdo_progress/migration.sql` num editor vazio: `BEGIN;`, o arquivo
  inteiro e `COMMIT;` (guia 07). Ela não tem `ALTER TYPE … ADD VALUE`, então vai inteira na transação.
- Ela só **cria** a tabela `rdo_progress`, o índice único `rdo_progress_rdoId_activityId_key`, o índice
  `rdo_progress_organizationId_activityId_idx` e as chaves `rdo_progress_rdoId_fkey` (CASCADE) e
  `rdo_progress_activityId_fkey` (RESTRICT). Não apaga nada. Conferir num editor separado:
  `SELECT count(*) FROM rdo_progress;` (0) e
  `SELECT conname FROM pg_constraint WHERE conname IN ('rdo_progress_rdoId_fkey', 'rdo_progress_activityId_fkey');`
  (2 linhas). Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, todo RDO e a aba Planejamento quebram ao abrir, e salvar RDO falha** (os três leem a tabela nova). O
  módulo está em prévia, então só as empresas de `PREVIEW_MODULES_ORG_IDS` seriam afetadas; mesmo assim ela vai
  **antes** do merge.

**Antes do merge da branch `feature/obras-etapa-3` (módulo Obras, PR 5a: aprovação de compra):**
- Aplicar `prisma/migrations/20261204172854_obras_purchase_approval/migration.sql` num editor vazio: `BEGIN;`, o
  arquivo inteiro e `COMMIT;` (guia 07). Ela tem `ALTER TYPE … ADD VALUE`, que roda dentro da transação no Postgres
  12 em diante, porque nada na mesma transação usa os valores novos.
- Ela **acrescenta** `PENDING_MANAGER` e `PENDING_DIRECTOR` ao enum `PurchaseOrderStatus` e a coluna `version` em
  `purchase_orders` (padrão 0). Também **cria** a tabela `purchase_approval_policies` e o índice único
  `purchase_approval_policies_organizationId_key`. Não apaga nada. Conferir num editor separado:
  `SELECT enum_range(NULL::"PurchaseOrderStatus");` (8 valores, os dois novos no fim),
  `SELECT count(*) FROM purchase_approval_policies;` (0) e
  `SELECT count(*) FROM purchase_orders WHERE version <> 0;` (0). Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, Suprimentos inteiro quebra** para todas as empresas, não só as da prévia: lista, detalhe e actions de
  compra leem a coluna `version`. A migration vai **antes** do merge. Com ela aplicada e o código antigo ainda no ar,
  nada muda: a coluna tem padrão e os valores novos não são usados.

**Antes do merge da branch `feature/obras-etapa-3-pr5b` (módulo Obras, PR 5b: solicitação de compra):**
- **Primeiro**, num editor separado, a conferência de 5 números (o SELECT está no corpo do PR): compras a
  renumerar, dessas as já pedidas ao fornecedor, compras sem código, empresas expostas (houve exclusão no ano) e
  códigos repetidos fora do formato `0001/26`. Com compra a renumerar, a migration falharia no índice único: rodar
  antes a renumeração do plano (Task 1, passo 6), no mesmo `BEGIN`. Com compra **já pedida** a renumerar, ou com
  repetido fora do formato (a renumeração não o trata), **parar**: o Eduardo decide antes.
- Aplicar `prisma/migrations/20261207130031_obras_purchase_requests/migration.sql` num editor vazio: `BEGIN;`, o
  arquivo inteiro e `COMMIT;` (guia 07).
- Ela **cria** o enum `PurchaseRequestStatus`, as tabelas `purchase_requests` e `purchase_request_items`, a coluna
  `requestItemId` em `purchase_order_items` (com índice único e FK) e o índice único
  `purchase_orders_organizationId_code_key`. Não apaga nada. Conferir num editor separado:
  `SELECT count(*) FROM purchase_requests;` (0) e
  `SELECT indexname FROM pg_indexes WHERE indexname IN ('purchase_orders_organizationId_code_key', 'purchase_order_items_requestItemId_key');`
  (2 linhas). Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, Suprimentos quebra** para todas as empresas: o detalhe, a edição e o recebimento de compra leem a
  coluna nova. A migration vai **antes** do merge, e o merge logo depois dela. Com ela aplicada e o código antigo
  ainda no ar, só uma coisa muda: o código antigo conta as compras do ano + 1, então, depois de alguém apagar um
  rascunho do ano, a próxima compra repetiria um número e agora falha no índice (a pessoa vê erro e tenta de novo,
  com o mesmo resultado, até o deploy). A coluna nova é opcional e não afeta o resto.

**Antes do merge da branch `feature/obras-etapa-3-pr5c` (módulo Obras, PR 5c: histórico de preços):**
- Só para saber, num editor separado: `SELECT count(*) FROM purchase_orders WHERE status IN ('APPROVED', 'ORDERED',
  'PARTIAL', 'RECEIVED') AND "approvedAt" IS NULL;` (esperado 0). Não bloqueia: uma compra contada aqui aparece no
  histórico sem data, no fim, e nunca num filtro de período.
- Aplicar `prisma/migrations/20261207144820_obras_purchase_price_index/migration.sql` num editor vazio: `BEGIN;`, o
  arquivo inteiro e `COMMIT;` (guia 07). Ela só **cria** o índice `purchase_order_items_organizationId_itemId_idx`;
  não apaga nada. Enquanto o índice é criado, gravar linha de compra espera por um instante (a tabela é pequena).
- Conferir num editor separado:
  `SELECT indexname FROM pg_indexes WHERE indexname = 'purchase_order_items_organizationId_itemId_idx';` (1 linha).
  Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, nada quebra:** o histórico e as dicas funcionam, só ficam mais lentos com muitas compras. Mesmo assim, a
  migration vai antes do merge, como sempre.

**Antes do merge da branch `feature/obras-etapa-4` (módulo Obras, PR 6a: atividade na compra e no lançamento):**
- Só para saber, num editor separado, antes (anote os três números):

      WITH src AS (
        SELECT poi."purchaseOrderId" AS id, poi."organizationId" AS org,
               min(pr."activityId") AS act, count(DISTINCT pr."activityId") AS n, min(pr."obraId") AS obra
        FROM purchase_order_items poi
        JOIN purchase_request_items pri ON pri.id = poi."requestItemId" AND pri."organizationId" = poi."organizationId"
        JOIN purchase_requests pr ON pr.id = pri."requestId" AND pr."organizationId" = pri."organizationId"
        WHERE pr."activityId" IS NOT NULL
        GROUP BY poi."purchaseOrderId", poi."organizationId"
      ), ok AS (
        SELECT po.id, po."organizationId", po."obraId" FROM src
        JOIN purchase_orders po ON po.id = src.id AND po."organizationId" = src.org
        WHERE src.n = 1 AND po."obraId" = src.obra
      )
      SELECT (SELECT count(*) FROM ok) AS compras,
             (SELECT count(*) FROM src WHERE src.n > 1) AS compras_com_duas_atividades,
             (SELECT count(*) FROM finance_entries fe JOIN ok ON fe."purchaseOrderId" = ok.id
                AND fe."organizationId" = ok."organizationId" AND fe."obraId" = ok."obraId") AS despesas;

  `compras_com_duas_atividades` deve dar 0 (o "Gerar compra" nunca faz isso).
- Aplicar `prisma/migrations/20261207173217_obras_cost_activity/migration.sql` num editor vazio: `BEGIN;`, o arquivo
  inteiro e `COMMIT;` (guia 07). Ela **cria** as colunas `activityId` em `purchase_orders` e `finance_entries`, os
  dois índices, e preenche a atividade das compras geradas de solicitação com atividade e das despesas lançadas
  delas. Não apaga nada, e o preenchimento pode ser rodado de novo, sem efeito sobre o que já foi preenchido.
  Enquanto os índices são criados, gravar compra ou lançamento espera por um instante.
- Conferir num editor separado: `SELECT (SELECT count(*) FROM purchase_orders WHERE "activityId" IS NOT NULL) AS
  compras, (SELECT count(*) FROM finance_entries WHERE "activityId" IS NOT NULL) AS despesas;` (os mesmos números de
  antes). Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, quebra:** o código novo lê e grava as duas colunas, e a compra e o lançamento dariam erro. A migration
  vai antes do merge.

**Antes do merge da branch `feature/orcamentos-7b` (módulo Orçamentos, PR 7b-1: as Tabelas SINAPI):**
- Passo 0, num editor vazio do SQL Editor (confere o projeto e que nada disto existe ainda):

      SELECT
        (SELECT string_agg(table_name, ', ' ORDER BY table_name) FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name IN ('proposals', 'opportunities', 'obras')) AS devem_existir,
        (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN
          ('sinapi_imports', 'sinapi_items', 'sinapi_recipe_lines', 'sinapi_tables', 'sinapi_prices',
           'budget_settings')) AS tabelas_novas,
        (SELECT count(*) FROM pg_type WHERE typname IN ('SinapiRegime', 'SinapiImportStatus', 'SinapiItemKind'))
          AS enums_novos;

  Tem de dar `obras, opportunities, proposals | 0 | 0`. Outra coisa: parar.
- Aplicar `prisma/migrations/20261210181439_orcamentos_sinapi/migration.sql` num editor vazio: `BEGIN;`, o arquivo
  inteiro e `COMMIT;` (guia 07). Ela só **cria**: os enums `SinapiRegime`, `SinapiImportStatus` e `SinapiItemKind`, as
  tabelas `sinapi_imports`, `sinapi_items`, `sinapi_recipe_lines`, `sinapi_tables`, `sinapi_prices` e
  `budget_settings`, 10 índices e a FK do preço para a tabela. Não mexe em tabela existente nem apaga nada.
- Conferir num editor separado (a mesma consulta do passo 0): `obras, opportunities, proposals | 6 | 3`. Depois, o
  label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, quebra:** a tela "Tabelas SINAPI" lê `sinapi_tables`, e daria erro nas empresas da prévia que instalarem
  o módulo. A migration vai antes do merge.

**Antes do merge da branch `feature/orcamentos-7c1` (módulo Orçamentos, PR 7c-1: o orçamento existe):**
- Passo 0, num editor vazio do SQL Editor, o arquivo `0-passo0.sql` (confere o projeto e que nada disto existe
  ainda). Tem de dar `obras, opportunities, proposals, sinapi_tables | 0 | 0 | 0`. Outra coisa: parar.
- O arquivo `1-migration.sql`, num editor vazio: é `BEGIN;`, o
  `prisma/migrations/20261214133852_orcamentos_budgets/migration.sql` inteiro e `COMMIT;`. Ela só **cria**: os enums
  `BudgetVersionStatus` e `BudgetNodeKind`, as tabelas `budgets`, `budget_versions`, `budget_nodes` e
  `budget_input_prices`, 10 índices, 5 FKs (a de `budget_versions` para `sinapi_tables` é `RESTRICT`) e as colunas
  `bdi` e `tax` do `budget_settings`, com 0. Não mexe em dado existente.
- Conferir com o `2-conferencia.sql`: `obras, opportunities, proposals, sinapi_tables | 4 | 2 | 2`. Depois, o label
  `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, quebra:** a tela "Orçamentos" lê `budgets`, e a exclusão de tabela SINAPI passa a depender da FK.

**Antes do merge da branch `feature/orcamentos-7c3b1` (módulo Orçamentos, PR 7c-3b-1: versões, aprovar e apagar):**
- Passo 0, num editor vazio do SQL Editor, o arquivo `0-passo0.sql`. Tem de dar `1 | 0` (a tabela `budget_nodes`
  existe e o índice ainda não). Outra coisa: parar.
- O arquivo `1-migration.sql`, num editor vazio: é `BEGIN;`, o
  `prisma/migrations/20261215172227_orcamentos_node_parent_index/migration.sql` inteiro e `COMMIT;`. Ela só **cria** o
  índice `budget_nodes_parentId_idx`. Não mexe em dado.
- Conferir com o `2-conferencia.sql`: `1 | 1`. Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, não quebra, mas fica lento:** apagar um rascunho, um orçamento ou uma etapa grande varre a tabela
  `budget_nodes` inteira a cada linha apagada (com 5.000 linhas e a tabela a ~50 mil, 21–25 s sem o índice; 0,2–0,5 s
  com ele, na medida do `measure:budget`).

**Antes do merge da branch `feature/orcamentos-7d` (módulo Orçamentos, PR 7d: gerar a proposta):**
- Passo 0, num editor vazio do SQL Editor, o arquivo `0-passo0.sql`. Tem de dar `1 | 1 | 0 | 0 | 14 | 2 | <itens>`;
  anote os itens (acima de 100.000, parar: a troca do tipo reescreve `proposal_items` e trava a tabela enquanto
  isso). Outra coisa: parar.
- O arquivo `1-migration.sql`, num editor vazio: é `BEGIN;`, o
  `prisma/migrations/20261221151152_orcamentos_proposta_gerada/migration.sql` inteiro e `COMMIT;`. Acrescenta
  `proposals.budgetVersionId` (nula, índice único, FK NO ACTION para `budget_versions`) e `proposal_items.unit`
  (nula), e alarga `proposal_items.quantity` para DECIMAL(15,3). Não apaga nem muda dado.
- Conferir com o `2-conferencia.sql`: `1 | 1 | 1 | 1 | 15 | 3 | <os mesmos itens> | a | 1`. Depois, o label
  `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Antes do merge, sem falta:** o código novo lê as colunas novas; sem elas, a lista e o detalhe das propostas
  quebram. O código de hoje convive com a migration (as colunas são nulas; o tipo novo lê e grava como antes).

**Antes do merge da branch `feature/orcamentos-7e` (módulo Orçamentos, PR 7e: virar o previsto da obra):**
- Passo 0, num editor vazio do SQL Editor, o arquivo `0-passo0.sql`. Tem de dar `1 | 1 | 0 | <obras>`; anote as
  obras. Outra coisa: parar.
- O arquivo `1-migration.sql`, num editor vazio: é `BEGIN;`, o
  `prisma/migrations/20261221181700_orcamentos_previsto_obra/migration.sql` inteiro e `COMMIT;`. Acrescenta
  `obras.budgetVersionId` (nula, índice não único, FK RESTRICT para `budget_versions`). Não apaga nem muda dado.
- Conferir com o `2-conferencia.sql`: `1 | 1 | 1 | <as mesmas obras> | r | 1 | 0`. Depois, o label
  `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Antes do merge, sem falta:** o código novo lê a coluna nova; sem ela, a página da obra quebra. O código de hoje
  convive com a migration (a coluna é nula e ele não a conhece).

**Antes do merge da branch `feature/obras-contratos-8a` (Obras, etapa 5, PR 8a: o contrato do cliente por data):**
- Passo 0, num editor vazio do SQL Editor, o arquivo `0-passo0.sql`. Tem de dar `1 | 1 | 1 | 1 | 0 | 0 | 0 |
  <lançamentos>`; anote os lançamentos. Outra coisa: parar.
- O arquivo `1-migration.sql`, num editor vazio: é `BEGIN;`, o
  `prisma/migrations/20261222155135_obras_contratos/migration.sql` inteiro e `COMMIT;`. Cria os tipos
  `ObraContractKind` e `ObraMeasurementStatus`, as tabelas `obra_contracts`, `obra_contract_amendments`,
  `obra_contract_installments`, `obra_measurements` e `obra_measurement_lines` (vazias) e a coluna
  `finance_entries.obraContractId` (nula, com índice). Não apaga nem muda dado.
- Conferir com o `2-conferencia.sql`: `1 | 1 | 1 | 1 | 5 | 1 | 2 | <os mesmos lançamentos> | 0 | 1 | r | n | c | c |
  c | c | c | r`. Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Antes do merge, sem falta:** o código novo lê a coluna e as tabelas novas; sem elas, a obra e o Financeiro
  quebram. O código de hoje convive com a migration (não as conhece).

### E-mail: caixa de entrada por IMAP

Opcional, dentro da conta SMTP (spec `docs/superpowers/specs/2026-10-23-email-caixa-imap-design.md`). Mostra a aba "Caixa de entrada" no canal SMTP (`/app/email?canal=smtp&aba=caixa`), com leitura, resposta e anexos. **Não há migração, variável de ambiente nem piloto:** as configurações do IMAP (servidor, porta e segurança) ficam dentro das credenciais criptografadas que a conta SMTP já guarda, e uma conta antiga, sem elas, abre normalmente e só não tem caixa. A caixa reaproveita a tela `emailInbox` (opt-in) e o módulo `marketing`, a mesma da caixa Microsoft: dono e admins veem; membro só vê se o modelo de acesso dele marcar `email` e `emailInbox`.

**Ligar para o Varandas (depois do merge e do deploy):**

1. Em `/app/email/smtp`, editar a conta SMTP que já existe (não precisa refazer a conta).
2. Marcar "Mostrar a caixa de entrada no MétodoAI". O servidor vem sugerido a partir do SMTP: para a KingHost, `imap.kinghost.net`, porta **993** (SSL/TLS). Conta de revenda usa `imap.uni5.net`.
3. Digitar a senha da caixa de novo, no campo "Senha" do topo do formulário (ligar o IMAP, ou trocar o servidor ou a porta dele, pede a senha: a guardada só vale para os servidores em que foi digitada) e clicar em "Testar e salvar". O login do IMAP é o mesmo usuário e a mesma senha do SMTP: não existe senha própria do IMAP. O teste faz também o login no IMAP e só grava se passar.
4. **A saída na porta 993 a partir da Hostinger ainda não foi provada:** o primeiro "Testar e salvar" em produção prova. `imap_connection_failed` com servidor e porta certos é o sinal de porta bloqueada: tente a 143 com STARTTLS antes de suspeitar de qualquer outra coisa (se a 143 também falhar, aí sim bloqueio de saída da hospedagem). `imap_tls_failed` não é bloqueio: quase sempre é certificado, e o servidor digitado não é o nome que o certificado carrega. Use o servidor que o provedor indica para programas de e-mail (o nome do próprio provedor), e não `imap.<domínio do cliente>`, e confira a segurança (SSL/TLS na 993, STARTTLS na 143).
5. Abrir a aba e só ler, com um cuidado: **abrir um e-mail o marca como lido (`\Seen`) na caixa real do cliente.** Quem faz o teste abre um e-mail que ele escolheu, não o primeiro da lista. Responder só para um endereço que a equipe controla: a resposta sai de verdade pelo SMTP da conta, e o `\Answered` e a cópia em Enviados ficam na caixa real.

**Notas de suporte:**

- Para tirar a caixa: editar a conta, desmarcar a opção e salvar. O servidor do IMAP é esquecido e a aba some; o envio continua igual.
- Os erros `imap_*` do formulário (`imap_auth_failed`, `imap_tls_failed`, `imap_connection_failed`, `imap_host_not_found`, `imap_host_not_allowed`, `imap_failed`) dizem que o SMTP passou e o IMAP não; nada é salvo. `imap_auth_failed` costuma ser IMAP desativado na caixa do provedor. Para `imap_connection_failed` e `imap_tls_failed`, ver o passo 4.
- **Um login recusado pelo IMAP pausa a conta inteira.** Em qualquer visita à página (o cartão do canal incluído), uma recusa de usuário ou senha marca a conta como "precisa reconectar" (`NEEDS_RECONNECT`) e **pausa também os envios em massa** até alguém salvar o formulário de novo. É de propósito: sem isso cada visita repetiria a senha errada a partir do IP da plataforma, que é o de todos os clientes, e o provedor poderia bloqueá-lo. Vale também para quem só desligou o IMAP na caixa (o SMTP ainda aceitaria). Recusa por indisponibilidade ou por limite de conexões do servidor (`[UNAVAILABLE]`, `[LIMIT]`, `[INUSE]`) não pausa nada. O motivo fica no campo `lastError` da conta, na tabela `email_sender_accounts` (`imap login refused: …`, sem a senha).
- **"Não foi possível abrir a caixa de entrada agora. Tente de novo em instantes."** é o estado temporário (servidor do provedor fora, porta bloqueada, tempo esgotado, conexão que caiu): não mexe na conta e some quando o servidor volta. Nos primeiros dias, procure no log de execução (hPanel) `IMAP inbox connection failed <erro> …` (nem abriu a conexão), `IMAP inbox failed <código>` (falhou no meio do pedido) e `IMAP request cut: …` (o pedido passou de 60 s ou dos bytes permitidos); nenhuma leva a senha. Conta pausada é outra coisa: a tela pede para reconectar.
- Salvar o formulário com a caixa ligada testa o SMTP e depois o IMAP, cada um com seu limite: com uma porta bloqueada pode levar cerca de 65 s (30 s + 30 s + 5 s de logout), com o botão ocupado. É o teto, não trava.
- A caixa é lida ao vivo, uma conexão IMAP por pedido (sem processo de fundo no Passenger), só a `INBOX`, os 50 mais recentes (mais antigos pela busca). Nada é guardado no banco. Abrir um e-mail o marca como lido (`\Seen`) na caixa real.
- A resposta sai pelo SMTP da conta, na mesma conversa (`In-Reply-To`, `References`), e uma cópia é gravada na pasta de Enviados do provedor (pela marcação `\Sent`, ou pelo nome); sem pasta de Enviados, a resposta sai sem cópia. Se a entrega falhar de um jeito que pode ter chegado ao servidor, aparece "Resposta incerta": confira em Enviados antes de tentar de novo.
- Anexos baixam por `/api/email/smtp/attachment`, sempre como download (`application/octet-stream`). E-mails acima de 15 MB mostram só os cabeçalhos e o aviso para abrir no webmail.
- O Google (Gmail) não entra aqui: o escopo de leitura dele é restrito e é assunto à parte.

### E-mail em massa: liberar o domínio de um cliente

Todas as empresas enviam pela conta Resend da plataforma (`RESEND_API_KEY`). Cada empresa só envia de
domínio próprio, liberado assim:

1. Painel do Resend (conta da plataforma) → **Domains → Add Domain** → domínio do cliente. Passe ao
   cliente as linhas de DNS e espere **Verified**.
2. Libere para a empresa (o `slug` aparece na URL/Configurações da empresa):
   `npx tsx --env-file=.env.supabase scripts/email-domain.ts add <dominio> <slug> --yes`
   (`.env.supabase` com `DIRECT_URL` de produção; apague o arquivo depois.)
3. Conferir: `... scripts/email-domain.ts list`. Remover: `... remove <dominio> --yes` (envios em andamento
   desse domínio pausam no próximo lote).
4. Uma vez só (não é por cliente): Resend → Webhooks → Add endpoint `https://metodotia.com/api/email/webhook`,
   com os eventos `email.delivered`, `email.bounced`, `email.complained` e `email.failed`; copie o
   signing secret para `RESEND_WEBHOOK_SECRET` no hPanel. Configure o segredo logo depois de criar o endpoint
   (até lá o Resend recebe 401 e fica repetindo) e reinicie o app no hPanel — as variáveis são lidas na subida.

Um domínio pertence a uma empresa só (seus subdomínios e domínios-pai também ficam na mesma empresa; o comando recusa o contrário), e `metodotia.com` nunca é liberado para cliente. A chave do
`.env` precisa estar como "Sending access" com **All domains** no Resend.

### MCP de leitura: ligar o conector do Claude

O servidor MCP (`/api/mcp`, [guia 05](docs/guia/05-rotas-e-jobs.md)) deixa o Claude consultar, só lendo, os
dados de todas as empresas: 23 ferramentas de busca e resumo por módulo. Para ligar em produção:

1. **Antes do merge**, gere uma chave
   (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), cadastre como `MCP_API_KEY`
   nas variáveis de ambiente do app no hPanel e reinicie o app — as variáveis são lidas na subida. Sem ela,
   ou com menos de 32 caracteres, `/api/mcp` responde 404 a tudo (o resto do site não é afetado). Use uma
   chave diferente da do `.env` local.
2. Depois do deploy, no claude.ai, edite (ou remova e adicione de novo) o conector personalizado
   "METODO AI" com a URL `https://metodotia.com/api/mcp/<chave>`. Teste pedindo "liste as organizações".
3. No Claude Code, o mesmo servidor entra com a chave no header:
   `claude mcp add --transport http metodoai https://metodotia.com/api/mcp --header "Authorization: Bearer <chave>"`.
4. **Trocar a chave** = gerar outra, trocar no hPanel (reiniciando o app) e no conector. Faça isso se ela
   vazar: a chave no caminho fica nos logs de acesso da Hostinger.

Nunca saem mensagens do WhatsApp, corpo de e-mail, salário ou folha por pessoa, dados bancários, credenciais
nem anotações livres — a lista está no spec (`docs/superpowers/specs/2026-10-22-mcp-leitura-design.md`) e em
`FORBIDDEN_KEYS` de `src/lib/mcp/core.ts`, que bloqueia qualquer resposta que traga um desses campos.

### WhatsApp: contatos do CRM num grupo — primeiro uso real

O que o recurso é e onde está o código: §7 ("Contatos do CRM num grupo do WhatsApp"). **Liberar para uma empresa** = pôr o id dela em `WHATSAPP_GROUP_ADD_ORG_IDS` na Hostinger (vazia = ninguém vê; comece só pela empresa MétodoAI). **Antes do merge**, a migration das duas tabelas (parágrafo "Antes do merge da branch `feature/crm-grupo-whatsapp-piloto`", na seção Migrações, mais acima) e o teste real (no fim desta seção). **Recomendado**, o cron `whatsapp-groups`: linha da tabela, `curl` e "Passenger e o processo" na seção Crons, mais abaixo. Há piloto: depois do merge, o botão só aparece para as empresas listadas em `WHATSAPP_GROUP_ADD_ORG_IDS` que têm o CRM e as Conversas (`inbox`); com a variável vazia, para ninguém. No teste real local, ponha nela o id da empresa local e, em `WHATSAPP_DEV_ALLOWED_NUMBERS`, os números do time **e o JID do grupo de teste** (`...@g.us`): fora da lista, a trava de dev segura a adição (que exige o grupo e a pessoa), o convite e até a consulta do número. A ordem é esta: primeiro o teste real, com 2 a 4 contatos do time; só depois dele, o primeiro uso real, com 5 a 10.

**O primeiro uso real, com cuidado (depois do teste real, que vem primeiro):**

- **De 5 a 10 contatos**, nada além. O ritmo é de uma pessoa a cada 30 a 90 s, então 10 pessoas levam de 5 a 15 min, e o objetivo do dia é ver o comportamento, não o volume.
- **Só entre 8h e 20h de São Paulo.** Fora da janela nada sai: a rodada fica em "Aguardando o horário: volta às 8h". Comece de manhã e acompanhe até o fim.
- **Só com números do time.** Nunca clientes e nunca números inventados: um número que parece de teste pode ser de uma pessoa de verdade, e uma adição ou um convite não se desfaz. Num grupo todos veem o telefone de todos.
- **Pelo número de quem está testando**, conectado em Conversas e admin do grupo de teste. Não mergeie na `main` nem reinicie o Passenger com a rodada andando: ela roda dentro do processo do site (`after()`, sem fila), e uma interrupção deixa quem estava na vez como "Não deu agora" (motivo `interrupted`) e **nunca o refaz**. A rodada cortada continua `RUNNING`, como a que espera as 8h, só com "Pausar" e "Cancelar" (o "Retomar" é só da rodada pausada): o resto continua quando alguém abre a tela de acompanhamento ou pelo cron.
- **Acompanhe** em `/app/contacts/grupos/<id>` e deixe a tela aberta até o fim: ela relê a cada 5 s (a cada minuto enquanto a rodada espera a janela, o teto ou a Evolution) e, se a rodada tiver parado (restart, Evolution fora), abri-la é o que a retoma. Se precisar do banco:

  ```sql
  SELECT id, status, "pausedReason", "waitReason", "lastError", "nextAttemptAt", "startedAt"
  FROM whatsapp_group_add_runs ORDER BY "createdAt" DESC LIMIT 5;

  SELECT status, reason, code, count(*)
  FROM whatsapp_group_add_items WHERE "runId" = '<id da rodada>' GROUP BY 1, 2, 3 ORDER BY 1;
  ```

  O item guarda o telefone e a rodada guarda o texto do convite: tire os dois antes de colar um resultado em qualquer lugar.

**Linhas de log para ficar de olho.** `console.error` vai para o log de erro do site (hPanel → Logs de erro, ou `~/domains/<dominio>/logs/`; ver "Logs do app" em Deploy). O executor só escreve quando algo falha, e nunca o telefone nem o texto do convite: uma rodada saudável não deixa nenhuma linha `[group-add]`. O que vier depois do prefixo é o id da rodada (quando há) e o nome e o código do erro, nunca a mensagem dele.

| Linha | O que é | O que fazer |
|---|---|---|
| `[group-add] run failed <rodada> <Erro>` | erro inesperado no executor. A rodada pausa sozinha como "Erro inesperado", e quem estava na vez vira "Não deu agora" (`interrupted`). | Ler o erro, corrigir a causa e "Retomar". |
| `[group-add] could not pause after a failure <rodada> <Erro>` | nem a pausa foi gravada (banco fora?). | A rodada fica `RUNNING` sem executor. Passado o lease de 90 s, abrir a tela de acompanhamento ou o cron a retoma. |
| `[group-add] background run failed <Erro>` | a tarefa em `after()` caiu antes de pegar a rodada. | Abrir a tela de acompanhamento (cutuca) ou esperar o cron. |
| `[group-add] could not start the next run of a number <Erro>` | a rodada seguinte da fila de um número não subiu. | Ela segue `QUEUED`: o cron, ou abrir a tela dela, tenta de novo. |
| `[group-add] could not take a run back <rodada> <Erro>` | não religou uma rodada pausada por número desconectado ou por grupo ilegível. | Tenta de novo no próximo cutucão ou tick do cron; "Retomar" também serve. |
| `[group-add] poke failed <rodada> <Erro>` | o cutucão ao abrir a tela de acompanhamento falhou. | Reabrir a tela; "Retomar" se estiver pausada. |
| `[group-add] cron could not kick a run <rodada> <Erro>` | o cron achou a rodada e não conseguiu dispará-la. | O próximo tick tenta de novo. |
| `[group-add] <ação> failed <Erro>` | uma action da tela falhou: `listing the groups`, `the preview`, `the start`, `the pause`, `the resume` ou `the cancel`. | A tela mostra "Algo deu errado. Tente de novo." |
| `[group-add] the poke failed <Erro>` | a action do cutucão que a tela de acompanhamento faz ao abrir falhou. | A tela não mostra nada: o resultado do cutucão é ignorado. Reabrir a tela; "Retomar" se estiver pausada. |

**O teste real (manual, fora dos agentes, ANTES do merge).** Confirma na Evolution de verdade o que o código só supõe: os códigos que o Baileys devolve à adição (`200` adicionado, `403` a privacidade da pessoa pede o link, `409` já é participante) e o campo `announce` do grupo. Roda antes do merge, no `next dev --webpack` local com o `.env` real (que aponta para a Evolution de verdade): conecte um número do time em Conversas, no app local; use só números do time; rode entre 8h e 20h de São Paulo; e, no fim, desconecte o número de teste em Conversas. São de 2 a 4 contatos, e ele vem antes do primeiro uso real (os 5 a 10 contatos acima). **Se não der para rodar antes do merge:** não há piloto, então depois do merge o botão já aparece para toda empresa com CRM + Conversas, e ninguém avisa os clientes do recurso até o teste passar.

1. Crie um grupo de teste só com o número que vai testar (como admin) e, no máximo, mais um número do time. Quem a rodada vai adicionar fica **fora** do grupo no começo: a pessoa que deve aceitar direto (o `200`), a que tem a privacidade de grupos em "Meus contatos" (o `403`) e a reservada para o `409`. Quem já está no grupo aparece na conferência em "Já estão no grupo" e nunca é tentado, e a rodada não produz o código que o teste veio confirmar. Nunca clientes, nunca números inventados.
2. A pessoa do `403` deve ter a privacidade de grupos em "Meus contatos" (WhatsApp → Configurações → Privacidade → Grupos) e **não** ter salvo o número de quem testa: sem isso o `403` não aparece.
3. Cadastre essas pessoas como contatos de uma pasta do CRM (de 2 a 4 contatos no total), com o telefone de cada uma. A reservada para o `409` vai por último: a rodada vai pelos contatos do mais antigo ao mais novo, e a vez dela tem de vir depois de uma pausa.
4. Comece a rodada pela pasta ("Adicionar a grupo do WhatsApp") e escolha o grupo de teste. Na conferência, o aviso "Neste grupo todos podem mandar mensagens" aparece quando o `announce` vem `false`: mude a configuração do grupo (só admins enviam, todos enviam) e abra a janela de novo para ver os dois casos.
5. Na primeira pausa de 30 a 90 s, adicione à mão, pelo WhatsApp, a pessoa reservada para o `409`: quando chegar a vez dela, a adição responde que ela já é participante.
6. No fim, confira cada item na tela e em `whatsapp_group_add_items.code`. Quem aceitou direto fica "Adicionado", com `code = '200'`. Quem tem a privacidade em "Meus contatos" recebe o convite por mensagem, com o link do grupo sozinho na última linha, fica "Convite enviado" e tem `code = '403'`. Quem já estava fica "Já estava no grupo", com `code = '409'`.
7. **Se um código vier diferente**, ou um item ficar "Não deu agora" sem motivo claro, não adivinhe: o item guarda o código visto. A correção é em `outcomeFromCode` (`src/lib/whatsapp/group-add/core.ts`), com um caso novo no `check:group-add`.
8. Depois, apague o grupo de teste e os contatos de teste, e desconecte o número de teste em Conversas (no app local).

### Limites de tentativas: ligar o Redis (Upstash)

Os limites de tentativas (login, reset de senha, confirmação de e-mail, cadastro, convite, troca de e-mail, IA
por minuto, MCP e o teto por empresa do disparo de campanhas) vivem em `src/lib/ratelimit.ts` e só funcionam com o
Redis da Upstash: sem as duas variáveis, nenhum limite vale. A cota diária da IA não depende dele, porque vem do banco.

Os que impedem o nosso domínio de virar remetente de e-mail em massa (desde 30/11/2026):
- **cadastro:** 10 tentativas por hora por IP do visitante (`signup-ip`; qualquer tentativa conta) e 30 contas
  criadas por hora no site inteiro (`signup-all`, contado só quando a conta seria criada). O IP é o que a CDN da
  Hostinger repassa: `X-Real-IP` ou a **última** entrada do `X-Forwarded-For` (`src/lib/client-ip.ts`); o IPv6
  conta pela rede /64. Quem chama o servidor direto, sem passar pela CDN, consegue inventar esse IP; por isso existe
  o teto geral, que não depende dele. Se o log mostrar `[client-ip] signup: no visitor IP…` (no máximo uma vez por
  minuto), a CDN deixou de mandar os dois cabeçalhos e o limite por IP está desligado: só o teto geral vale;
- **convite:** 20 e-mails de convite por hora por empresa, novos e reenvios juntos (`invite`);
- **troca de e-mail:** 5 tentativas por usuário a cada 10 minutos, contadas antes de conferir a senha
  (`email-change`), porque cada tentativa testa uma senha e manda um link para um endereço qualquer.

O limitador **deixa passar quando o Redis falha** (token errado, erro, mais de 2 s sem resposta ou
fora do ar) e registra `[ratelimit] <prefixo>: Redis unavailable, letting the request through (…)` no log, no
máximo uma vez por minuto por prefixo e sem o e-mail. Então ligar o Redis nunca derruba o login: no pior caso,
volta a ser como sem ele. **Ver essa linha no log quer dizer que os limites estão desligados** naquele momento.
O Redis só recebe um HMAC de cada e-mail ou id, com chave derivada do `SESSION_SECRET` (`rateLimitKey`), nunca o dado em si. Coberto pelo
`npm run check:ratelimit` ([guia 06](docs/guia/06-antes-de-commitar.md)).

1. Crie um banco **Redis** no console da Upstash (plano gratuito; região mais perto do Brasil, `sa-east-1`) e
   copie, da aba **REST API**, a `UPSTASH_REDIS_REST_URL` e o `UPSTASH_REDIS_REST_TOKEN`. Ligue também o
   **alerta de uso** do banco no console: cada tentativa conta como comando, e quem esgota a cota do plano
   desliga os limites em silêncio (sobra só a linha `[ratelimit]` no log).
2. Cadastre as duas nas variáveis de ambiente do app no hPanel e **reinicie o app** (as variáveis só são lidas
   na subida). O token é segredo: não cole em chat nem em PR.
3. Confira: 6 tentativas de login seguidas, dentro de um minuto, com um e-mail que não existe. As 5 primeiras
   respondem "Dados inválidos. Verifique e tente novamente." e a 6ª, "Muitas tentativas. Aguarde um minuto e
   tente de novo." Se a 6ª também disser "Dados inválidos", procure a linha `[ratelimit]` no log de erros do
   hPanel, que diz o motivo.
4. O que muda além do login: o disparo de campanhas passa a respeitar o teto por empresa e canal (20/min no
   WhatsApp comum, 60/min no oficial e 100/min no e-mail, em `RATE` de `src/lib/dispatch.ts`). O ritmo normal
   de uma campanha de WhatsApp (1 mensagem a cada 30 a 60 s) já fica abaixo disso; quando o teto age, o lote
   espera a janela e continua, tanto na fila quanto no disparo direto.

### Server actions: a chave fixa (aba aberta depois do deploy)

**O problema.** Cada server action tem um id, e a página que está aberta no navegador chama a action por ele. Quando
um deploy muda o id, a aba aberta falha na primeira ação e mostra a tela "o sistema foi atualizado, recarregue" (o #349,
`src/lib/stale-deploy.ts`). Em 09/12/2026, entre os builds do #351 e do #352, a action `login` da página `/login`
passou de `60af3d27…` a `60af0d78…` sem o arquivo dela mudar.

**O que entra no id** (provado em 09/12/2026, com builds locais do `next build --webpack`):
- a **chave de criptografia das actions**. Sem a variável `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, o Next sorteia uma, guarda
  em `.next/cache/.rscinfo` e a troca a cada 14 dias. Com a mesma chave, dois builds na mesma pasta deram os mesmos ids,
  mesmo com o `.rscinfo` apagado; sem a chave, deram outros;
- o **caminho absoluto da pasta** do build: o mesmo código e a mesma chave, montados em duas pastas, deram ids
  diferentes.

**O que acontece na Hostinger.** Antes da chave, cada deploy saiu com um id diferente. Com a chave no hPanel (desde
09/12/2026), os ids se revezaram entre dois valores a cada deploy (X, Y, X, Y no mesmo dia), o que indica duas pastas de
build que se alternam. Por isso a chave **não** evita o erro da aba aberta durante o deploy: a rede continua sendo a tela
de "Recarregar" (#349). A chave fica no hPanel: não faz mal, deixa cada pasta determinística e passa a valer sozinha se o
caminho um dia ficar fixo (a pergunta ao suporte da Hostinger está pendente, 09/12/2026). Pelo código não há saída: o Next
16.4.6 não tem opção para tirar o caminho do id, e remendar o `node_modules` dentro do build da Hostinger seria frágil.

**A variável** (configurada em 09/12/2026), por quem tem acesso ao hPanel:
1. Gere a chave na sua máquina, no Git Bash: `openssl rand -base64 32`. Ela vai **só** para o hPanel: nunca para o chat,
   o repositório, o `.env` local ou um print. Vazou, gere outra (abaixo).
2. hPanel → o site → variáveis de ambiente do app Node.js → `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` = a chave.
3. Ela vale a partir do **próximo build**, porque o Next a embute no build. Salvar uma variável no hPanel dispara um
   rebuild sem merge (visto em 09/12/2026).
4. Para ver os ids da página de login. Com a chave, o id do `login` só pode ter **dois** valores entre deploys, um por
   pasta de build. Um terceiro valor, sem mudança no login, indica que a chave mudou ou não chegou ao build:
   ```bash
   html=$(curl -s https://metodotia.com/login)
   for c in $(echo "$html" | grep -o -E '/_next/static/chunks/[^"]+\.js' | sort -u); do
     curl -s "https://metodotia.com$c" | grep -o -E 'createServerReference\)\("[0-9a-f]{40,42}"[^)]{0,80}"[A-Za-z_$]+"\)'
   done | sort -u
   ```

**O que sempre quebra a aba antiga** (e cai na tela de "Recarregar"), mesmo com o caminho fixo:
- a action nova, renomeada, mudada de arquivo ou com argumentos diferentes (o primeiro byte do id registra os
  argumentos, então mudar a assinatura também muda o id);
- os arquivos de JavaScript que o deploy apagou (`ChunkLoadError`).

**Quando o id se repete.** Se dois deploys seguidos caírem na mesma pasta (ou se o caminho um dia ficar fixo), a aba
antiga chama a versão **nova** de uma action que manteve nome e argumentos. Se o formato do que ela devolve mudou, a tela
antiga pode se confundir em silêncio, em vez de pedir para recarregar. A regra é: **mudou o formato do retorno de uma
action, mude também o nome ou os argumentos** (guia 07).

**Trocar a chave** (se vazar): gere outra e salve no lugar. No deploy seguinte, todos os ids mudam uma vez. A chave
também cifra os valores que uma action leva embutidos da página, então as páginas abertas antes da troca caem na tela de
"Recarregar". Ninguém é deslogado: a sessão usa o `SESSION_SECRET`.

**O `deploymentId` do Next foi estudado e descartado (09/12/2026).** Sem ele, o Next já recarrega a página inteira
quando uma navegação de aba antiga encontra outro build (pelo id do build na resposta). Ele não resolve as duas falhas
acima, porque o `?dpl=` dos arquivos não é usado para achar arquivo antigo e o servidor não confere o id na action. E
exigiria um valor que fosse o mesmo no build e no `next start` e mudasse a cada deploy, que a Hostinger não oferece.

### Deploy — automático a cada push na `main`

A Hostinger observa a `main` e implanta sozinha. Confirmado pelo log de deploy de 25/09/2026, o
pipeline dela é:

```
npm install          # instala dependências novas — 669 pacotes no deploy de 25/09
  └─ postinstall     # prisma generate (client v6.19.3)
npm run build        # next build --webpack, com TypeScript incluso — 145 páginas (gotcha 4)
```

**O merge derruba o site por ~30 a 60 segundos.** Medido em 25/09/2026: logo após um merge o
domínio devolveu timeout, e voltou a responder 200 cerca de 30s depois — é a janela do `npm
install` + `next build` + reinício do Passenger. Não é erro; é como o deploy automático funciona.
Vale considerar o horário antes de mergear algo no meio do expediente dos clientes.

**Consequência prática:** mergear na `main` **é** publicar. Não existe um passo manual depois; o
portão é o PR com o CI verde, e depois dele não há revisão humana entre o merge e a produção. Por
isso a `main` exige PR e `enforce_admins` está ligado — sem isso, um push direto vai para o ar.

> **O que o deploy automático NÃO faz: `prisma migrate deploy`.** Ele não aparece no pipeline. Se um
> merge trouxer mudança de schema, o **código novo sobe e o banco fica para trás** — e ninguém é
> avisado, porque não há passo manual onde alguém perceberia.
>
> Antes de mergear qualquer coisa que toque `prisma/schema.prisma`, aplique a migration no Supabase
> **primeiro** (veja "Migrações" acima) e só então faça o merge. A ordem importa: schema novo com
> código antigo costuma funcionar; código novo com schema antigo quebra. A migration
> `20261112120000_whatsapp_cloud` (WhatsApp oficial) só cria tabelas, mas **tem de estar aplicada no
> Supabase ANTES do merge** que traz a tela oficial: sem essas tabelas, o detalhe, a edição e a
> exclusão de campanhas, o limite de números de WhatsApp e o disparo das campanhas `WHATSAPP_CLOUD`
> antigas quebram para **todas** as empresas — não só para a do piloto.

**Gotchas que já causaram incidente:**
1. **500 em todo o app após deploy** = o build não pegou o código novo. Com o deploy automático isso
   vira raro, mas confira o log do hPanel antes de investigar outra coisa.
2. **Migração esquecida** = o cenário do aviso acima. É o mais provável hoje, justamente porque o
   resto virou automático e este passo não.
3. **Logs do app:** `console.error` vai pro log de erro do site (hPanel → Logs de erro, ou
   `~/domains/<dominio>/logs/`). Procure prefixos como `[evolution] send`, `[inbox]`, `[downloader]`,
   `[ingest]`. O hPanel mostra a hora de Brasília (conferido em 17/11/2026 pelo id de uma mensagem).
   Envio de arquivo em Conversas: toda recusa deixa `[inbox] send media refused: <motivo>`, e toda
   falha, `[inbox] send media send_failed`, `uncertain` ou `failed …`. `uncertain` e
   `[evolution] sendMedia no response` querem dizer que o arquivo pode ter saído. Antes de 17/11/2026,
   uma recusa ou uma conexão caída não deixava linha nenhuma.
4. **Build falhou e o site continuou no ar** = o hPanel mostra "Falha na construção", mas o domínio
   segue respondendo com o build anterior. O código novo **não** foi publicado, por mais que o merge
   tenha acontecido — e um revert também não desfaz nada, porque é só mais um deploy que falha do
   mesmo jeito (em 01/10 os PRs #209 e #210 entraram na `main` e nunca chegaram ao ar; confira o hash
   do CSS servido para saber qual build está no ar). Desde 30/09/2026, no build da Hostinger, os processos `node` que o Turbopack cria
   para rodar o PostCSS morrem antes de se conectar de volta (por quê, a Hostinger não documenta), e
   todo deploy quebrava em `globals.css` com `node process exited before we could connect to it with
   exit status: 0` (o merge do PR #207, em 01/10, ficou parado nisso). Por isso o script `build` é
   `next build --webpack`: o webpack roda o PostCSS dentro do próprio processo. O `next dev` continua
   no Turbopack. **Não volte o build para o Turbopack** sem antes conferir um deploy.
   A alternativa óbvia, `experimental.turbopackPluginRuntimeStrategy: "workerThreads"`, foi testada e
   descartada: resolve a falha, mas esbarra num bug nativo do Node com worker threads (corrigido só
   no 24.13.1/25.4.0, não no 20) e terminou 2 de 6 builds locais em segfault (`exit 139`) — o que,
   na Hostinger, também marca o deploy como falho.
   **O build com webpack precisa do `outputFileTracingIncludes` do `next.config.ts`.** A Hostinger
   publica só os arquivos listados nos traces (`.next/**/*.nft.json`), e o trace do webpack não
   enxerga o `query_compiler_bg.wasm` que o Prisma (sem engine Rust) lê do disco. Sem a linha, o
   deploy "dá certo", as páginas públicas abrem, mas toda query morre com `ENOENT …
   .prisma/client/query_compiler_bg.wasm`: login dá 500, `/app` e telas logadas mostram "This page
   couldn't load" (foi o que aconteceu em 01/10, entre 10:51 e a correção). O erro real só aparece em
   hPanel → Logs de execução; localmente não reproduz, porque o `node_modules` está inteiro.
   **O build também precisa do `experimental.cpus: 4` do `next.config.ts`.** Sem ele, o Next abre um
   processo por CPU (63 na máquina de build da Hostinger) para "Collecting page data", e em 19/10 o
   deploy do PR #237 morreu ali com `SIGABRT` / `OS can't spawn worker thread: Resource temporarily
   unavailable (os error 11)`: o limite de threads do servidor compartilhado, não o código. A falha
   depende da carga da máquina (builds anteriores passaram com 63), por isso o limite fica fixo.

### Crons — dos de manutenção, só o `extractions` deve rodar

**Nada no repositório agenda esses jobs.** O `vercel.json` que os declarava era resquício de uma fase
Vercel que nunca foi produção, e foi removido. Eles só executam se existir um cron job do hPanel
batendo no endpoint com o header certo — o repositório nunca vai agendá-los, qualquer que seja o
estado deles hoje.

**Nenhum dos quatro de manutenção produz sintoma visível quando não roda**, e é por isso que passaram
meses despercebidos. Falha de manutenção é silenciosa por definição: o mural esconde post vencido por
consulta, leads acumulam invisíveis, e ninguém sente falta de uma notificação que nunca existiu. O quinto,
`whatsapp-groups`, é de outra natureza (ver a última linha da tabela): nada se perde sem ele, a rodada que
parou só espera.

A decisão de 25/09/2026 e o que cada um realmente vale:

| Endpoint | Vale agendar? | Por quê |
|---|---|---|
| `/api/cron/extractions`<br>`*/10 * * * *` | **Sim** | Único ponto que aplica a retenção de 30 dias dos leads do Google Places (ToS + LGPD). Fora dele só existe exclusão individual pelo usuário. |
| `/api/cron/notifications`<br>`0 7 * * *` | Decisão de produto | Cria o digest diário (`DIGEST_KINDS`), que não nasce em nenhum outro lugar. Notificações de atribuição seguem funcionando sem ele. |
| `/api/cron/feed-cleanup`<br>`0 * * * *` | Opcional | Só apaga fisicamente posts já vencidos. O mural já os esconde por `expiresAt`, então sem o cron a diferença é a tabela crescer. |
| `/api/cron/campaigns`<br>`* * * * *` | Raramente | A promoção `SCHEDULED` → `RUNNING` é **código inalcançável**: `createCampaign` sempre grava `DRAFT` e a UI não expõe agendamento. O `startCampaign` já marca RUNNING e enfileira o primeiro disparo sozinho. Só serve para retomar campanha cuja cadeia de disparo morreu no meio. |
| `/api/cron/whatsapp-groups`<br>`*/5 * * * *` | Recomendado | Retoma sozinha a rodada de "Adicionar a grupo do WhatsApp" que parou à espera: da janela das 8h, do teto de 100 por dia, de uma Evolution que não respondeu, de um número que voltou a abrir, ou de um restart do servidor. Não apaga nada. **Sem ele, a rodada continua quando alguém abre a tela de acompanhamento ou clica em "Retomar"** (abrir a tela cutuca a rodada que já pode seguir; "Retomar" é para a pausada): a que espera a janela das 8h ou o teto do dia, ou que parou num restart, não retoma sozinha, porque não existe espera de horas dentro do processo (só as pausas de 30 a 90 s entre as pessoas são dormidas lá). Diferente do `campaigns`, **não** é no-op sem `QSTASH_TOKEN`: na produção, que não tem fila, ele roda a rodada no próprio processo (`after()`). |

O `whatsapp-groups` (outubro/2026) não entra na decisão de 25/09 logo abaixo, que trata dos quatro de
manutenção: ele não apaga nada, e agendá-lo é **recomendado** onde o recurso estiver em uso (o porquê está no
parágrafo a seguir). O que muda sem ele está na linha da tabela.

**Passenger e o processo (`whatsapp-groups`).** A rodada roda dentro do processo do site, e o Passenger
encerra o processo ocioso contando só as requisições que chegam: as chamadas que a própria rodada faz à
Evolution não o mantêm vivo. Só o tráfego dos usuários, ou uma tela de acompanhamento aberta, mantêm, e
ninguém deve contar com uma aba aberta. Com o cron a cada 5 min, o pior caso é uma parada de uns 5 min e
uma pessoa `interrupted` a cada processo encerrado. Sem o cron, uma rodada cortada de madrugada fica
`RUNNING`, sem botão que a retome, até alguém abrir a tela dela. Se o tempo ocioso da Hostinger se mostrar
perto de 5 min, `*/2 * * * *` é o agendamento mais seguro.

Os cinco exigem `Authorization: Bearer $CRON_SECRET` (guard em `src/lib/cron-auth.ts`) e respondem
**401 sem o header** — inclusive quando `CRON_SECRET` não está setado, então defina-o no env de
produção antes de agendar qualquer um. Comandos para o hPanel → Cron Jobs:

> **Decisão de 25/09/2026: agendar apenas o `extractions`.** A prospecção do Google Places está em
> uso real, então há dado de terceiro acumulando enquanto o código declara retenção de 30 dias. Os
> outros três ficam desligados — o mural já esconde post vencido por consulta, o digest é
> funcionalidade que ninguém sentiu falta, e o `campaigns` é no-op sem `QSTASH_TOKEN`. Ligar rotina de
> exclusão automática num sistema sem alerta é adicionar risco sem benefício correspondente.
>
> **Antes da primeira execução, conte o que será apagado.** Apagar um `ExtractionJob` leva os
> `ExtractedLead` junto (`onDelete: Cascade`). Lead já importado é seguro — a importação cria um
> `Company` próprio no CRM. Lead **nunca importado** com mais de 30 dias some para sempre:
>
> ```sql
> SELECT count(DISTINCT j.id)                              AS jobs_a_apagar,
>        count(l.id)                                       AS leads_a_apagar,
>        count(l.id) FILTER (WHERE l."importedAt" IS NULL) AS nunca_importados,
>        min(j."createdAt")::date                          AS mais_antigo
> FROM extraction_jobs j
> LEFT JOIN extracted_leads l ON l."jobId" = j.id
> WHERE j."createdAt" < now() - interval '30 days';
> ```
>
> Se `nunca_importados` for relevante, avise o time antes — a retenção diz que esse dado não deveria
> estar lá, mas alguém pode estar contando com ele. Depois rode o endpoint **uma vez à mão** (comando
> abaixo) para fazer a limpeza acumulada de forma observada, e só então agende.

```bash
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<dominio>/api/cron/extractions     # */10 * * * *
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<dominio>/api/cron/notifications   # 0 7 * * *
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<dominio>/api/cron/feed-cleanup    # 0 * * * *
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<dominio>/api/cron/campaigns       # * * * * *
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<dominio>/api/cron/whatsapp-groups # */5 * * * *
```

### Anexos: mover os antigos para o privado (uma vez, à mão)

`/api/cron/private-attachments` **não é cron**: é uma manutenção de uma vez só, com a mesma proteção
(`CRON_SECRET`), e **nunca deve ser agendada**. Ela leva ao bucket `private` os anexos de oportunidade, proposta e
tarefa e os arquivos de `email-attachments/` enviados antes de os anexos serem privados (em 01/12/2026, a consulta
em produção achou 2 anexos de oportunidade e 5 arquivos de e-mail, 2,4 MB). Rode **depois** que o PR dos anexos
privados estiver no ar:

```bash
# 1. Só conta, não grava nada: confira se os números batem (2 e 5, ou o que a consulta abaixo disser).
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://metodotia.com/api/cron/private-attachments
# 2. Move. Sem ?confirm=1, responde 400 e não faz nada.
curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" "https://metodotia.com/api/cron/private-attachments?confirm=1"
```

A resposta só traz números, por tipo: `pending` (o que havia), `moved` e `failed`. Para cada arquivo, o comando
copia para o privado, troca o endereço na linha só se ele ainda for o antigo e só então apaga o original; no e-mail,
confere a cópia antes de apagar. Rodar de novo é seguro. Se `failed` vier acima de 0, rode de novo; se persistir,
o log do Passenger tem a linha `[private-attachments]` com o id (nunca o nome do arquivo). Para conferir no SQL Editor
(só leitura):

```sql
SELECT
  (SELECT count(*) FROM opportunity_attachments WHERE url NOT LIKE 'private:%') AS oportunidade,
  (SELECT count(*) FROM proposal_attachments WHERE url NOT LIKE 'private:%') AS proposta,
  (SELECT count(*) FROM task_attachments WHERE url NOT LIKE 'private:%') AS tarefa,
  (SELECT count(*) FROM storage.objects WHERE bucket_id = 'media'
     AND (name LIKE 'opportunities/%' OR name LIKE 'proposals/%' OR name LIKE 'tasks/%'
          OR name LIKE 'email-attachments/%')) AS arquivos_no_publico;
```

Tudo 0: o próximo PR tira o endpoint e a leitura do público no despachante do e-mail (§10, item 7).

### Incidentes já resolvidos (histórico útil)
- **Categoria do financeiro fora do isolamento** (22/06 a 03/12/2026): a `FinanceCategory` saiu por engano da lista de
  models que o `tenantDb` filtra. Corrigido, e travado no CI: o `check:isolation` compara o schema com a lista
  (guia 03). Os lançamentos e as folhas em produção foram conferidos: nenhum apontava para categoria de outra empresa.
- **Token do GitHub no histórico público:** um commit expôs um token e um commit posterior removeu o valor do arquivo — mas remover num commit posterior **não tira o segredo do histórico**, e este repositório é público. Uma varredura de 346 commits contra 14 famílias de padrão não encontrou outros vazamentos. Duas lições que valem mais que o episódio: **(1)** quem resolve é a revogação, não a reescrita de histórico — um token revogado fica inofensivo mesmo permanecendo visível num commit antigo; **(2)** um PAT clássico pertence à *conta pessoal* de quem o gerou e empresta as permissões dela, então se essa pessoa deixar a empresa ninguém mais consegue revogá-lo — nesse caso o que neutraliza o alcance é **remover o acesso da pessoa à organização**, que é parte do desligamento de qualquer forma. O push protection do secret scanning foi ligado para bloquear o próximo na origem.
- **QStash `DeduplicationId cannot contain ':'`** (ingest de mídia): o id `media:<id>` tinha `:`. Corrigido + `enqueue` sanitiza qualquer id.
- **Deploy fantasma na Vercel**: o projeto `metodo-ai-new` da Vercel, resquício da fase de escolha de plataforma, seguia git-conectado a este repositório com variáveis de ambiente configuradas e branch de produção apontando para a `dev`. Nunca tinha implantado só porque ninguém empurrava para a `dev` havia meses. Em 24/09/2026 um push acordou o projeto e o app passou a ser servido publicamente em `metodo-ai-new.vercel.app`, sem SSO, ao lado da produção real. Resolvido pausando e, em seguida, apagando o projeto da Vercel. **Lição:** "nunca implantou" não é o mesmo que "não vai implantar" — antes de empurrar para uma branch, verifique o que está *conectado* a ela, não só o que já rodou.
- **`/api/cron/feed-cleanup` apagava posts fixados**: filtrava por `createdAt < now-24h` em vez de `expiresAt`, então teria deletado todo post com mais de 24h — inclusive os permanentes e fixados, que por contrato do modelo nunca expiram. Nunca chegou a rodar em produção (o cron não estava agendado). Corrigido para filtrar por `expiresAt`.
- **WhatsApp recebia mas não enviava** ("Conexão Evolution incompleta"): o envio não resolvia as credenciais pelo env — corrigido usando `resolveEvoCreds` em todos os caminhos.
- **Telefone e CNPJ só batiam quando escritos igual (de 18/06 a 18/11/2026):**
  - **Causa:** o SQL limpava os dígitos com `regexp_replace(x, '\D', '', 'g')` dentro de `prisma.$queryRaw`. O `$queryRaw` recebe o template já interpretado pelo JavaScript, e o `'\D'` chegava ao Postgres como `'D'`, que não limpa nada.
  - **Efeito no WhatsApp:** a mensagem recebida (comum e oficial, `resolveContactId`) não achava o contato do CRM com o telefone formatado e **criava um contato repetido a cada conversa nova**. Os próprios contatos que ela criava ficam formatados, então nem esses eram reencontrados.
  - **Efeito no resto:** a janela "Mesclar duplicados" não juntava esses repetidos, e a importação por planilha deixava passar duplicados.
  - **Correção:** `[^0-9]` nos quatro lugares. O `check:crm-matches` testa contra o Postgres e falha se algum `regexp_replace` voltar a usar `'\D'`. Os contatos repetidos criados até a correção aparecem agora na janela "Mesclar duplicados" de cada empresa.
  - **Lição:** em SQL dentro de template do JavaScript, nada de barra invertida; e uma consulta "sem resultado" também precisa de teste.
- **A janela "Mesclar duplicados" perdia o descadastro e deixava vínculos para trás (até 19/11/2026):** achado ao revisar a mesclagem antes de passar por ela os repetidos do item acima.
  - **Contatos:**
    - o descadastro (LGPD) do contato apagado não passava para o que ficava, e o contato voltava a receber campanhas;
    - a conversa do WhatsApp oficial ficava ligada a um contato apagado;
    - dois repetidos na mesma campanha derrubavam a mesclagem.
  - **Empresas:** o chamado, o equipamento de cliente e o lead importado ficavam apontando para a empresa apagada.
  - **Os dois:** os favoritos também ficavam para trás.
  - **Na janela:** a escolha do registro a manter ficava guardada pela posição do grupo na lista. Depois de uma mesclagem, o grupo de baixo subia e herdava a escolha. Mesclá-lo fundia o grupo inteiro no contato do grupo anterior, de outra pessoa.
  - **Correção:**
    - a mesclagem foi para `src/lib/crm/merge-records.ts`, que leva tudo isso, e o `check:merge:db` testa contra o Postgres;
    - a janela guarda a escolha pelo grupo e só aceita um registro do próprio grupo (`src/lib/crm/duplicates-pick.ts`);
    - a janela passou a sugerir um nome de verdade em vez de um contato salvo só com o número.
  - **Lição:**
    - tabela que guarda `contactId`/`companyId` sem chave estrangeira não impede a exclusão, e quem apaga registro precisa saber de todas;
    - em lista que muda depois de uma ação, estado guardado pela posição troca de dono.

---

## 9. Convenções

> Resumo de tudo numa página (fluxo de branch e PR, migration, commits, combinados do time):
> [docs/guia/07-como-trabalhamos.md](docs/guia/07-como-trabalhamos.md).

- **Branches:** `feature/<nome>` ou `fix/<nome>` a partir da `main`, PR para a `main`. A `dev` não é mais usada.
- **Commits:** `[ÁREA] - Verbo + Tarefa`, com corpo estruturado, terminando com a linha de co-autoria. Ex.: `[CRM] - Adiciona autofill de CEP na empresa`.
- **Validação por entrega:** `typecheck` + `lint` + `build` + `check:isolation` + `check:node` antes de commitar; manter **paridade de chaves** entre `pt.json` e `en.json`.
- **Gating sempre pelas fontes de verdade:** `config/modules.ts` (módulos), `config/screens.ts` (telas), `config/limits.ts` (limites). Não espalhe `if` de módulo/permissão pelo código.
- **Dados sempre pela DAL** (`lib/queries/*`) com `tenantDb`; Prisma cru só em contextos de sistema (webhook/job/cron) com `organizationId` explícito.
- **Sem drawer para criação** no CRM (foi testado e descartado a pedido).

---

## 10. Pendências / próximos passos

### Operacionais — o que está esperando alguém (levantado em 24-25/09/2026)

Diferente da lista de produto abaixo, estes têm próximo passo conhecido e escrito.

1. **`CRON_SECRET` em produção e agendar o `extractions`.** Os cinco `/api/cron/*` respondem 401 sem
   o segredo definido no env. Dos quatro de manutenção, só o `extractions` deve ser agendado — o porquê, a consulta que conta o
   que será apagado, e o cuidado com a primeira execução estão no [§8](#8-runbook-de-produção--leia-antes-de-qualquer-deploy).
   **Conte antes de agendar:** a primeira execução limpa tudo que acumulou desde que a prospecção
   entrou no ar, de uma vez, e leads nunca importados não voltam.

2. ~~**Verificação de assinatura no webhook genérico.**~~ **Resolvido em 27/11/2026:** a rota
   `src/app/api/webhooks/[provider]/route.ts`, que aceitava qualquer POST sem autenticação, foi apagada.
   Nada apontava para ela: Evolution, Meta e Resend têm cada um a sua rota autenticada ([guia 05](docs/guia/05-rotas-e-jobs.md)).

3. **Decidir a versão do Node.** Produção roda **20.x** e o `.nvmrc` acompanha, mas a Hostinger suporta
   22.x. O piso real da árvore hoje é 20.18.1 (`@distube/ytdl-core`) — perto do topo da linha 20. Subir
   para 22 dá folga e continua LTS. `npm run check:node` lê o `.nvmrc`, então a checagem acompanha
   sozinha a decisão.

4. **`package.json#prisma` está depreciado.** O log de deploy avisa que a chave sai no Prisma 7 e pede
   migração para um `prisma.config.ts`. Não urge — mas é quebra garantida num upgrade futuro.

5. **Fase 2 de contato em várias pastas.** A fase 1 (`feature/crm-contato-varias-pastas`, runbook no
   [§8](#8-runbook-de-produção--leia-antes-de-qualquer-deploy)) passou as pastas do contato para
   `contact_folder_links` e deixou a coluna antiga `contacts."folderId"` no banco, sem uso: no schema ela é
   `Contact.legacyFolderId` (`@map("folderId")`), e só o gatilho `contacts_folder_link_sync` (função
   `contact_folder_link_sync`) a usa, para não perder o que o código antigo gravasse até o deploy. Depois de
   alguns dias com a fase 1 estável em produção, num PR separado e **nesta ordem** (invertida de propósito,
   como em `20261013180000_email_signatures_drop_intro_text`; apagar a coluna antes do deploy quebraria o
   código no ar):
   1. Tirar do `schema.prisma` o `legacyFolderId`, a relação `legacyFolder`, o `legacyContacts` de
      `ContactFolder` e o `@@index([organizationId, legacyFolderId])`. No mesmo PR, ajustar
      `scripts/check-contact-folders-db.ts`, que hoje depende da coluna: o `makeContact` grava `"folderId"`
      em todo caso, e em 25 casos (18 fora os `trigger: …`) é o gatilho que põe os contatos na pasta. Reescreva o
      `makeContact` para inserir sem `"folderId"` e, quando receber uma pasta, criar o vínculo com
      `addLink`; apague os casos `trigger: …` e o trecho sobre o gatilho no guia 06. Sem isso o script
      quebra no passo 3, quando a coluna sair.
   2. Mergear e esperar o deploy entrar no ar. O Prisma não lê coluna que o schema não declara, então a
      coluna sobrando é inofensiva.
   3. Só então aplicar no Supabase a migration que apaga, nesta ordem, o gatilho `contacts_folder_link_sync`,
      a função `contact_folder_link_sync`, a FK `contacts_folderId_fkey`, o índice
      `contacts_organizationId_folderId_idx` e a coluna `contacts."folderId"`. Com `npx prisma db execute
      --file … --schema prisma/schema.prisma` e depois `npx prisma migrate resolve --applied <pasta>`.
      **Nunca** `migrate deploy` (nem `migrate dev`) em produção. Depois disso, não volte o código para antes
      da fase 1: ele lê `folderId`, que não existe mais. Corrija para frente.

6. **Abrir o agente de IA da NILLOW quando os testes acabarem.** Desde 29/10/2026, a trava temporária de
   `src/lib/whatsapp-agent/test-lock.ts` faz o agente responder, na conexão da NILLOW, só aos telefones de teste
   (o detalhe está no §7, "Agente de IA do WhatsApp"). Para abrir o agente a todos, apague a entrada da
   conexão, ou o arquivo e a única chamada em `pipeline.ts`. Não leve os números para o `.env`: o ganho é
   pequeno, e um env errado abriria o agente sem ninguém perceber.

7. **Fechar a mudança dos anexos para o privado.**
   - Desde 01/12/2026, os anexos novos de oportunidade, proposta, tarefa e e-mail em massa vão para o bucket
     `private` (§2, "Storage"; spec `docs/superpowers/specs/2026-12-01-anexos-privados-design.md`).
   - Falta rodar, com o ok do Eduardo, o comando único de §8 ("Anexos: mover os antigos para o privado") e conferir
     com a consulta de lá.
   - Com tudo em 0, um PR pequeno tira `/api/cron/private-attachments`, `src/lib/storage/move-to-private.ts`,
     `listMediaFiles`/`mediaUrlFor` em `blob.ts` e o recuo para o bucket público em `readAttachmentBytes`
     (`src/lib/email-broadcast/dispatch.ts`).
   - A checagem de tela nas outras actions do CRM, das Propostas e da Prospecção entrou em 01/12/2026 (guia 04), e a
     dos Contatos e das Empresas, a das Campanhas e Conversas (inclusive o WhatsApp oficial, pela `cloudGuard(tela)`)
     e a do resto (mural, metas, catálogo, Conexões, Evolution, automações e Baixador) logo em seguida. A varredura está completa; o guia 04
     lista as actions que ficam sem tela de propósito.
     Ficou de propósito só com a sessão a lista de tarefas (`createTask`, `updateTask`, `toggleTask`, `deleteTask`),
     que aparece em várias telas; o guia 04 explica.

### Produto


- **Cobrança real:** hoje é simulada (sem gateway). Ligar Stripe/pagamento é dívida em aberto.
- **Baixador:** YouTube via ytdl-core é frágil; considerar `yt-dlp` na VPS. Ideias: TikTok, baixar só áudio (MP3), histórico.
- **Gating cross-módulo server-side:** o gate é na UI; blindar as actions/endpoints (ex.: recusar anexo de módulo não instalado) é um reforço pendente.
- **Google Places (BYO):** as rotas `/app/connections` seguem vivas (fora do menu) só para gerenciar essa chave — mover para Prospecção/Marketing é um follow-up.
- **Realtime:** inbox/feed usam SSE + polling de fallback (sem Pusher/Ably).

---

_Documento de handoff — mantido no repositório. Dúvidas de arquitetura: comece por `src/lib/tenant.ts`, `src/config/modules.ts` e `src/lib/queries/`._
