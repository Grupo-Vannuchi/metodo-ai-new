# Módulos e permissões: o modelo de domínio e o vocabulário

Antes de escrever qualquer `if` que decida "essa empresa pode ver isto" ou "este usuário pode
fazer aquilo" — inclusive se você é uma sessão do Claude sem nenhum contexto anterior deste
repositório — leia isto. Não é sobre *onde* gatear (isso é a Regra 2 do `CLAUDE.md`: sempre pelas
fontes de verdade, nunca um `if` solto). É sobre o vocabulário que torna esse `if` correto: o que
é uma "conta", o que é uma "empresa", o que separa um módulo *comprado* de um módulo *instalado*,
e por que uma tela pode existir no código e ainda assim nunca aparecer no menu de ninguém.

A visão de produto (quais módulos existem, o que cada um faz) está no
[README.md](../../README.md), seções "1. O que é o produto" e "3.2/3.3 Conta & multi-empresa /
Sistema modular & gating" — este guia não repete aquilo. O foco aqui é o mecanismo por trás do
vocabulário: quais tabelas, quais funções, e como elas se compõem.

## Conta × empresa

**Conta é o usuário dono.** `Organization.ownerId` aponta para ele
([prisma/schema.prisma:58](../../prisma/schema.prisma#L58)). "Empresas da conta" são todas as
`Organization` com aquele `ownerId` — o seletor de empresas na sidebar lista exatamente isso, e só
aparece para o dono. Um usuário qualquer pode ter várias `Membership` (uma por empresa em que
participa, seja dona ou convidada); o limite de **quantas empresas uma conta pode ter** é
`LIMITS.companiesPerAccount` em [src/config/limits.ts](../../src/config/limits.ts) — **5** hoje.
Criar empresa também é só do dono: `createCompany`
([src/app/actions/account-companies.ts](../../src/app/actions/account-companies.ts)) responde `forbidden` a quem não
é `isAccountOwner` na empresa da sessão. A sidebar esconder o botão não basta, porque a action pode ser chamada
direto; sem a trava, um membro convidado abria empresas próprias, pulava os limites do cadastro e ficava em dois
times (o aceite de convite recusa quem já está num).

Em código, isso chega pronto em todo request autenticado: `getOrgContext()` /
`requireOrgContext()` ([src/lib/tenant.ts](../../src/lib/tenant.ts)) resolvem `accountOwnerId` e
`isAccountOwner` a partir do cookie de sessão, junto com a organização ativa. Trocar de empresa
não é trocar de conta — é re-selar o mesmo cookie com outro `organizationId`.

## Comprado × instalado

Um módulo tem dois estados independentes, em duas tabelas diferentes:

| Tabela | O que representa | Cobrança | Escopo |
|---|---|---|---|
| `AccountModule (ownerUserId, moduleId)` | **compra** do módulo | uma vez, na conta | vale para todas as empresas do dono |
| `OrganizationModule (organizationId, moduleId, status)` | **instalação** numa empresa | nenhuma (a compra já cobriu) | por empresa, `ACTIVE` \| `DORMANT` |

O comentário em [prisma/schema.prisma:86-89](../../prisma/schema.prisma#L86-L89) resume o porquê
da separação: *"Billed once per module regardless of how many of the account's companies install
it. What a company can actually install (`OrganizationModule`) is constrained to the account's
owned modules."* — instalar numa empresa nova não cobra de novo; só registra o `OrganizationModule`
daquela empresa, porque o direito de uso já existe na conta.

**Desinstalar nunca apaga.** `uninstallModule` em
[src/app/actions/modules.ts:91-94](../../src/app/actions/modules.ts#L91-L94) faz isto:

```ts
await db.organizationModule.updateMany({
  where: { moduleId: mod.id },
  data: { status: "DORMANT", uninstalledAt: new Date() },
});
```

`DORMANT`, não `delete`. Os dados que o módulo criou (lançamentos do Financeiro, funcionários do
RH, o que for) continuam no banco; reinstalar volta a `ACTIVE` e tudo reaparece. `installModule`
([src/app/actions/modules.ts:40-66](../../src/app/actions/modules.ts#L40-L66)) faz o caminho
inverso: primeiro `buyModules` (grava o `AccountModule`, idempotente — reinstalar um módulo já
comprado não cobra de novo), depois ativa o `OrganizationModule` na empresa atual. Cancelar o
módulo **na conta** (`cancelAccountModule`,
[src/app/actions/modules.ts:181-213](../../src/app/actions/modules.ts#L181-L213)) é o único
caminho que de fato apaga algo — o `AccountModule` — e em cascata derruba para `DORMANT` o módulo
em **todas** as empresas da conta que o tinham instalado.

## As três fontes de verdade

Não existe um terceiro lugar gateando alguma coisa. É sempre um destes três arquivos (mais a liberação temporária do WhatsApp oficial, descrita em "Como o gating se compõe"):

- **[src/config/modules.ts](../../src/config/modules.ts)** — o registro dos módulos. Hoje **10**:
  `crm`, `finance`, `hr`, `supplies`, `obras`, `marketing`, `inbox`, `ia`, `tasks`, `downloader`
  (`ModuleId`, linha 25). Cada `ModuleDef` carrega as telas que o módulo libera (`screens`), as
  features que desbloqueia (`unlocks`) e dependências obrigatórias (`dependsOn`). As funções
  exportadas — `hasModule`, `hasFeatureByModules`, `assertFeatureByModules`, `availableScreens`
  — são a única forma correta de perguntar "esta empresa tem X".
  **Módulo em prévia.** `preview: true` tira o módulo do site, das boas-vindas, da Loja e dos pacotes (o
  "Completo" soma só os módulos prontos), e `installModule`/`applyPreset`/`completeOnboarding` recusam instalar,
  exceto nas empresas de `PREVIEW_MODULES_ORG_IDS` (leitor único: [src/lib/modules/preview.ts](../../src/lib/modules/preview.ts);
  a pergunta pura é `isModuleOffered`). Hoje, Obras e Orçamentos. Quando o módulo ficar pronto, tire a flag. Uma empresa que já
  instalou continua usando se sair da lista: a trava é da vitrine e da instalação, não da tela.
- **[src/config/screens.ts](../../src/config/screens.ts)** — as telas *gateáveis por template de
  acesso*: `GATEABLE_SCREENS`, **20** hoje (`feed`, `crm`, `proposals`, `tasks`, `prospecting`,
  `campaigns`, `email`, `emailInbox`, `inbox`, `inboxOficial`, `companies`, `contacts`, `connections`, `finance`,
  `hr`, `supplies`, `obras`, `orcamentos`, `sinapi`, `downloader`). `dashboard` e `settings` não estão nessa lista porque são `ALWAYS_ALLOWED` —
  nenhum template restringe o *acesso à tela*, todo membro autenticado chega lá. Isso não é o
  mesmo que "sem restrição nenhuma": o comentário-fonte em
  [src/config/screens.ts:5-7](../../src/config/screens.ts#L5-L7) registra que `settings` é
  **gateada por papel** (ADMIN+) dentro dela mesma — partes da tela mudam ou somem conforme o
  `role` do membro, só não por template de acesso.
  O módulo `marketing` libera as telas `campaigns`, `email`, `emailInbox` e `prospecting`. A tela `email` (submenu
  E-mail, envio em massa via Resend) precisa ser marcada nos modelos de acesso para que membros a
  vejam; owner e admin veem direto. `emailInbox` ("Caixa de entrada do e-mail") não tem item de menu:
  é a aba "Caixa de entrada" dentro de E-mail › Pela conta Microsoft e de E-mail › Por SMTP (esta só
  quando a conta SMTP está ativa e tem IMAP configurado), e libera ler e responder a caixa conectada
  da empresa nos dois canais. A página resolve o acesso no servidor (`canAccessScreen`) e passa o
  resultado aos componentes. É separada de `email` para que um modelo de acesso possa liberar o
  envio sem liberar a leitura da caixa; quem tem modelo de acesso só vê a aba se o modelo marcar as
  duas telas. `emailInbox` também está em `OPT_IN_SCREENS` (mesmo arquivo): ler a caixa expõe
  redefinição de senha, código de 2FA e e-mail pessoal do dono da caixa, então MEMBER **sem**
  modelo de acesso **não** a recebe — só OWNER/ADMIN e membros cujo modelo marque a tela.
- **[src/config/limits.ts](../../src/config/limits.ts)** — limites globais de uso, os mesmos para
  toda organização: `seatLimit` (25), `whatsappNumbersLimit` (10; as empresas de `WHATSAPP_UNLIMITED_NUMBERS_ORG_IDS`,
  as do Grupo Vannuchi, não têm limite, e por isso ele é lido só por `whatsappNumbersLimitFor`, de
  [src/lib/whatsapp/numbers-limit.ts](../../src/lib/whatsapp/numbers-limit.ts), nas três entradas de número: a conexão
  rápida das Conversas, as Conexões e o número oficial),
  `dispatchQuotaPerMonth` (50.000), `emailBroadcastQuotaPerMonth` (50.000), `prospectingQuotaPerMonth` (10.000),
  `extractionsPerMonth` (500), `assistantDailyLimit` (750), `whatsappAgentDailyLimit` (2.000),
  `companiesPerAccount` (5), `taskBoardColumnsMax` (20), `tenantEmailPerHour` (50) e `tenantEmailPerDay` (300)
  — e-mails que o remetente da própria plataforma manda em nome de uma empresa (ação "Enviar e-mail" das
  automações e o assistente de IA), sempre por `sendTenantEmail` de [src/lib/email/tenant-send.ts](../../src/lib/email/tenant-send.ts);
  acima deles, o teto do remetente somando todas as empresas, `tenantEmailAllPerHour` (200) e
  `tenantEmailAllPerDay` (1.000), porque cada conta nova traz uma empresa nova com a própria franquia —
  e `connectionsLimit` (`null` = sem limite). O comentário no topo do
  arquivo é direto: **não existem mais planos** — o antigo `STANDARD/PLUS/GOLD/ENTERPRISE` virou
  módulo instalado ou não; estes números só existem para conter abuso/custo, iguais para todos.
  `emailBroadcastQuotaPerMonth` (50.000): e-mails aceitos pelo Resend no mês no submenu E-mail. É
  **separada** de `dispatchQuotaPerMonth` (Campanhas), e as duas não se somam.
  As quatro cotas mensais (`dispatchQuotaPerMonth`, `emailBroadcastQuotaPerMonth`, `prospectingQuotaPerMonth` e
  `extractionsPerMonth`) contam o mês de Brasília, como o Painel: viram à meia-noite de lá, pelo `brasiliaMonthStart()` de
  [src/lib/obras/dates.ts](../../src/lib/obras/dates.ts), e não às 21:00 (a meia-noite UTC do servidor). Trava nova de cota
  mensal usa o mesmo ajudante e entra na lista do `check:limits:db` (guia 06). Uma campanha ou um e-mail em massa
  pausado por cota continua pausado até o "Retomar": a virada do mês não o religa.
  `microsoftDailyPersonal` (300) e `microsoftDailyWork` (10.000): estimativa de saídas por 24 h de uma caixa Microsoft conectada (Outlook pessoal e Microsoft 365). A Microsoft não informa o restante; o envio pausa no estimado ou na recusa real.
  `googleDailyPersonal` (500) e `googleDailyWork` (2.000): estimativa de saídas por 24 h de uma conta Google conectada (Gmail pessoal e Google Workspace). O Google não informa o restante; o envio pausa no estimado ou na recusa real.
  `smtpHourlyDefault` (100) e `smtpDailyDefault` (500): os limites por hora e por dia de uma conta SMTP quando a empresa não informa os dela. `smtpHourlyMax` (1.700, o ritmo mínimo de 2,1 s por e-mail) e `smtpDailyMax` (10.000): os tetos que o formulário aceita, com o limite por hora sempre menor ou igual ao do dia. Diferente da Microsoft e do Google, os limites do SMTP são **informados pela empresa** (cada provedor tem os seus): o envio espaça os e-mails para nunca passar do limite por hora e pausa ao chegar no do dia ou na recusa real do provedor.

## Como o gating se compõe

Duas perguntas diferentes, duas fontes diferentes:

1. **"O módulo dono desta tela está instalado?"** → `availableScreens(ctx.modules)`, em
   [src/config/modules.ts:213-217](../../src/config/modules.ts#L213-L217): a união de
   `CORE_SCREENS` (`dashboard`, `settings`, `feed` — ninguém é dono, sempre disponíveis
   *independente de módulo*) com as `screens` de cada módulo instalado.
2. **"O template de acesso deste membro permite esta tela?"** → `ctx.allowedScreens`, resolvido
   por `resolveAllowedScreens` em [src/lib/access.ts](../../src/lib/access.ts): OWNER/ADMIN ganham
   `GATEABLE_SCREENS` inteiro; MEMBER sem template ganha `GATEABLE_SCREENS` **menos**
   `OPT_IN_SCREENS` (hoje só `emailInbox`), que só chega por template; MEMBER com template fica
   restrito ao que o template listar.

O menu real é a interseção das duas, ao vivo em
[src/components/app/app-shell.tsx:37-38](../../src/components/app/app-shell.tsx#L37-L38):

```ts
const available = availableScreens(ctx.modules);
const navScreens = ctx.allowedScreens.filter((s) => available.has(s));
```

Essa interseção explica um caso real e já documentado no
[README, seção 10 (Pendências)](../../README.md): a tela `connections` está em
`GATEABLE_SCREENS` (um template *poderia* concedê-la) mas não pertence a `CORE_SCREENS` nem
aparece em `screens` de nenhum `ModuleDef` — leitura minha a partir do código, não documentada em
lugar nenhum. Resultado: `available.has("connections")` nunca é verdadeiro, então ela nunca entra
em `navScreens`, não importa o template. É por isso que as rotas de `/app/connections` "seguem
vivas fora do menu": nenhuma combinação de módulo/template as coloca na navegação, mas a URL
direta continua existindo. Ela **não** é aberta, porém: o
[layout de `/app/connections`](../../src/app/[locale]/app/connections/layout.tsx) exige as duas
coisas — `requireScreen(ctx, "connections")` **e** `requireModule(ctx, "inbox")`. Ou seja, chega lá
por link direto apenas quem tem a tela liberada no template **e** o módulo Atendimento instalado.
Uma tela sem módulo dono é inalcançável por navegação; não é o mesmo que desprotegida.

**Liberação gradual (WhatsApp oficial).** A tela `inboxOficial` pertence ao módulo `inbox`, mas
durante o piloto só aparece para empresas listadas em `WHATSAPP_CLOUD_ORG_IDS`. O único lugar que
lê essa variável é `isWhatsappCloudEnabled`, em
[src/lib/whatsapp-cloud/rollout.ts](../../src/lib/whatsapp-cloud/rollout.ts): o menu
(`app-shell.tsx`) e a página de modelos de acesso passam a lista de telas por
`filterRolloutScreens`, e a página, as rotas e as actions da tela checam a mesma função, pela `cloudGuard(tela)`
([src/lib/whatsapp-cloud/guard.ts](../../src/lib/whatsapp-cloud/guard.ts)), que desde 01/12/2026 confere também a
tela de quem chama (`inboxOficial` nas conversas e no número, `campaigns` nas campanhas oficiais). É um
filtro temporário por cima da interseção acima, não um quarto eixo de gating — quando a migração
terminar, a variável e o filtro saem.

**Uma rota de API ou um pedaço de tela que entrega dado de outra tela** repete a permissão dessa
tela: o módulo **e** `canAccessScreen(ctx, "<tela>")`, porque a URL da rota não passa pelo
`layout.tsx` que faz o `requireScreen` ([guia 05](05-rotas-e-jobs.md)). Quando a tela oferece uma
lista de opções e uma rota serve cada uma, as duas leem a mesma função de permissão, que mora fora de
`lib/queries/` (que é só a DAL). Real: as pizzas do painel, em
[src/lib/dashboard-access.ts](../../src/lib/dashboard-access.ts) (`availablePieModels`), usadas pelo
painel e por `/api/dashboard/pie`: toda pizza pede o módulo e a tela `crm`; a do Financeiro pede também o
módulo e a tela `finance`, e a de tarefas, o módulo e a tela `tasks`.

**O painel de vendas (`/app`) é dado do CRM.** Os cartões do topo (oportunidades abertas, valor em aberto,
previsão, ganhos do mês), as metas, o funil e os rankings só aparecem com o módulo **e** a tela `crm`
(`canUseScreen(ctx, "crm")` em [src/app/[locale]/app/page.tsx](<../../src/app/[locale]/app/page.tsx>)).
Sem o módulo, ou para um membro cujo template deixa o CRM de fora, o painel é o `ModulesHome`
([src/components/dashboard/modules-home.tsx](../../src/components/dashboard/modules-home.tsx)): só os
módulos instalados que a pessoa pode abrir, cada um apontando para a primeira tela liberada.

**Toda página confere a própria tela, antes de ler dados.** O `layout.tsx` **não** protege a página: o Next
renderiza a página em paralelo com o layout, então os dados que ela lê vão no payload mesmo quando o layout
redireciona, e numa navegação o layout pode nem rodar (o navegador diz que já o tem). Provado em 02/12/2026: um
membro sem a tela do Financeiro recebia os lançamentos de `/app/finance/entries`. Por isso, cada área tem **uma**
guarda em [src/lib/page-guards.ts](../../src/lib/page-guards.ts) (`AREA_GUARDS`: a tela e o módulo), e o layout e
**todas** as páginas da área chamam `await guardArea(ctx, "<área>", locale)` logo depois do `requireOrgContext`.
Antes dela, só `params`, `searchParams`, `requireOrgContext` e `getTranslations`: nenhuma consulta, nem num
`Promise.all`, nem sem `await` (ela correria junto com a guarda). Página nova numa área nova: acrescente a área em
`AREA_GUARDS`. Página fora de área (o mural, as Conversas) confere a tela nela mesma com `requireScreen`. O
`npm run check:page-guards` barra página sem guarda, guarda diferente da do layout e leitura antes da guarda.

**Toda server action repete a permissão da tela dela.** O `layout.tsx` não protege nem a página: a action é
chamada pelo id, sem carregar a página, por qualquer pessoa logada na empresa. Por isso ela abre com

```ts
const ctx = await getOrgContext();
if (!ctx || !canUseScreen(ctx, "hr")) return { ok: false, error: "unauthorized" };
```

`canUseScreen` ([src/lib/access.ts](../../src/lib/access.ts)) junta as duas perguntas da seção anterior:
o módulo dono da tela (`SCREEN_MODULE`) está instalado **e** `canAccessScreen` libera a tela. Desde
27/11/2026 está em todas as actions do RH (`hr.ts`, `time-off.ts`, `payroll.ts`, tela `hr`) e de
Suprimentos (`stock.ts`, `purchases.ts`, `suppliers.ts`, `supply-items.ts`, `registries.ts`,
`assets.ts`, `service-tickets.ts`, `maintenance.ts`, tela `supplies`). O Financeiro faz o mesmo com o
`denyReason` de `actions/finance.ts`. Desde 01/12/2026, também o CRM (`opportunities.ts` e `pipelines.ts`,
tela `crm`), as Propostas (`proposals.ts` e `proposal-templates.ts`, tela `proposals`) e a Prospecção
(`extractions.ts`, tela `prospecting`; o "Enviar ao funil" pede também a tela `crm`, conferida antes de gravar
qualquer coisa, e a página só carrega os funis, que mostram o botão, para quem tem o CRM). O quadro de Tarefas
(`task-board.ts`) já conferia. Os anexos (rotas e exclusões) seguem a mesma tela da página onde aparecem.
Também os Contatos (`contacts.ts`, `contact-folders.ts`, `mergeContacts`, `importContactsCsv`, tela `contacts`),
as Empresas (`companies.ts`, `company-folders.ts`, `mergeCompanies`, `importCompaniesCsv`, tela `companies`) e as
visões salvas do funil (`saved-views.ts`, tela `crm`). As ações em lote dos Contatos (`bulk.ts`) já conferiam.
E as Campanhas (`campaigns.ts`, tela `campaigns`), as Conversas (`inbox.ts`, tela `inbox`; "Adicionar aos contatos"
pede também `contacts`, e o menu só aparece com ela) e o chat da Equipe, que mora dentro das Conversas
(`team-chat.ts` e `team-folders.ts`, tela `inbox`). Por fim, o mural (`feed.ts`, tela `feed`; fixar continua só
para gestores), as metas e o catálogo (`goals.ts` e `product-services.ts`, tela `crm`, porque as duas páginas vivem
no CRM), as Conexões (`connections.ts`, tela `connections`, além do `canManageConnection`) e o WhatsApp pela
Evolution (`evolution.ts`, telas `inbox` ou `connections`, porque se conecta nas duas, além do `ownsConnection`), as
automações (`automations.ts`, tela `crm`, como a página) e o Baixador (`downloader.ts`, tela `downloader`; antes,
só o módulo). Desde a etapa 3 de Obras (PR 5a), a compra passa por aprovação: a regra fica em
[src/lib/supplies/approval.ts](../../src/lib/supplies/approval.ts) (função pura) e a configuração em
`/app/supplies/approvals` (todos com a tela `supplies` veem; só OWNER/ADMIN editam, `forbidden` para os demais).

**Ficam sem tela, de propósito**, as actions do próprio usuário ou públicas: `account`, `address`, `auth`,
`auth-recovery`, `email-change`, `email-unsubscribe`, `unsubscribe`, `profile`, `notifications` e `hub`; o
`assistant`, que confere a tela de cada ferramenta antes de usá-la; e as da configuração, que conferem o papel
(`access.ts`, modelos de acesso, e `organizations.ts`, convites e membros: ADMIN ou OWNER) e ficam em
`/app/settings`, sempre liberada.

**No Copiloto, quem barra é o executor de cada ação.** A rota `/api/assistant/execute` aceita qualquer ação de
escrita, com os argumentos que o navegador mandar (só confere `isWriteTool`). Então a ferramenta é oferecida pela
guarda (`writeToolsFor`), e o executor repete a mesma guarda antes de gravar. Por exemplo, o `create_opportunity`
pede `canUseScreen(ctx, "crm")`, isto é, a tela e o módulo: sem ela, a ferramenta nem aparece, e o
`createOpportunityFromAssistant` ([src/lib/assistant/create-opportunity.ts](../../src/lib/assistant/create-opportunity.ts))
recusa sem criar nada. As ferramentas de leitura (`list_members`, `list_pipeline_stages`) aparecem sempre e
recusam na hora de rodar, como as outras. Prova: caso 10 do `check:assistant-opp:db` (guia 06).

**Ação usada em mais de uma tela aceita qualquer uma delas, e diz por quê ao lado da guarda.** Criar contato
aceita `contacts` ou `crm` (o formulário de nova oportunidade cria o contato ali mesmo); criar empresa,
`companies` ou `crm`; a consulta de CNPJ, `companies`, `crm` ou `supplies` (o cadastro de fornecedor também a
usa). As buscas de duplicado (`checkContactMatches`, `checkCompanyMatches`) só existem no formulário de nova
oportunidade e pedem `crm`.

**Componente que aparece em várias telas e leva a outra se esconde sem a tela de destino.** O botão de iniciar
conversa no WhatsApp (`StartChatButton`) aparece no CRM, nos Contatos e nas Empresas, e abre as Conversas: sem a
tela `inbox`, ele não aparece. Ele lê as telas liberadas de `useCanOpenScreen`
([src/components/app/screen-access.tsx](../../src/components/app/screen-access.tsx)), que o `app-shell.tsx`
preenche com a mesma lista do menu (`navScreens`, resolvida no servidor). O `useCanOpenScreen` serve **só para
mostrar ou esconder**: nenhuma action pode confiar nele, e toda action confere a tela de novo no servidor.

**Exceção de propósito: a lista de tarefas.** `createTask`, `updateTask`, `toggleTask` e `deleteTask`
(`tasks.ts`) conferem só a sessão e a empresa, porque a lista de tarefas (`TasksManager`) aparece dentro da
oportunidade, do contato e do painel inicial, e não só na tela de Tarefas: nenhuma tela sozinha as protege. O que
existe só na página da tarefa (situação, checklist e anexos) confere a tela `tasks`. Antes de prender as quatro
a uma tela, decida em quais telas a lista de tarefas deve aparecer.

**Dentro da tela, os passos que comprometem a empresa pedem papel.** As regras do RH ficam em
[src/lib/hr/permissions.ts](../../src/lib/hr/permissions.ts), lidas pela action (que recusa com
`forbidden`) e pela página (que esconde o botão):

- férias: só OWNER/ADMIN aprovam ou recusam, e nunca o pedido do funcionário ligado ao próprio login
  (`canDecideTimeOff`; o OWNER é a exceção, porque não há ninguém acima dele). Excluir um pedido
  pendente é de quem o registrou ou de OWNER/ADMIN (`canDeleteTimeOff`);
- folha: aprovar, reabrir, pagar (que lança uma despesa por funcionário no Financeiro) e excluir uma
  folha aprovada são só de OWNER/ADMIN (`canApprovePayroll`). Montar e editar o rascunho continua com
  quem tem a tela `hr`;
- vínculo da ficha com um login ("Usuário do sistema"): ligar, desligar ou trocar é só de OWNER/ADMIN,
  e só o OWNER mexe no próprio vínculo (`canChangeEmployeeLogin`). É esse vínculo que diz de quem são
  as férias, então sem a trava um admin desligaria a própria ficha, aprovaria as próprias férias e
  ligaria de novo. Salvar a ficha sem mudar o vínculo vale para todos com a tela; o MEMBER vê o campo
  só para leitura.

**Obras** (tela `obras`, módulo em prévia). O layout de `/app/obras` e **cada página** chamam
`guardArea(ctx, "obras", locale)`: o layout não roda de novo na navegação nem decide se a página renderiza (documentação do Next,
"Layouts and auth checks"). Quem tem a tela vê todas as obras da empresa e envia documentos. Criar e editar obra
(`createObra`, `updateObra` em [src/app/actions/obras.ts](../../src/app/actions/obras.ts)) pede OWNER/ADMIN
(`forbidden`); excluir documento é de quem o enviou ou de OWNER/ADMIN. Obra não se apaga: arquiva
(`status = ARCHIVED`). Todo id novo do formulário é conferido contra a empresa (cliente, contato e oportunidade
pelo `tenantDb`; responsável técnico e encarregado como membros), e um id que a obra já tem passa na edição, para
um responsável que saiu da empresa não travar a obra. O valor do contrato só aparece para OWNER/ADMIN ou para quem
tem a tela `finance`.

**Cronograma** (aba Planejamento da obra; [src/app/actions/obra-activities.ts](../../src/app/actions/obra-activities.ts),
regras puras em [src/lib/obras/schedule.ts](../../src/lib/obras/schedule.ts) e
[src/lib/obras/schedule-import.ts](../../src/lib/obras/schedule-import.ts)). Quem tem a tela `obras` vê. Criar, editar,
mover, reordenar, apagar e importar planilha pedem OWNER/ADMIN (`forbidden`); em obra concluída ou arquivada, toda
mudança responde `closed`. O valor orçado segue a regra do valor do contrato (OWNER/ADMIN ou tela `finance`), e quem
decide é a página: sem a permissão, `listObraSchedule(..., { withBudget: false })` monta a árvore com o valor (os
pesos usam ele) e tira o valor de toda linha, a soma dos grupos inclusive, **antes** de devolver, então nenhum valor
chega ao navegador. Um subitem numa atividade, ou mover para dentro dela, faz a atividade virar grupo e perder datas e
valor (num item sem datas com valor, ele perde o valor, com a mesma confirmação: `clearsAsParent`): só com a bandeira
`convertParent` igual a `true` (`needs_confirm` sem ela, nada muda), e a tela pergunta antes. Item sem datas pode ter
valor orçado (Orçamentos §5.1): soma no grupo e no previsto da aba Custos, e fica fora do %, dos pesos e da curva S. A
"Nova atividade" sem datas nasce como item sem datas e pode ter valor. Na planilha, a folha sem as duas datas vira item
sem datas, com um único aviso `undatedLeaf` para todas (com a contagem); com uma só data, é erro. Compra, lançamento
e RDO continuam só em atividade com datas.
Trocar um cronograma que já existe pela planilha pede `replace` igual a `true` do mesmo jeito. Até 500 itens por obra
(`limit`) e 4 níveis. O % de cada atividade e a situação (Concluída, Atrasada, No prazo) são calculados na leitura,
só de RDO **aprovado** (o de dia mais recente; um enviado mais novo aparece como "aguardando aprovação"), por
[src/lib/obras/progress.ts](../../src/lib/obras/progress.ts): reabrir um RDO tira o % na hora. O % do grupo é a média
ponderada pelo valor quando toda atividade com datas tem valor, senão pela duração (quem não vê R$ fica sem o valor,
mas pode deduzir a proporção do orçamento; decisão do Eduardo de 04/12/2026). Atividade apontada por alguma linha de
RDO, rascunho inclusive, não vira grupo (subitem ou mover para dentro) nem é apagada, e a obra com avanço não importa
planilha: `has_progress`, conferido sob a trava da obra e antes do `needs_confirm`.

**Curva S e números do Geral** (regras puras em [src/lib/obras/scurve.ts](../../src/lib/obras/scurve.ts); consultas
`listObraSchedule` e `obraPlanNumbers` em [src/lib/queries/obra-activities.ts](../../src/lib/queries/obra-activities.ts);
desenho em [src/components/obras/obra-curves.tsx](../../src/components/obras/obra-curves.tsx), SVG próprio com "Ver em
tabela"). A curva física (previsto × realizado, em %) aparece para quem tem a tela `obras`, com os mesmos pesos do %
do grupo e só com RDO **aprovado**. A financeira (planejado × medido, em R$; o medido é o valor de cada atividade vezes
o % aprovado, nunca o peso) segue a regra do valor orçado (OWNER/ADMIN ou tela `finance`) e só aparece quando alguma
atividade tem valor. O valor dos itens sem datas fica fora dela, com o aviso "R$ X em itens sem datas" (`undatedValue`,
zerado pelo `withoutValues`; sem a curva financeira, o aviso vai para a física). A linha do **pago** (despesas
quitadas da obra) pede a tela `finance`, que exige o Financeiro instalado: a página passa `withPaid: canFinance`, e
sem ela as despesas nem são lidas. Sem a permissão do valor,
`withoutValues` tira todo R$ da curva na consulta, antes de devolver. O dia de cada pagamento é o `settledAt` (ou o
vencimento, em dado antigo) por `paymentDay`: meia-noite UTC exata é a data que o formulário gravou; qualquer outro
instante vira o dia de Brasília. O eixo tem um ponto por semana (segunda a domingo, valor do domingo); passando de 104
semanas, um por mês; passando de 240 meses (20 anos), a curva não é desenhada e aparece um aviso. Realizado, medido e
pago param em "hoje": o ponto da semana corrente usa o dia de hoje, e o período que começa depois fica sem eles. Numa
obra concluída ou arquivada, "hoje" é o maior entre o fim da última atividade e o último RDO aprovado, nunca depois de
hoje (senão o eixo cresceria para sempre), e o gráfico mostra "Fim". O último ponto com realizado soma todos os
pagamentos, os posteriores inclusive, para a linha terminar no "Pago" do Geral. O Geral ganha o quadro **Cronograma**
para quem tem a tela `obras`, nunca com R$: previsto hoje × realizado (inteiros, para baixo; o realizado chega a 100 só
com todas as atividades em 100), as atividades atrasadas e a programação da semana (as atividades cuja faixa cruza a
semana de hoje, até 30, e "E mais N").

**RDO** ([src/app/actions/rdo.ts](../../src/app/actions/rdo.ts)). Quem tem a tela `obras` abre o RDO do dia, edita o
rascunho, envia e exclui o que nunca foi enviado (o próprio; OWNER/ADMIN excluem qualquer um). Aprovar, devolver e
reabrir pedem OWNER/ADMIN (`forbidden`); devolver e reabrir pedem motivo. Os movimentos permitidos ficam em
[src/lib/obras/rdo-status.ts](../../src/lib/obras/rdo-status.ts), e toda mudança de status passa por
[src/lib/status/transition.ts](../../src/lib/status/transition.ts): `updateMany` condicional (status de origem e, no
envio, a versão vista), `version + 1` e a linha do `StatusTransition` na mesma transação; na aprovação, o snapshot
do conteúdo. Salvar também exige a versão (`conflict` quando outra pessoa salvou antes). Os avisos não vão para quem
agiu. As opções de fornecedor e de ativo só aparecem para quem tem a tela `supplies`. Quem edita o RDO também informa
o avanço das atividades (até 50 linhas, % acumulado inteiro de 0 a 100, cada atividade uma vez; nunca R$). Uma linha
que não é atividade com datas da obra do RDO (grupo, item sem datas, outra obra, outra empresa, apagada) volta
`progress_invalid` com o número da linha, e nada é gravado. A aprovação guarda no snapshot o código e o nome do dia
de cada linha. O % anterior ao lado de cada linha é o do dia salvo do RDO; trocar a data num rascunho só o atualiza ao
recarregar.

**Fotos do RDO** (`POST /api/obras/[id]/rdo/[rdoId]/photos` e `removeRdoPhoto` em
[src/app/actions/rdo.ts](../../src/app/actions/rdo.ts); regras puras em
[src/lib/obras/photo-rules.ts](../../src/lib/obras/photo-rules.ts)). Quem tem a tela `obras` sobe e remove foto
enquanto o RDO é rascunho, como edita o texto. Até 20 ativas por RDO e `obraPhotosPerMonth` por empresa
([src/config/limits.ts](../../src/config/limits.ts)), que conta **todas** as enviadas no mês de Brasília, inclusive
as removidas. Por isso a foto removida nunca apaga a linha: fica com `deletedAt` (a rota de arquivo responde 404), e o
arquivo só continua no armazenamento quando um snapshot de aprovação lista a foto. Upload, remoção e exclusão do RDO
travam a linha do RDO (`updateMany` que só casa com rascunho) **sem** somar na `version`, senão cada foto derrubaria
o salvamento automático do editor em `conflict`. A aprovação guarda os ids das fotos ativas no snapshot (`photoIds`).
Excluir um RDO nunca enviado deixa as fotos como linhas removidas e soltas (`rdoId` nulo; a chave
`obra_files.rdoId → rdos` é RESTRICT) e apaga os arquivos. O PDF do RDO (`/api/obras/[id]/rdo/[rdoId]/document`)
pede a mesma tela.

**Ocorrências** ([src/app/actions/occurrences.ts](../../src/app/actions/occurrences.ts)). Quem tem a tela `obras`
registra (só em obra aberta: `closed` em concluída ou arquivada), edita, resolve, reabre e mexe nas fotos; resolver e
reabrir são condicionais (repetir dá `conflict`). **Excluir** é do autor ou de OWNER/ADMIN (`forbidden`), sob a trava
da linha da ocorrência: as fotos ficam como linhas removidas e soltas (`occurrenceId` nulo; a chave é RESTRICT) e os
arquivos saem do armazenamento. Até 10 fotos ativas por ocorrência (`OCCURRENCE_PHOTOS_MAX`), contando no
`obraPhotosPerMonth` junto com as do RDO; remover apaga o arquivo na hora (nenhum snapshot aponta para foto de
ocorrência). Sem versão: a última gravação vale.

**Linha do tempo** ([src/lib/queries/obra-timeline.ts](../../src/lib/queries/obra-timeline.ts)). É **derivada**, sem
tabela: criação da obra, RDOs (abertura e cada `StatusTransition`), ocorrências (registro e resolução) e documentos,
do mais novo para o mais velho, 30 por página (o empate na virada entra inteiro). Por ser derivada, reabrir uma
ocorrência tira o "resolveu" dela da linha, e o que é excluído (ocorrência, RDO nunca enviado, documento) some da
linha.

**A obra em tarefas, lançamentos e compras** (`obraId` em `Task`, `FinanceEntry` e `PurchaseOrder`, só o id). Cada
chave é resolvida no servidor e passada por prop:

- o campo "Obra" (tarefa em /app/tasks e no hub, lançamento novo e edição, compra nova e edição) e a obra mostrada na
  lista de tarefas, na página da tarefa e no detalhe da compra pedem a tela `obras` (`canUseScreen`); sem ela, nem o
  id da obra vai para a página (`listTasks` com `withObra`). As três actions repetem a conferência: sem a tela, o
  `obraId` recebido conta como ausente (guia 03);
- na ficha da obra, a aba **Tarefas** pede a tela `tasks`; no Geral, recebido, a receber, pago e a pagar pedem
  `finance`, as compras em aberto ainda fora do Financeiro pedem `supplies` (a compra lançada já está em "a pagar") e
  as tarefas abertas pedem `tasks` (`obraLinkNumbers` em [src/lib/queries/obras.ts](../../src/lib/queries/obras.ts));
- na ficha da obra, a aba **Custos** e o card **Custo** do Geral pedem a tela `finance` (que exige o Financeiro
  instalado), mesmo para OWNER/ADMIN, como o pago da curva S: sem ela, a aba some e a página nem lê as contas
  (`obraCostView` e `obraCostTotal`, em [src/lib/queries/obra-cost.ts](../../src/lib/queries/obra-cost.ts)). Nas
  listas da aba, a compra tem link só com a tela `supplies`;
- na ficha da obra, a aba **Contrato** segue a regra do valor do contrato (OWNER/ADMIN ou a tela `finance`); criar,
  editar, apagar e "Lançar no Financeiro" são de OWNER/ADMIN, com a tela `obras`
  ([src/app/actions/obra-contract.ts](../../src/app/actions/obra-contract.ts)). As contas a receber só nascem com o
  Financeiro ativo (`hasFeatureByModules`) e as propostas aceitas só aparecem com o CRM (`hasModule`), os dois
  resolvidos no servidor. O link de cada parcela para a conta pede a tela `finance`; no Financeiro, a etiqueta
  "Contrato" da conta só vira link para a aba com a tela `obras`;
- **"Criar obra"** aparece na oportunidade ganha para OWNER/ADMIN com a tela `obras`, e vira **"Abrir obra
  <código>"** quando a oportunidade já tem obra. A obra nova lê o `?opp=` só com a tela `crm`.

Herança: a compra lançada no Financeiro leva a obra e a atividade para o lançamento, e a próxima ocorrência de uma
tarefa recorrente copia a obra. O assistente, as automações e o agente de WhatsApp não conhecem obra nem atividade.

**Aprovação de compra** ([src/app/actions/purchases.ts](../../src/app/actions/purchases.ts)). O rascunho é enviado
(`PENDING_MANAGER`) por quem tem a tela `supplies`.

- **Sem configuração**, OWNER e ADMIN aprovam qualquer valor, numa aprovação só.
- **Com configuração**, o gestor aprova até o limite (inclusive). Acima dele, a compra vai para `PENDING_DIRECTOR`,
  e a diretoria (os escolhidos e o dono, sempre) aprova de qualquer um dos dois pendentes.
- **Devolver** (com motivo) volta ao rascunho e é de quem pode aprovar aquele passo.
- **Quem aprova** é decidido por `approvalDecision`, só entre os membros com a tela `supplies`: quem saiu ou perdeu
  a tela é ignorado. A página usa essa função para mostrar o botão, e a action decide de novo.
- **Versão:** toda mudança leva a versão vista e passa pelo `transition()`. Editar, receber e lançar no Financeiro
  também levam a versão, numa transação condicional. Com outra versão, a resposta é `conflict`.
- **Avisos:** enviada → gestores (sem gestor válido, a diretoria); para a diretoria → diretoria; aprovada ou
  devolvida → quem enviou. Nunca para quem agiu.
- **Limite mudado depois do envio:** vale o limite do momento de cada aprovação. Uma compra que já foi para
  `PENDING_DIRECTOR` continua com a diretoria mesmo que o limite suba depois (o gestor não age nesse status).
- **Envio:** só com linhas e total maior que zero (`nothing`).
- **Compras em aberto:** quem conta usa `PURCHASE_OPEN_STATUSES`
  ([src/lib/supplies/purchase-status.ts](../../src/lib/supplies/purchase-status.ts)). Os pendentes entram ali.

**Solicitação de compra** ([src/app/actions/purchase-requests.ts](../../src/app/actions/purchase-requests.ts)). O
pedido de material nasce na ficha da obra (aba Compras, que só aparece com o módulo `supplies`), por quem tem a
tela `obras`, com a obra aberta. Não tem preço.

- **Ligada a uma atividade** com datas, da mesma obra, ou a nenhuma (`activity` no resto).
- **Editar e cancelar** são do autor ou de OWNER/ADMIN, enquanto nada foi comprado. Editar troca as linhas inteiras.
- **Suprimentos** (tela `supplies`) vê a lista em `/app/supplies/requests` (abre em "A comprar"), gera compra das
  linhas livres (DRAFT com preço 0 e o `obraId` da solicitação), recusa (nada comprado) ou encerra (parte
  comprada), os dois com motivo. A subaba aparece só com o módulo `obras`.
- **Situação** é calculada na leitura (`requestSituation`): aberta, em compra, atendida, recusada, encerrada ou
  cancelada. Só as quatro de `PurchaseRequestStatus` são gravadas.
- **O vínculo** da linha pedida com a comprada sobrevive à edição da compra (`carryRequestLinks`, pelo `id` da
  linha) e volta a ficar livre quando a compra é cancelada ou apagada.
- **A obra e a atividade** só aparecem para quem tem a tela `obras`; **o total da compra** na ficha, só para
  `supplies` ou OWNER/ADMIN. A consulta tira o campo antes de devolver.
- **Avisos:** nova → quem tem `supplies`; atendida, recusada ou encerrada → o autor, se ele tem a tela `obras`.
  Nunca para quem agiu.
- **Cronograma:** atividade com solicitação não se apaga, não vira grupo, e a obra com solicitação ligada a
  atividade não importa planilha (`has_requests`).

**Histórico de preços** ([src/lib/queries/purchase-prices.ts](../../src/lib/queries/purchase-prices.ts)). Subaba
Preços de Compras (`/app/supplies/prices`, tela `supplies`): os preços pagos por um item do catálogo, só de compras
`APPROVED`, `ORDERED`, `PARTIAL` ou `RECEIVED` (`PURCHASE_PRICED_STATUSES`). Linha sem item ou com preço zero não
entra.

- **Até 200**, da aprovação mais recente à mais velha. O último, o menor e o maior valem para o período inteiro, e
  um aviso aparece quando há mais de 200.
- **Filtros:** período (o dia de Brasília da aprovação, os dois dias incluídos) e fornecedor.
- **A obra** só para quem também tem a tela `obras`: sem ela, a consulta nem lê a obra.
- **No formulário da compra**, os 3 últimos preços de cada item escolhido, e na edição também os dos itens que já
  vêm nas linhas (action `itemRecentPrices`, tela `supplies`).
- **No Geral da obra**, "Solicitações de compra abertas": gravadas `OPEN` e com linha ainda a comprar (o filtro "A
  comprar"), só com a empresa tendo Suprimentos.

**A atividade na compra e no lançamento** (etapa 4). O campo "Atividade" vem logo depois de "Obra", com a mesma
regra: só com a tela `obras`; sem ela, o campo não aparece e a edição mantém a atividade.

- **A lista** é a das atividades com datas da obra escolhida (action `obraActivityOptions`). Trocar a obra limpa a
  atividade, e o servidor também limpa a atividade antiga quando a obra muda.
- **A compra gerada de uma solicitação** herda a atividade dela e não troca. Lançar no Financeiro copia a obra e a
  atividade. A folha, o assistente e as automações não gravam atividade.
- **Cronograma:** atividade com compra (em qualquer status) ou lançamento não se apaga, não vira grupo, e a obra com
  compra ou lançamento ligado a uma atividade não importa planilha (`has_costs`).

**Encerrar com o recebido** (`closePartialPurchase`, tela `supplies`). Só na compra `PARTIAL`, que não se cancela
mais (`PURCHASE_CANCELABLE_STATUSES` não tem `PARTIAL`). Com confirmação e motivo (3 a 1000), vira `RECEIVED` pelo
que chegou:

- a linha sem recebimento sai da compra, e a linha da solicitação fica livre de novo;
- a recebida em parte fica com a quantidade recebida e o total recalculado; o total da compra é a soma;
- o estoque não muda;
- lançada no Financeiro, a despesa a pagar com o valor lançado é corrigida. Paga ou alterada lá, fica como está, com
  aviso.

Cancelar uma compra lançada avisa que a despesa continua no Financeiro.

**A compra no Financeiro.** Apagar a despesa de uma compra devolve a compra a "não lançada" (o `deleteEntry` limpa o
`financeEntryId` na mesma transação), e ela pode ser lançada de novo. **Todo caminho novo que apagar lançamento tem
de limpar esse vínculo também.** Uma despesa feita à mão para uma compra ainda não lançada conta duas vezes no custo
da obra (a compra e a despesa): a compra se lança pelo botão "Lançar no Financeiro".

**O custo da obra** (etapa 4; aba **Custos**, depois de Planejamento, e o card **Custo** do Geral). As contas são
puras, em centavos ([src/lib/obras/cost.ts](../../src/lib/obras/cost.ts)):

- **previsto:** o valor orçado da atividade; o grupo soma os itens abaixo dele;
- **comprometido:** as compras da obra em `PURCHASE_COMMITTED_STATUSES` (aprovada em diante, recebida inclusive)
  ainda não lançadas no Financeiro, mais as despesas da obra a pagar;
- **gasto:** as despesas da obra pagas;
- **saldo** = previsto − comprometido − gasto; **% usado** = (comprometido + gasto) ÷ previsto, e "—" sem previsto.

Cada real conta uma vez: lançada, a compra sai da conta e vale a despesa. Sem atividade, ou com um id que não é de
item sem filhos do cronograma da obra, o valor vai para "Sem atividade", e o total é a soma de tudo. Receitas ficam
de fora (etapa 5). O card "Compras em aberto" do Geral continua, com a outra pergunta (as abertas ainda não
lançadas, pendentes inclusive). Clicar numa linha da aba abre as despesas (com link para o lançamento) e as compras
não lançadas.

**Orçamentos** (telas `orcamentos` e `sinapi`, módulo em prévia;
[spec](../superpowers/specs/2026-12-08-orcamentos-design.md)). Funciona sozinho, sem CRM e sem Obras. Cada tela é uma
pasta própria em `/app` (`/app/orcamentos` e `/app/sinapi`), e o layout e **cada página** chamam
`guardArea(ctx, "<tela>", locale)`, as duas com o módulo `orcamentos`. "Tabelas SINAPI" lista, para quem tem a tela
`sinapi`, as tabelas prontas da empresa (`ready`), por mês, estado e regime; uma tabela cuja importação não terminou
não aparece. Subir o arquivo, continuar uma importação e apagar tabela são de OWNER/ADMIN: o painel de envio e o botão
de apagar só aparecem para eles, e a rota `POST /api/sinapi/imports` e as actions de
[src/app/actions/sinapi.ts](../../src/app/actions/sinapi.ts) conferem de novo (a tela `sinapi` com o módulo, depois o
papel). Abrir a tela, para qualquer um que a tenha, expira a importação parada há 2 h (sem cron). A tabela usada por
um orçamento não se apaga (`table_in_use`). Quem tem a tela `orcamentos` cria um orçamento e edita o cabeçalho do
rascunho ([src/app/actions/budgets.ts](../../src/app/actions/budgets.ts)); o padrão de BDI e Impostos é OWNER/ADMIN
(`saveBudgetDefaultsAction`). Os seletores de oportunidade, empresa e contato só aparecem com a tela `crm`
(`canUseScreen(ctx, "crm")`, resolvido no server e passado como prop), e a action recusa qualquer elo do CRM sem ela
(`invalid_client`). A montagem (etapas até o nível 4; serviços até o 5: composição, insumo ou item livre) é de quem
tem a tela `orcamentos`, só no rascunho ([src/app/actions/budget-nodes.ts](../../src/app/actions/budget-nodes.ts)):
cada gravação leva o `version` da versão, e quem salvou com o velho recebe `conflict`. A busca do SINAPI lê a tabela e
o mês da versão da empresa, nunca do cliente. A lista "Insumos do orçamento" (a página com `?insumos=1`) é de quem tem
a tela; ajustar o preço de um insumo, ou voltar ao da Caixa, só no rascunho, com o `version` como as outras gravações.
As versões ([src/app/actions/budget-versions.ts](../../src/app/actions/budget-versions.ts)): aprovar o rascunho é de
OWNER/ADMIN (o botão só aparece para eles, e `approveVersionAction` confere de novo e responde `forbidden`), com os
bloqueios da spec (sem custo, não encontrado, item livre a 0, nenhum serviço e etapa vazia) e o `version`; a versão
aprovada não muda mais. A nova versão (a cópia da última, só sem rascunho aberto), apagar o rascunho (só com uma versão
aprovada) e apagar o orçamento que nunca teve versão aprovada são de quem tem a tela `orcamentos`, com confirmação.
`?versao=N` mostra uma versão só para leitura; um número que não é deste orçamento dá 404. "Atualizar para outro mês"
(`changeTableAction`) troca a tabela do rascunho, ou, sem rascunho, cria um a partir da última versão aprovada, que não
muda; é de quem tem a tela `orcamentos`. A linha que não existe na tabela nova fica "não encontrado", fora do total, e
bloqueia a aprovação. Gerar proposta: na versão aprovada, para quem tem as telas `orcamentos` e `proposals` (o CRM
instalado); a página só mostra o botão com as duas, e a action
([src/app/actions/budget-proposal.ts](../../src/app/actions/budget-proposal.ts)) confere as duas de novo. A proposta
gerada pelo orçamento (o `budgetVersionId` da proposta) fica no CRM, com a tela
`proposals`, mas os itens, o desconto e o total são do orçamento: a edição mostra só o aviso, não manda nenhum item ao
cliente, e o `saveProposal` ([src/lib/proposals/save.ts](../../src/lib/proposals/save.ts)) grava só os outros campos,
seja qual for o payload. O detalhe mostra até 200 itens (`PROPOSAL_DETAIL_MAX`, em
[src/lib/queries/proposals.ts](../../src/lib/queries/proposals.ts)) e o link para o documento, que tem todos. O detalhe
tem a seção "Orçamento" (a versão e a situação, para quem tem a proposta); o custo,
o BDI e os impostos, e o link para o orçamento, só para quem tem a tela `orcamentos` (`canUseScreen(ctx,
"orcamentos")`, resolvido no server: sem ela, o dinheiro nem é lido). O "mais orçados" do Painel deixa as propostas
geradas de fora. Virar previsto da obra (7e): para OWNER/ADMIN com as telas `obras` e `orcamentos`; a página só mostra
o painel assim, e a action ([src/app/actions/budget-obra.ts](../../src/app/actions/budget-obra.ts)) confere as duas
telas e o papel de novo. O "Previsto em" na versão aparece para quem tem a tela `obras`; na obra, o rótulo "Previsto
do orçamento X vN", com o link só para quem tem `orcamentos`. Importar a planilha do cronograma solta o elo.

**Gating cross-módulo** (uma tela de um módulo usando algo de outro) segue um padrão fixo: o
**server** resolve `hasModule(...)` e passa o resultado como prop para o client component — nunca
o inverso. Real, em
[src/app/[locale]/app/finance/entries/new/page.tsx:63](<../../src/app/[locale]/app/finance/entries/new/page.tsx#L63>):

```tsx
<EntryForm mode="create" defaults={defaults} options={options} obras={obras} hasCrm={hasModule(ctx.modules, "crm")} />
```

`EntryForm` (client) nunca decide sozinho se o CRM está instalado — ele só recebe `hasCrm` já
resolvido e mostra ou esconde o vínculo com oportunidade/contato conforme essa prop (e o campo "Obra" conforme
`obras`, que a página só passa com `canUseScreen(ctx, "obras")`). O mesmo
padrão se repete para outras combinações de módulo em `tasks`, `feed`, `inbox`, `campaigns` — grep
por `hasModule(ctx.modules,` mostra todos.

**Um caso com três chaves: "Adicionar a grupo do WhatsApp"** (CRM → Contatos). A tela `contacts` e
o módulo `crm` já são exigidos pelo
[layout de `/app/contacts`](<../../src/app/[locale]/app/contacts/layout.tsx>); a terceira chave é o
`inbox`, porque o número que adiciona é o conectado pela própria pessoa em Conversas. Quem resolve
é o **servidor**, nunca o componente:

- a lista de contatos recebe `canAddToGroup = hasModule(ctx.modules, "inbox")` como prop
  ([contacts/page.tsx](<../../src/app/[locale]/app/contacts/page.tsx>)); sem ela, o botão da pasta
  aberta e o da barra de seleção nem existem;
- a página de acompanhamento (`contacts/grupos/[runId]`) responde `notFound()` sem `inbox`, e a seção
  "Grupos do WhatsApp" da página do contato só renderiza com `canInbox`;
- as server actions (`src/app/actions/whatsapp-group-add.ts`) repetem as três checagens no `gate()`,
  porque server action é endpoint público — esconder o botão não protege nada;
- pausar, retomar e cancelar uma rodada valem para quem a começou ou para ADMIN+
  (`run.createdById === ctx.userId || hasRole(ctx.role, "ADMIN")`). A página calcula isso no servidor e
  passa `canSteer` pronto ao componente; a action confere de novo.

Vale notar: nem toda `Feature` do tipo `Feature` (em `modules.ts`) tem um módulo dono hoje.
`webhooks.outbound` e `sso` estão no tipo mas não aparecem em nenhum `unlocks` de `MODULES` —
leitura minha do código, não comentário do arquivo: `FEATURE_MODULE` é construído por
`flatMap(unlocks)`, então essas duas ficam de fora do mapa, e `hasFeatureByModules(installed,
"sso")` devolve `false` para **qualquer** conjunto de módulos instalados. São features declaradas
para o tipo mas sem dono ainda — não gatear nada por elas por engano.

## Paridade de i18n

`src/messages/pt.json` e `src/messages/en.json` têm **3721 chaves-folha cada um** (contagem
própria, recursiva sobre os dois arquivos — batem exatamente). Não existe script no repositório
que verifique a paridade inteira automaticamente: os dois arquivos em `scripts/` que leem
`pt.json`/`en.json` só conferem as chaves de que dependem. O `check-email-broadcast.ts` (`npm run check:email`)
confere que os textos dos motivos de pausa e de falha do E-mail, e os dos erros da caixa de entrada no formulário
da conta SMTP, existem nos dois. O `check-whatsapp-group-add.ts` (`npm run check:group-add`) confere as notas de
motivo da tela de acompanhamento do "Adicionar a grupo do WhatsApp" (`crm.groupAdd.reason`) nos dois, e o texto em
português de algumas delas. Adicionar uma chave de um lado sem
adicionar do outro não quebra `typecheck`, `lint` nem `build` — só aparece como texto faltando (ou a
chave crua) na tela de quem usa o idioma que ficou pra trás.

**Textos jurídicos longos ficam fora dos catálogos**, em `src/messages/legal/<doc>.<locale>.json`
(hoje só `privacy`, servida em `/privacy`). O motivo é peso: o `NextIntlClientProvider` do layout
manda o catálogo inteiro para o navegador em toda página, e a política tem dezenas de KB que só a
página dela usa. Aqui o formato é checado: a página faz `{ pt, en } satisfies Record<Locale,
LegalContent>`, então um idioma fora do formato quebra o `typecheck` (o número de seções e itens
continua sendo disciplina manual). Os dados da empresa (razão social, CNPJ, endereço e o e-mail
de privacidade, `contact.privacyEmail` — que não é o e-mail de contato do rodapé) entram como
`{placeholders}` preenchidos a partir de [src/config/site.ts](../../src/config/site.ts)
— mudou a empresa, muda só lá. Mudou o texto, atualize `UPDATED_AT` na página.

**O [src/app/global-error.tsx](../../src/app/global-error.tsx) tem textos próprios pt/en**, fora dos catálogos,
porque roda fora do `NextIntlClientProvider` (ele substitui o layout raiz quando o próprio layout quebra). Mexeu num
idioma, mexa no outro. As outras telas de erro (`[locale]/error.tsx` e `[locale]/app/error.tsx`) usam o namespace
`errors` dos catálogos.

## Resumo

- **Conta** = usuário dono (`Organization.ownerId`). **Empresa** = uma `Organization` daquela
  conta. Limite de empresas por conta: `LIMITS.companiesPerAccount`.
- **Comprado** (`AccountModule`, conta, cobrado 1×) × **instalado** (`OrganizationModule`,
  empresa, `ACTIVE`/`DORMANT`). Desinstalar é `DORMANT` — nunca `delete`.
- Três fontes de verdade, cada uma com um trabalho: `modules.ts` (o que cada módulo libera),
  `screens.ts` (o que um template pode conceder), `limits.ts` (limites globais, sem planos).
- Nav final = `ctx.allowedScreens ∩ availableScreens(ctx.modules)` — uma tela sem módulo dono não
  aparece nunca, mesmo com template liberando.
- Gating cross-módulo: `hasModule`/`hasFeatureByModules` resolvidos no **server**, passados como
  prop pronta pro client.
- i18n: mesmas chaves nos dois arquivos, sem checagem automatizada — disciplina manual.
- Para o mecanismo de isolamento de dado entre organizações (não é assunto deste guia), veja o
  [guia 03 (multi-tenancy)](03-multi-tenancy.md).
