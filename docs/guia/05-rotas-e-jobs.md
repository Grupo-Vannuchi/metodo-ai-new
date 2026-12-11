# Rotas e jobs: `/api/*` nasce aberta

Toda rota dentro de `src/app/api/` começa exposta à internet, sem nenhuma autenticação, a menos
que o código dela mesma implemente uma — isso não é uma falha de configuração possível, é o
comportamento padrão deste framework neste repositório. Foi exatamente essa lacuna que produziu
as duas vulnerabilidades reais já encontradas aqui: dois dos quatro endpoints de `/api/cron/*`
eram chamáveis por qualquer um, sem credencial nenhuma, porque ninguém tinha escrito a checagem.
Antes de criar ou alterar qualquer arquivo em `src/app/api/` — inclusive se você é uma sessão do
Claude sem nenhum contexto anterior deste repositório — leia isto.

## Por que `/api/*` fica de fora

A única coisa parecida com "middleware" neste projeto é [src/proxy.ts](../../src/proxy.ts). O
próprio arquivo já avisa que autorização não é o trabalho dele:

```ts
/**
 * Next.js 16 renamed the `middleware` convention to `proxy` (Node.js runtime).
 * Here it drives next-intl locale negotiation and prefixing. Tenant/session
 * authorization is enforced server-side in the DAL (`getOrgContext` /
 * `requireOrgContext` in `@/lib/tenant`), not here.
 */
```

E o `matcher` que decide em quais caminhos esse código roda exclui `/api/*` explicitamente:

```ts
export const config = {
  // Run on every path except API routes, Next internals and files with an
  // extension (images, fonts, etc.).
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
```

`(?!api|_next|_vercel|.*\..*)` é uma negative lookahead: casa qualquer caminho que **não**
comece com `api`, `_next`, `_vercel` nem contenha um ponto (arquivo com extensão). Como `api`
está dentro dessa negação, todo caminho `/api/...` falha esse casamento — e no Next.js um
caminho que não casa o `matcher` nunca chega a executar a função de middleware/proxy (isto é
comportamento da plataforma, não deste repositório especificamente). Não é que `proxy.ts` deixa
`/api/*` passar sem checar: ele **nunca roda** para essas rotas, nem para redirecionar idioma.

Consequência direta, sem meio-termo: se você criou uma rota nova e não escreveu autenticação
dentro dela, ela está aberta para a internet. Não existe uma segunda camada que pegue o que
sobrou.

## Os jeitos de autenticar uma rota neste repo

| Quem chama | Mecanismo | Onde vive |
|---|---|---|
| Usuário logado (navegador) | cookie de sessão → `getOrgContext()`, que também confere a versão da sessão (`sv` × `User.sessionVersion`: trocar ou recuperar a senha e "Sair dos outros aparelhos" derrubam as sessões antigas). Rota que só precisa do usuário, sem empresa, usa `getValidSession()` ou `getCurrentUser()`, nunca `getSession()` puro, que só confere a assinatura (ex.: ligar Google/Microsoft em `/api/auth/[provider]/callback`) | [src/lib/tenant.ts](../../src/lib/tenant.ts), [src/lib/session.ts](../../src/lib/session.ts) |
| Visitante entrando com Google/Microsoft (`/api/auth/[provider]/callback`) | `state` e verificador PKCE nos cookies `<provider>_*`; e-mail só confiado se o provedor o verificou. Quando o login **cria** uma conta, passa pelos mesmos limites do cadastro (`signupIpAllowed`/`signupSlotAllowed`), com o IP lido pela rota (`clientIpForLimit`) e passado a `resolveOAuthSession`; entrar numa conta que já existe não conta | [src/lib/oauth/session.ts](../../src/lib/oauth/session.ts), [src/lib/signup-limits.ts](../../src/lib/signup-limits.ts) |
| Cron do hPanel (as cinco rotas de `/api/cron/*`: `campaigns`, `extractions`, `feed-cleanup`, `notifications` e `whatsapp-groups`) | header fixo → `isCronAuthorized(req)` | [src/lib/cron-auth.ts](../../src/lib/cron-auth.ts) |
| Manutenção rodada à mão, uma vez (`/api/cron/private-attachments`, desde 01/12/2026: **manual, uma vez só, nunca agendada, sai no PR seguinte**) | o mesmo `isCronAuthorized(req)`; o `GET` só conta, o `POST` só move com `?confirm=1` (sem ele, 400) | [src/app/api/cron/private-attachments/route.ts](../../src/app/api/cron/private-attachments/route.ts) |
| QStash (fila de jobs) | assinatura HMAC → `verifyQStashSignature(...)` | [src/lib/queue.ts](../../src/lib/queue.ts) |
| Evolution (webhook) | token embutido no caminho | rota de webhook, ver abaixo |
| Meta (webhook do WhatsApp oficial) | assinatura HMAC `X-Hub-Signature-256` → `verifySignature(...)` com `META_APP_SECRET` | [src/lib/whatsapp-cloud/signature.ts](../../src/lib/whatsapp-cloud/signature.ts) |
| Destinatário de e-mail em massa (link) | HMAC do id do destinatário no caminho → `verifyEmailUnsubscribeSig` | [src/lib/email-broadcast/unsubscribe.ts](../../src/lib/email-broadcast/unsubscribe.ts) |
| Resend (webhook do e-mail em massa) | assinatura Svix com o segredo da plataforma (`RESEND_WEBHOOK_SECRET`) → `verifySvixSignature` | [src/app/api/email/webhook/route.ts](../../src/app/api/email/webhook/route.ts) |
| Usuário logado conectando a caixa Microsoft do E-mail | sessão (`getOrgContext()`) + tela `email` + módulo `marketing`; o retorno confere `state`, verificador PKCE e empresa nos cookies `ms_mail_*` (10 min) | [src/app/api/email/microsoft/](../../src/app/api/email/microsoft/) |
| Usuário logado conectando a conta Google do E-mail | sessão (`getOrgContext()`) + tela `email` + módulo `marketing` + empresa no piloto (`googleMailEnabledFor`); o retorno confere `state`, verificador PKCE e empresa nos cookies `gg_mail_*` (10 min) | [src/app/api/email/google/](../../src/app/api/email/google/) |
| Usuário logado baixando anexo da caixa de entrada Microsoft | sessão (`getOrgContext()`) + telas `email` e `emailInbox` + módulo `marketing`; ids conferidos por `isGraphId`, e a mensagem precisa estar na pasta Caixa de Entrada da caixa da própria empresa | [src/app/api/email/microsoft/attachment/route.ts](../../src/app/api/email/microsoft/attachment/route.ts) |
| Usuário logado baixando anexo da caixa de entrada IMAP (conta SMTP) | sessão (`getOrgContext()`) + telas `email` e `emailInbox` + módulo `marketing`; `m` conferido por `parseImapMessageRef` e `a` por `isAttachmentIndex`; a conta é a da empresa da sessão (`tenantDb`), e o arquivo precisa estar na lista do e-mail (a mesma que a tela mostra) na INBOX dessa caixa | [src/app/api/email/smtp/attachment/route.ts](../../src/app/api/email/smtp/attachment/route.ts) |
| Usuário logado na tela Conversas (Oficial) (`/api/inbox-oficial/*`) | `cloudGuard("inboxOficial")`: sessão, empresa na lista do piloto (`isWhatsappCloudEnabled`) e, desde 01/12/2026, a tela `inboxOficial`; a conversa é a do número de quem chama | [src/lib/whatsapp-cloud/guard.ts](../../src/lib/whatsapp-cloud/guard.ts) |
| Claude (servidor MCP de leitura) | chave `MCP_API_KEY` no `Authorization: Bearer` ou como último segmento do caminho (`/api/mcp/<chave>`) → `isMcpAuthorized(req, pathKey)` | [src/lib/mcp/auth.ts](../../src/lib/mcp/auth.ts) |

`/api/email/microsoft/connect` e `/callback` (spec 2026-10-15) só redirecionam. `/api/email/microsoft/attachment` sempre responde como download (`application/octet-stream`, `Content-Disposition: attachment`, `nosniff`): um anexo HTML nunca é aberto na origem do app. O endereço de retorno cadastrado no app do Azure é `${NEXT_PUBLIC_SITE_URL}/api/email/microsoft/callback`, montado por `joinSiteUrl` sem barra dupla. As credenciais vão criptografadas para `email_sender_accounts` e nunca para o navegador ou para o log.

`/api/email/smtp/attachment` (spec 2026-10-23) segue o molde do anexo da Microsoft, com os ids da caixa IMAP:
`m=<uidvalidity>.<uid>` (só dígitos; uma numeração diferente da atual da caixa é "não encontrado") e
`a=<índice do anexo na lista do e-mail>` (`^\d{1,3}$`; fora da lista, inclusive a imagem que o corpo já mostra,
é 404). Respostas: sessão ausente 401, telas ou módulo 403, id mal formado 400, `not_found` 404,
`reconnect`/`no_account` 409, o resto 502. Sempre download (`application/octet-stream`,
`Content-Disposition: attachment`, `nosniff`, `no-store`). Diferente da Microsoft, o e-mail inteiro é baixado
por IMAP (até 15 MB; acima disso nenhum anexo sai) e o arquivo sai da memória, não em fluxo. A senha da
caixa nunca passa por aqui: quem abre a conexão é [src/lib/email-broadcast/imap/inbox.ts](../../src/lib/email-broadcast/imap/inbox.ts).
Um login que o servidor IMAP recusa **pausa a conta** (`NEEDS_RECONNECT`, por `markNeedsReconnect`, com a
`lastError` sem a senha) e responde `reconnect` (409); os pedidos seguintes respondem 409 sem abrir conexão, em
vez de repetir a senha errada a cada tela aberta (um provedor que limita logins falhos poderia fechar a porta para
o endereço da plataforma, para todas as empresas). A conta é a mesma do envio por SMTP: o envio pausa junto até o
formulário ser salvo de novo, e por isso o login que o servidor recusa só por ora (`[UNAVAILABLE]`, `[LIMIT]` ou
`[INUSE]`: provedor com problema ou conexões demais abertas, que o imapflow também chama de "falha de
autenticação") não pausa nada e responde 502. Servidor fora do ar, conexão perdida ou cortada no meio do pedido e toda resposta
que o imapflow engole (ele devolve `false`, `[]` ou `undefined` em vez de erro) são 502 (`temporary`), nunca um
404 nem uma caixa vazia. Cada pedido tem teto de tempo (60 s), de bytes recebidos (15 MB e mais 8) e de linhas
lidas; passou de um deles, a conexão é cortada e a resposta é 502.

`/api/email/google/connect` e `/callback` (spec 2026-10-19) seguem o mesmo molde. O endereço de retorno cadastrado no projeto do Google Cloud é `${NEXT_PUBLIC_SITE_URL}/api/email/google/callback` (também por `joinSiteUrl`), e só o `access_type=offline` com `prompt=consent` faz o Google devolver o refresh token; o `select_account` apenas deixa a pessoa escolher a conta.

`/api/email/unsubscribe/[recipientId]/[sig]` é **pública de propósito** (RFC 8058); a assinatura é a primeira checagem, só aceita POST, e a server action `confirmEmailUnsubscribe` segue o mesmo padrão (server actions também são endpoints públicos).

Não existe um "guard genérico" que sirva pra tudo — "quem pode chamar" muda por rota. O que todos
têm em comum é onde a checagem acontece: **dentro do handler, como uma das primeiras
linhas**, antes de qualquer leitura ou efeito colateral.

O webhook do Resend é configurado uma vez no painel do Resend da plataforma; sem o segredo, a rota
responde 401 a tudo.

### Rota chamada pelo usuário logado

O padrão é chamar `getOrgContext()` e tratar `null` na mão — é o que a maior parte das rotas
"normais" de `src/app/api/` faz. Real,
[src/app/api/crm/export/route.ts:10-11](../../src/app/api/crm/export/route.ts#L10-L11):

```ts
const ctx = await getOrgContext();
if (!ctx) return new Response("Unauthorized", { status: 401 });
```

Repare que é `getOrgContext()`, não `requireOrgContext()`. `requireOrgContext(locale)`
([src/lib/tenant.ts:99-104](../../src/lib/tenant.ts#L99-L104)) existe para **páginas**: sem
sessão, ele redireciona para `/login`. Numa rota de API isso não serve — quem chama é `fetch`,
não um navegador navegando —, então o padrão é `getOrgContext()`, que devolve `null`, e a
própria rota decide a resposta (no exemplo acima, um 401 simples).

Depois da sessão, a rota confere **a mesma permissão da tela de onde o dado vem**: o módulo, pelas
fontes de verdade que as Regras invioláveis do `CLAUDE.md` já apontam (`hasModule`,
`hasFeatureByModules`), e a tela, por `canAccessScreen(ctx, "<tela>")` de
[src/lib/access.ts](../../src/lib/access.ts). Só o módulo não basta: um membro que um modelo de acesso
deixou fora de Contatos ou do Financeiro ainda tem o módulo instalado na empresa, e a URL da rota não passa
pelo `layout.tsx` da tela. Real,
[src/app/api/crm/export/route.ts](../../src/app/api/crm/export/route.ts):

```ts
const entity = url.searchParams.get("entity") === "companies" ? "companies" : "contacts";
if (!hasModule(ctx.modules, "crm") || !canAccessScreen(ctx, entity)) {
  return new Response("Forbidden", { status: 403 });
}
```

Quando a tela oferece uma lista de opções e a rota serve cada uma, as duas leem **a mesma função**, para não
divergirem. O painel e [src/app/api/dashboard/pie/route.ts](../../src/app/api/dashboard/pie/route.ts) usam
`availablePieModels(ctx)` ([src/lib/dashboard-access.ts](../../src/lib/dashboard-access.ts)): toda pizza pede
o módulo e a tela do CRM (`canUseScreen(ctx, "crm")`, como o painel de vendas), e as de tarefas e do
Financeiro pedem também a tela delas. Até 27/11/2026 a rota da pizza olhava só o módulo do Financeiro, e
quem não tinha a tela lia os números dele pelo gráfico; e as pizzas do CRM não pediam a tela `crm`.

A rota e a action de uma mesma tela pedem **a mesma checagem**: quando uma muda, a outra muda junto. O Baixador
é o exemplo. A action `resolveDownload` e a rota [src/app/api/downloader/fetch/route.ts](../../src/app/api/downloader/fetch/route.ts),
que faz o proxy do vídeo, pedem `canUseScreen(ctx, "downloader")` desde 01/12/2026. Antes, as duas olhavam só o
módulo, e um membro fora da tela baixava pela URL da rota.
No mesmo dia, a imagem dos modelos de proposta (`/api/proposals/template-image`, tela `proposals`) e a lista do
mural (`/api/feed`, tela `feed`) passaram a conferir a tela, como as páginas e as actions delas.
Também as 15 rotas de `/api/inbox/*` (conversas, mensagens, mídias, pastas, contador de não lidas e o chat da
Equipe) pedem a tela `inbox`. O conteúdo das conversas já era só do dono do número; faltava a tela. A busca do
seletor de anexos ([src/app/api/team-chat/attach/route.ts](../../src/app/api/team-chat/attach/route.ts)), usada no
chat da Equipe e no mural, pede `inbox` ou `feed` e, para cada tipo, a tela da entidade (tarefa → `tasks`,
oportunidade → `crm`, contato → `contacts`, empresa → `companies`, lead → `prospecting`). As duas páginas oferecem
os tipos pela mesma função, `attachKindsFor` ([src/lib/team-chat/attach-access.ts](../../src/lib/team-chat/attach-access.ts)).
Antes, as páginas olhavam só o módulo, e a rota aceitava qualquer tipo, até para quem não tinha a tela.

Se a rota lê ou grava tabela de negócio, autenticar a sessão é só metade do trabalho — o
isolamento entre organizações é assunto do [guia 03](03-multi-tenancy.md), não deste.

**Rota que entrega um arquivo privado** (hoje, o documento de funcionário,
[src/app/api/hr/documents/[id]/route.ts](../../src/app/api/hr/documents/[id]/route.ts), e, desde 01/12/2026, os
anexos de oportunidade, proposta e tarefa, em `/api/{opportunities,proposals,tasks}/[id]/attachments/[attachmentId]`,
com as telas `crm`, `proposals` e `tasks`; e os documentos da obra e as fotos do RDO, em
`/api/obras/[id]/files/[fileId]`, com a tela `obras`, que também responde 404 ao arquivo com `deletedAt`):
- confira a mesma permissão da tela, e não só o login. Para o RH, isso é `canUseScreen(ctx, "hr")`
  ([src/lib/access.ts](../../src/lib/access.ts): o módulo e a tela, como no `hr/layout.tsx`). As três
  rotas do RH fazem isso: os dois documentos e o holerite
  ([src/app/api/hr/payroll/items/[id]/payslip/route.ts](<../../src/app/api/hr/payroll/items/[id]/payslip/route.ts>)),
  que até 27/11/2026 só conferia o login e mostrava o salário a quem tivesse o id;
- confira a tela **antes** de procurar o registro, para quem não tem a tela não descobrir se o id existe;
- ache o registro pelo `tenantDb`, para um id de outra empresa dar 404;
- responda com `privateFileResponse` ([src/lib/storage/serve.ts](../../src/lib/storage/serve.ts)), que lê com
  `readPrivate` e monta os cabeçalhos de [src/lib/storage/file-headers.ts](../../src/lib/storage/file-headers.ts):
  `inline` só para PDF e imagem, e só quando a rota pede (os anexos pedem; o RH não); o resto como anexo; o tipo
  passa pelo `servedContentType`; sem cache e com `nosniff`. O PDF aberto na aba leva só
  `frame-ancestors 'self'`, porque com `default-src` ou `sandbox` o leitor de PDF de algumas versões do Chrome
  aparece bloqueado; todo o resto vai com `default-src 'none'; sandbox`;
- nunca redirecione para uma URL guardada na linha. O `readPrivate` só aceita referência `private:` e devolve
  `null` para o resto, e a rota responde 404. Até 01/12/2026 a rota do RH redirecionava o documento antigo para
  o bucket público; a consulta em produção não achou nenhum, e o redirecionamento saiu.

A tela aponta para essa rota, nunca para o arquivo, e a consulta da tela não manda a coluna `url` ao navegador.
Arquivo novo que não pode ser aberto só com o link vai para `putPrivate`, não para `putMedia`, que grava no
bucket público. O upload confere a mesma tela que a rota de download (403 `forbidden`), e a exclusão também. O upload da obra
(`POST /api/obras/[id]/files`) confere a tela `obras` antes da linha, acha a obra pelo `tenantDb` (404 para a de outra
empresa) e aceita só PDF, Office, texto e imagem, até 10 MB. A foto do RDO tem rota própria,
`POST /api/obras/[id]/rdo/[rdoId]/photos`: a tela `obras` antes da linha; o RDO pelo `tenantDb` **e da obra da URL**
(404 se não casar); o tipo pelos bytes iniciais (JPEG, PNG ou WebP), que precisa ser igual ao declarado; até 2 MB;
20 ativas por RDO (`count`) e o limite do mês (`quota`). A linha é gravada sob a trava da linha do RDO (um
`updateMany` que só casa com rascunho, dentro da transação), então um envio para aprovação que chega no meio responde
`locked` (409) e o arquivo já guardado é apagado. A foto da ocorrência, em
`POST /api/obras/[id]/occurrences/[occurrenceId]/photos`, segue as mesmas regras (até 10 ativas), com a trava na linha
da ocorrência (uma exclusão no meio responde 404). As duas rotas leem o upload pelo mesmo ajudante,
[src/lib/obras/photo-upload.ts](../../src/lib/obras/photo-upload.ts) (tamanho declarado e real, tipo pelos bytes igual
ao declarado, data do aparelho, chave do arquivo e contagem do mês).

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

**Rota que devolve uma página HTML inteira** (hoje, o documento da proposta, o holerite, o PDF do RDO e o PDF do
período): ela roda na origem do app, com a sessão de quem abre. Antes de tudo, confira a tela de quem abre, como a
página que leva até ela: o documento da proposta tem valores e dados do cliente, e pede
`canUseScreen(ctx, "proposals")` desde 01/12/2026 (antes, só a sessão); o holerite pede a tela `hr`; o RDO
(`/api/obras/[id]/rdo/[rdoId]/document`, [src/lib/obras/rdo-document.ts](../../src/lib/obras/rdo-document.ts)) pede a
tela `obras`, e as fotos dele vêm da rota de arquivo privado da obra (mesma origem, `img-src 'self'`). O PDF do
período (`GET /api/obras/[id]/rdo/document?from=&to=`, mesmo arquivo) pede a tela `obras` antes de qualquer leitura,
recusa com 400 o período inválido (`parseRdoPeriod` de [src/lib/obras/rdo-period.ts](../../src/lib/obras/rdo-period.ts):
dias reais, até 31, o início não depois do fim), busca a obra pelo `tenantDb` (de outra empresa, 404) e traz só os
RDOs enviados e aprovados da obra da URL; os rascunhos só são contados. As fotos só vêm com `fotos=1`, até 4 por RDO,
pela mesma rota de arquivo privado. Depois, três regras:
- responda com `documentHtmlHeaders()` de [src/lib/print-document.ts](../../src/lib/print-document.ts),
  que põe a `Content-Security-Policy` dos documentos: nenhum script além do de impressão, liberado pelo
  hash;
- se a página precisa abrir a impressão sozinha, use o `AUTO_PRINT_SCRIPT` desse arquivo, nunca um
  `<script>` próprio, que a CSP bloquearia;
- texto rico gravado pelo usuário entra só depois de passar por `sanitizeHtml`
  ([src/lib/proposals/sanitize.ts](../../src/lib/proposals/sanitize.ts)), e o resto por escape.

O `npm run check:documents` confere o sanitizador e a CSP.

**Chamada de saída depois da resposta (o mapa da obra).** Criar ou editar uma obra com endereço novo dispara a
geocodificação no `after()` das actions de [src/app/actions/obras.ts](../../src/app/actions/obras.ts): salvar nunca
espera terceiro. [src/lib/obras/geocode.ts](../../src/lib/obras/geocode.ts) busca sempre pelo `safeFetch`, primeiro na
BrasilAPI (só com CEP) e depois no Nominatim, que só roda com o `makeStrictRateLimiter` de
[src/lib/ratelimit.ts](../../src/lib/ratelimit.ts): um pedido por segundo para o app inteiro, e **fecha na falha**
(limitado, Redis fora do ar ou sem Upstash = nenhuma busca), ao contrário do `makeRateLimiter` do login. A coordenada
só é gravada se a obra ainda tiver o mesmo endereço. As páginas do app não têm CSP global; se um dia tiverem, o mapa
da obra precisa de `frame-src https://www.openstreetmap.org`.

### Rota chamada pelo cron

Tem seção própria mais abaixo — foi a origem do incidente real, então merece espaço maior.

### Rota chamada pela fila (QStash)

QStash entrega o job via `POST` em `/api/jobs/<job>` e assina o corpo; a rota verifica essa
assinatura em vez de checar sessão ou secret fixo. Real,
[src/app/api/jobs/\[job\]/route.ts:19-23](../../src/app/api/jobs/[job]/route.ts#L19-L23):

```ts
  const valid = await verifyQStashSignature(
    body,
    req.headers.get("Upstash-Signature"),
  );
  if (!valid) return new Response("Unauthorized", { status: 401 });
```

`verifyQStashSignature` mora em [src/lib/queue.ts](../../src/lib/queue.ts) e devolve `false` sem
`QSTASH_CURRENT_SIGNING_KEY`/`QSTASH_NEXT_SIGNING_KEY` configuradas — sem elas, o endpoint de job
rejeita tudo (falha fechado), não abre.

### Webhook (Evolution)

Entra por `/api/webhooks/evolution/[connectionId]/[token]` — o `connectionId` resolve o tenant,
e o `token` (gerado por conexão, guardado em `meta.webhookToken`) autentica a chamada, porque a
Evolution não assina os webhooks que envia. Real,
[a rota do webhook](../../src/app/api/webhooks/evolution/[connectionId]/[token]/route.ts):

```ts
  const conn = await prisma.integrationConnection.findUnique({
    where: { id: connectionId },
    select: { id: true, organizationId: true, provider: true, meta: true },
  });
  if (!conn || conn.provider !== "EVOLUTION") {
    return new Response("Unknown connection", { status: 404 });
  }
  const expected = (conn.meta as { webhookToken?: string } | null)?.webhookToken;
  // Constant-time, like the cron and MCP guards: the token is the only proof of who calls.
  const given = Buffer.from(token);
  const want = Buffer.from(expected ?? "");
  if (!expected || given.length !== want.length || !timingSafeEqual(given, want)) {
    return new Response("Unauthorized", { status: 401 });
  }
```

A comparação é em tempo constante desde 27/11/2026 (antes era `!==`). Tudo o que a rota grava fica na empresa da
conexão (`conn.organizationId`), inclusive os recibos de entrega das campanhas: `applyCampaignDeliveryUpdates`
([src/lib/integrations/webhooks/apply.ts](../../src/lib/integrations/webhooks/apply.ts)) recebe essa empresa e
filtra por ela, então o webhook de uma conexão não mexe no destinatário de outra empresa, nem sabendo o id da mensagem.

**Não existe webhook genérico.** Até 27/11/2026 havia um `/api/webhooks/[provider]` que aceitava POST de
qualquer um, sem autenticação nenhuma, gravava o evento e aplicava os recibos de entrega nas campanhas. Nada no
código apontava para ele (Evolution, Meta e Resend têm cada um a sua rota autenticada), e ele foi apagado.
Provedor novo ganha rota própria, com o guard dele numa das linhas da tabela acima.

Em desenvolvimento isso exige túnel (ngrok) com `NEXT_PUBLIC_SITE_URL` apontando pra ele —
`localhost` não recebe webhook, porque é a Evolution quem precisa alcançar sua máquina pela
internet, não o contrário.

### Webhook (Meta — WhatsApp oficial)

Entra por `/api/webhooks/whatsapp-cloud` — uma URL só para todos os números, porque a Meta manda o
webhook para o **app**, não por conexão. Os dois métodos são fail-closed:

- `GET` é o aperto de mão da inscrição: devolve o `hub.challenge` só se `hub.verify_token` bater
  com `META_WEBHOOK_VERIFY_TOKEN` (comparação em tempo constante); sem a variável, 403.
- `POST` só é aceito depois de `verifySignature(bytesCrus, X-Hub-Signature-256, META_APP_SECRET)`;
  sem a variável ou com assinatura errada, 401. Como a assinatura é sobre os bytes crus, o corpo
  precisa ser lido antes de saber quem chama; por isso, sem a variável ou sem o cabeçalho no formato
  `sha256=<64 hex>`, a rota responde 401 **sem ler o corpo**, e o corpo é lido com teto de 4 MB
  (`readBodyCapped` de [src/lib/http/body.ts](../../src/lib/http/body.ts); os payloads da Meta vão até
  3 MB), também quando chega sem `Content-Length`: acima disso, 413. A empresa sai de
  `metadata.phone_number_id` → `WhatsappCloudNumber.organizationId`.

Com assinatura válida, cada evento do payload é processado isolado e a rota responde **200** quando
tudo foi gravado, quando o corpo não é JSON e quando o número é desconhecido ou inativo (nada a
fazer). Se algum evento falhou de verdade (ex.: banco fora do ar), loga `[wa-cloud] webhook
processing failed (N event(s))` e responde **500** de propósito: a Meta reenvia por até 7 dias quem
não responde 200, e o reenvio é seguro porque a deduplicação é pelo `wamid`, único por empresa (a
mensagem e o contador da conversa são gravados numa transação só). Em desenvolvimento, `scripts/wa-cloud-webhook.ts` assina e envia payloads falsos para o
app local — não precisa de túnel para testar o recebimento.

### Servidor MCP de leitura (Claude)

`/api/mcp` e `/api/mcp/[key]` (spec 2026-10-22) deixam o Claude consultar, só lendo, os dados de
**todas** as organizações. Quem chama não tem sessão nem organização ativa: a chave `MCP_API_KEY` é
a única barreira, e cada ferramenta recebe o `organizationId` como argumento ([guia 03](03-multi-tenancy.md)).

- **Chave:** no `Authorization: Bearer <chave>` (Claude Code) ou como último segmento do caminho
  (`/api/mcp/<chave>`), porque o conector do claude.ai só aceita uma URL. Comparação em tempo
  constante, como no cron; sem `MCP_API_KEY` no ambiente, ou com menos de 32 caracteres, tudo responde
  404 — e só o MCP: a chave não tem tamanho mínimo no `env.ts`, para uma chave cortada não derrubar o site.
- **404, nunca 401:** o claude.ai trata 401 como "comece o OAuth", e este servidor não tem OAuth.
  Chave errada recebe o mesmo 404 de uma rota que não existe.
- **Só POST:** GET (o fluxo SSE opcional do MCP) e DELETE (fim de sessão) respondem 405. O
  transporte é sem sessão e responde em JSON, porque cada merge na `main` reinicia o Passenger e
  cortaria qualquer conexão longa.
- **Limite:** 120 chamadas por minuto (`makeRateLimiter`, prefixo `mcp:<NODE_ENV>`); sem Redis, libera.
- **A chave no caminho fica nos logs de acesso da Hostinger** (e no terminal do `next dev`). Se
  vazar, gere outra e troque no hPanel e no conector do claude.ai.

Guard e comportamento: [src/lib/mcp/handler.ts](../../src/lib/mcp/handler.ts).

## O guard de cron: por que é compartilhado, e não copiado

As cinco rotas de `/api/cron/*` — `campaigns`, `extractions`, `feed-cleanup`, `notifications`,
`whatsapp-groups` — e a manutenção de uma vez só, `private-attachments`, chamam a mesma função, `isCronAuthorized(req)` de
[src/lib/cron-auth.ts:18-31](../../src/lib/cron-auth.ts#L18-L31), como uma das primeiras linhas
do handler:

```ts
export function isCronAuthorized(req: Request): boolean {
  const secret = env.CRON_SECRET;
  if (!secret) return false;

  const provided = req.headers.get("authorization");
  if (!provided) return false;

  // Constant-time compare so the secret can't be recovered byte by byte.
  // timingSafeEqual throws when the buffers differ in length, so guard on that
  // first — length alone leaks nothing useful about a fixed-length secret.
  const a = Buffer.from(provided);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}
```

Duas propriedades importam mais que a implementação em si:

- **Falha fechado.** Sem `CRON_SECRET` configurado, a função devolve `false` sempre — esquecer a
  variável de ambiente resulta em "todo mundo é rejeitado", nunca em "todo mundo passa".
- **Compara em tempo constante.** `timingSafeEqual` em vez de `===`, para que a diferença de
  tempo entre uma tentativa errada e uma quase certa não vaze o segredo byte a byte.

Isso não é precaução hipotética — é a correção de um incidente real. Antes deste guard único
existir, cada rota de cron tinha sua própria cópia local de uma função `authorized()`, comparando
com `===`. Só duas rotas (`feed-cleanup`, `notifications`) tinham essa cópia. As outras duas
(`campaigns`, `extractions`) não tinham nenhuma — nasceram declarando `export async function
GET()`, **sem o parâmetro `req`**, o que significa que fisicamente não havia como ler o header
`Authorization` ali dentro. Qualquer um na internet podia chamá-las. O comentário que abre
`cron-auth.ts` registra por que o guard virou um arquivo só, em vez de continuar copiado,
[src/lib/cron-auth.ts:8-13](../../src/lib/cron-auth.ts#L8-L13):

> These routes are reachable from the public internet: `src/proxy.ts` excludes `/api/*` from the
> middleware matcher, so nothing protects them but the check each route makes itself. This guard
> lives here rather than being copied per route on purpose — it was copy-pasted before, and two
> of the four routes shipped with no check at all (`campaigns` enqueued dispatch batches for
> every RUNNING campaign to any anonymous caller).

Leitura minha a partir disso, não fato documentado em lugar nenhum: duplicar a checagem quatro
vezes deixava "esquecer" tão fácil quanto "lembrar" — bastava criar uma rota nova sem colar o
trecho certo, e nada avisava que faltava algo. Centralizar não torna o esquecimento impossível,
mas muda o que precisa ser esquecido: agora é preciso esquecer de **chamar uma função existente**,
não de **reescrever uma checagem de segurança do zero**. Isso é mais difícil de passar
despercebido — e importa ainda mais aqui porque este código não tem um revisor humano constante.

**Rota de cron nova tem que:**
1. Declarar o parâmetro da request — `GET(req: Request)` (ou `NextRequest`), nunca `GET()` sem
   nada.
2. Chamar `isCronAuthorized(req)` e devolver `cronUnauthorized()` (os dois exportados de
   `cron-auth.ts`) antes de qualquer outra linha do handler.

## Os crons não rodam sozinhos

Nada neste repositório agenda essas cinco rotas — elas só executam se alguém criar o cron job
correspondente no hPanel, batendo no endpoint com o header certo. Quatro delas não dão sintoma
visível quando não rodam, o que já as deixou passar despercebidas por um bom tempo. A quinta,
`whatsapp-groups`, é de outra natureza: sem ela nada se perde nem se apaga, só que a rodada de
"Adicionar a grupo do WhatsApp" que parou à espera (da janela das 8h, do teto do dia, de uma
Evolution que não respondeu) ou num restart do servidor continua apenas quando alguém abre a tela
de acompanhamento (ou, se estiver pausada, clica em "Retomar"); por isso o README a dá como
**recomendada** onde o recurso estiver em uso (o porquê está em "Passenger e o processo"). Quais valem a
pena agendar, por quê, e o cuidado necessário na primeira execução de cada um está no quadro do
[README, seção 8 (Runbook de produção)](../../README.md) — não repetido aqui para não ter duas
versões da mesma tabela desatualizando em ritmos diferentes. Vá lá antes de agendar qualquer um:
três dos cinco apagam dados, e a primeira execução de um cron de limpeza que nunca rodou apaga
tudo que acumulou desde sempre, de uma vez.

## Filas: sem `QSTASH_TOKEN`, o caminho vira no-op silencioso

Jobs em background passam por QStash, via [src/lib/queue.ts](../../src/lib/queue.ts).
`isQueueConfigured()` é exatamente isto:

```ts
export function isQueueConfigured(): boolean {
  return Boolean(env.QSTASH_TOKEN);
}
```

O detalhe que custa horas de quem não sabe: sem `QSTASH_TOKEN`, o caminho que dependeria da fila
**não lança erro** — o chamador checa `isQueueConfigured()` antes e simplesmente pula aquele
trecho, como se tivesse dado tudo certo. Real,
[src/app/api/cron/campaigns/route.ts:15-17](../../src/app/api/cron/campaigns/route.ts#L15-L17):

```ts
  if (!isQueueConfigured()) {
    return Response.json({ ok: true, processed: 0 });
  }
```

`{ ok: true, processed: 0 }` — sucesso, zero processado, nenhum aviso no log. Quem está testando
um fluxo que depende de fila (disparo de campanha, prospecção, mídia do inbox) sem
`QSTASH_TOKEN` no `.env` local não vê erro: vê o fluxo "funcionar" sem fazer nada. Se algo que
deveria ser assíncrono parece não estar acontecendo, confira o `.env` antes de suspeitar do
código. (`enqueue()` chamado direto, sem passar por `isQueueConfigured()` antes, lança erro
explícito — o silêncio é escolha de quem chama, não um defeito de `enqueue`.)

A exceção é [src/app/api/cron/whatsapp-groups/route.ts](../../src/app/api/cron/whatsapp-groups/route.ts):
ele **não** sai cedo sem `QSTASH_TOKEN`, e não deve ganhar esse `if` por analogia com o `campaigns`. A
produção não tem fila, então esse cron chama `kickGroupAddRun`, que usa a fila quando ela existe (job
`whatsapp-group-add` em `JOB_HANDLERS`, entregue em `/api/jobs/whatsapp-group-add`) e cai para o `after()`
do próprio processo quando não existe. Copiar o `return` do `campaigns` o desligaria justo onde ele é usado.
O cron também não inicia um segundo executor: uma rodada cujo executor ainda segura a trava
(`lastDispatchAt` de até 90 s atrás) não entra na lista que ele chama.

`verifyQStashSignature` — usado nas rotas de job, não nas de cron — é o mecanismo irmão, mas com
o efeito oposto: sem as chaves de assinatura configuradas, ele devolve `false` e a rota rejeita a
chamada. Mesma biblioteca, dois comportamentos diferentes na ausência de configuração: uma fila
que não lança erro (silenciosa) e uma verificação de assinatura que fecha o acesso (fail-closed).
Vale saber qual das duas você está lendo antes de confiar num "funcionou".

## Checklist para rota nova

Antes de considerar uma rota em `src/app/api/` pronta:

- **A tabela acima não é exaustiva.** Ela documenta os padrões conhecidos, não todo
  `src/app/api/` — existe pelo menos uma rota real neste repositório que não se encaixa em
  nenhuma das linhas. Uma rota já existir no repositório não é prova de que o padrão dela
  está certo: confira o guard de verdade (leia o handler), não copie um arquivo vizinho por
  analogia.
- **Quem pode chamar isto?** Usuário logado, cron, fila, webhook de um provedor, ou é
  intencionalmente pública?
- **Se é pública, por quê?** Isso precisa ser uma decisão registrada, não um esquecimento.
- **Se não é pública, qual guard?** `getOrgContext()` com checagem de `null`,
  `isCronAuthorized(req)`, `verifyQStashSignature(...)`, `verifySignature(...)` da Meta, ou
  comparação de token — uma das linhas da tabela acima. Escreva a checagem como uma das
  primeiras linhas do handler.
- **Toca dado de tenant?** Se a rota lê ou grava tabela de negócio, autenticar quem chama não
  basta — vale o [guia 03 (multi-tenancy)](03-multi-tenancy.md) também.
- **Devolve uma página HTML inteira?** Use `documentHtmlHeaders()` e as regras de "Rota chamada pelo
  usuário logado", acima.
- **Busca um endereço que alguém digitou ou que veio de fora?** (URL de mídia, link colado, webhook,
  servidor próprio do cliente.) Use `safeFetch` de [src/lib/net/safe-fetch.ts](../../src/lib/net/safe-fetch.ts),
  nunca `fetch`: ele recusa a rede interna da plataforma em cada redirecionamento e conecta no IP que
  conferiu. Se a rota só aceita alguns domínios, passe a regra em `allowHost`, que vale para todos os
  saltos (como faz `/api/downloader/fetch`, que antes conferia só a primeira URL).
- **Recebe arquivo (`req.formData()`)?** O `formData()` põe o corpo inteiro na memória antes de a rota
  ver o tamanho do arquivo. Recuse antes pelo tamanho declarado com `declaredTooLarge(req, MAX)` de
  [src/lib/http/upload-size.ts](../../src/lib/http/upload-size.ts) (dá 1 MB de folga para o envelope
  multipart) e **mantenha** a conferência de `file.size` depois, porque o `Content-Length` pode faltar ou
  mentir. As rotas de upload de hoje fazem as duas coisas.
- **Grava arquivo que veio de fora?** Use `putMedia` de [src/lib/storage/blob.ts](../../src/lib/storage/blob.ts),
  que serve o arquivo numa URL pública: um tipo que o navegador abriria como página (HTML, SVG, XML,
  script, XSL, multipart) é gravado como `application/octet-stream`, isto é, baixa em vez de abrir
  ([src/lib/storage/content-type.ts](../../src/lib/storage/content-type.ts)). O tipo que a rota guarda no
  banco não muda. Não grave por outro caminho com o tipo que o remetente declarou.
- **É pública e precisa ler o corpo antes de saber quem chama?** (Assinatura sobre os bytes crus.)
  Recuse pelo cabeçalho antes de ler e leia com `readBodyCapped`, como o webhook da Meta, acima.
- **Monta caminho de disco com pedaço da URL?** Confira cada pedaço (sem `..`, `.`, vazio nem barra) e
  que o caminho final continua na pasta da empresa, como `resolveLocalMedia` de
  [src/lib/storage/local-path.ts](../../src/lib/storage/local-path.ts) faz para `/api/media`. Conferir só o
  começo da pasta geral deixava `whatsapp/<suaEmpresa>/../<outraEmpresa>/arquivo` passar.
