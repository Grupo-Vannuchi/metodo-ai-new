# Anexos no armazenamento privado — design

Data: 01/12/2026. Pedido do Eduardo: "Anexos no privado". Desenho aprovado por ele em 01/12/2026, com o comando
único para os arquivos que já existem.

## Objetivo

Os anexos de **oportunidade**, **proposta**, **tarefa** e **e-mail em massa** passam a ficar no bucket `private`
do Supabase (ou em `.media-private/` no disco local), como os documentos de RH desde 24/11/2026. Hoje eles ficam no
bucket público `media`, e qualquer pessoa com o link abre o arquivo sem login. Depois desta mudança, o arquivo só
sai por uma rota que confere login, empresa e a permissão da tela.

## Estado atual (01/12/2026)

- Oportunidade, proposta e tarefa: o upload (`POST /api/{opportunities,proposals,tasks}/[id]/attachments`) grava
  com `putMedia` em `{opportunities,proposals,tasks}/<id>/<uuid>-<nome>` e guarda a URL pública na coluna `url`.
  As telas (`opportunity-attachments.tsx`, `proposal-attachments.tsx`, `task-detail.tsx`) usam essa URL no `href`.
- O upload e a exclusão (`deleteOpportunityAttachment`, `deleteProposalAttachment`, `deleteTaskAttachment`)
  conferem só a sessão e a empresa, não a tela. Um membro sem a tela CRM anexa ou apaga arquivo de uma
  oportunidade se souber o id.
- Os anexos de proposta são internos: o documento que o cliente recebe (`/api/proposals/[id]/document`) não os
  inclui.
- E-mail em massa: `/api/email/attachment` grava com `putMedia` em `email-attachments/<org>/<uuid>-<nome>.<ext>`.
  O envio guarda só a chave (`attachments`, JSON `{ key, filename, size }`), e o despachante lê os bytes com
  `readMedia(key)` (`src/lib/email-broadcast/dispatch.ts`). A URL nunca é mostrada.
- Produção, consulta só de leitura de 01/12/2026: 2 anexos de oportunidade, 0 de proposta, 0 de tarefa e
  5 arquivos em `email-attachments/`, 2,4 MB no total.
- O MCP já esconde o campo `attachments` (`src/lib/mcp/core.ts`).

## Fora do escopo

- As imagens do corpo do e-mail (`email/<org>/…`) e dos modelos de proposta (`proposal-templates/<org>/…`) e as
  fotos de perfil (`avatars/…`) continuam públicas: quem recebe o e-mail ou a proposta precisa abri-las.
- As mídias das conversas do WhatsApp (`whatsapp/…`, `inbox/…`, `team/…`): é outro projeto, porque cada
  mensagem renderiza a mídia direto na tela.
- As outras actions de oportunidade, proposta e tarefa que conferem só a sessão: ficam para o **PR seguinte**,
  próprio, no padrão do #298 (`canUseScreen` em cada action), combinado com o auditor em 01/12/2026.

## Desenho

### 1. Armazenamento (`src/lib/storage/blob.ts`)

- O `putPrivate` e o `readPrivate` existentes servem como estão.
- Novo `readPrivateBytes(ref): Promise<Buffer | null>`, para o despachante do e-mail, que precisa dos bytes
  inteiros. Usa o mesmo caminho de leitura do `readPrivate`.
- O `deleteMedia` já despacha a referência `private:` para o `deletePrivate`, e as exclusões continuam
  chamando-o.

### 2. Resposta de arquivo privado

Duas partes:

- `src/lib/storage/file-headers.ts` (novo, puro): `privateFileHeaders({ name, mime, inline })` monta os cabeçalhos,
  e `legacyMediaPathname(url, supabaseUrl)` tira o caminho de uma URL pública antiga (ou devolve `null`). Ela aceita
  só o prefixo público do **próprio** projeto (`<SUPABASE_URL>/storage/v1/object/public/media/`, com a origem
  comparada exatamente) e o `/api/media/` local; depois de decodificar, recusa `..`, `.`, pedaço vazio e `\`;
- `src/lib/storage/serve.ts` (novo, servidor): `privateFileResponse(ref, { name, mime, inline })` chama o
  `readPrivate` e devolve 404 quando ele dá `null`, ou 200 com os cabeçalhos acima.

Os cabeçalhos:

- `Content-Type`: o `mime` da linha passado pelo `servedContentType` do #315
  (`src/lib/storage/content-type.ts`), então um tipo que o navegador abriria como página vira
  `application/octet-stream`;
- `Content-Disposition`: `inline` só para `application/pdf`, `image/png`, `image/jpeg`, `image/gif` e
  `image/webp`, e só quando o chamador pede `inline`; o resto é `attachment`, com o nome original (o mesmo
  `contentDisposition` do RH, que passa a morar aqui);
- `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store` e `Referrer-Policy: no-referrer`;
- `Content-Security-Policy: default-src 'none'; sandbox` no `attachment` e nas imagens. O PDF em `inline` leva só
  `frame-ancestors 'self'`: com `default-src` ou `sandbox`, algumas versões do Chrome mostram o leitor de PDF
  bloqueado. Os leitores de PDF (PDFium, PDFKit, pdf.js) não dão ao script do PDF acesso à nossa origem, e o
  `application/pdf` com `nosniff` nunca vira HTML. O `frame-ancestors` impede outro site de emoldurar o arquivo.

A rota do RH (`/api/hr/documents/[id]`) passa a usar o mesmo ajudante, sempre como `attachment`, como hoje.

### 3. Rotas de download (novas)

| Rota | Tela | Linha |
|---|---|---|
| `GET /api/opportunities/[id]/attachments/[attachmentId]` | `crm` | `opportunityAttachment` com `{ id: attachmentId, opportunityId: id }` |
| `GET /api/proposals/[id]/attachments/[attachmentId]` | `proposals` | `proposalAttachment` com `{ id: attachmentId, proposalId: id }` |
| `GET /api/tasks/[id]/attachments/[attachmentId]` | `tasks` | `taskAttachment` com `{ id: attachmentId, taskId: id }` |

Cada rota: 401 sem sessão; 403 sem `canUseScreen(ctx, tela)`, **antes** de procurar a linha (para não confirmar
a existência do id a quem não tem a tela); a linha pelo `tenantDb` (outra empresa dá 404);
`privateFileResponse(linha.url, { name, mime, inline: true })`. Sem referência `private:`, 404: a rota nunca
redireciona para a URL guardada (regra do guia 05).

### 4. Upload e exclusão

- Os três uploads: `canUseScreen(ctx, tela)` logo depois da sessão (403) e `putPrivate` no lugar do `putMedia`, com
  o mesmo caminho. A linha guarda a referência `private:`. A resposta devolve `{ id, name, mime, size, createdAt }`,
  sem `url`.
- As três exclusões: a mesma checagem da tela antes de procurar a linha.
- `/api/email/attachment`: `putPrivate` com a mesma chave. A checagem `mediaReadable()` continua valendo (o
  privado também é só Supabase ou disco).

### 5. Telas e consultas

- `src/lib/queries/{crm,proposals,tasks}.ts`: as listas de anexos deixam de selecionar `url`, que não vai mais ao
  navegador.
- Os três componentes montam o `href` pela rota (`/api/opportunities/<oppId>/attachments/<id>` etc.), com
  `target="_blank"` para abrir e `download` para baixar, como hoje.

### 6. Despachante do e-mail

`dispatch.ts` lê cada anexo com `readAttachmentBytes(key)`, uma função do próprio despachante (o
`attachments.ts` é puro e também é usado pela tela, então não importa o storage):

0. a checagem de hoje continua antes de tudo: a chave precisa começar com `email-attachments/<org>/` da empresa do
   envio (`checkAttachments`, `attachments.ts`);
1. `readPrivateBytes("private:" + key)`;
2. só se ele disser que o arquivo **não existe** (404 do Supabase ou arquivo ausente no disco), `readMedia(key)` no
   bucket público, que é o caminho dos 5 antigos enquanto o comando não roda. Um **erro** do privado (Supabase fora,
   tempo esgotado) não cai no público: vira `attachment_unavailable`, para uma falha passageira não esconder que o
   comando ainda não rodou. Por isso o `readPrivateBytes` distingue "não existe" (`null`) de erro (exceção);
3. se o público também falha, o mesmo `attachment_unavailable` de hoje.

O passo 2 sai num PR pequeno, depois que o comando responder 0 restantes em produção.

### 7. Comando único: `/api/cron/private-attachments`

Protegido por `isCronAuthorized` (401 sem o `CRON_SECRET`), como os outros crons. Não é agendado: roda à mão.

- `GET`: só conta e não grava nada. Responde
  `{ opportunity, proposal, task, email }`, cada um com `{ pending }`.
- `POST?confirm=1`: move. Responde, por tipo, `{ pending, moved, failed }`. Sem `confirm=1`, 400, para um `curl`
  sem querer não mover nada.
- Não é agendado: no guia 05 e no README, a linha dele diz "manual, uma vez só, sai no PR seguinte".

Para cada linha de oportunidade, proposta e tarefa cuja `url` não começa com `private:`:

1. tira o caminho da URL (o prefixo público do Supabase `…/storage/v1/object/public/media/` ou o local
   `/api/media/`); se a URL não tem um desses formatos, conta como `failed` e segue;
2. lê os bytes com `readMedia(caminho)`;
3. grava com `putPrivate(caminho, bytes, mime)`;
4. troca a URL só se ela ainda for a antiga: `updateMany({ where: { id, url: urlAntiga }, data: { url: ref } })`;
5. só com `count === 1`, apaga o original com `deleteMedia(urlAntiga)`.

Para o e-mail, lista os arquivos em `email-attachments/` (pela API de listagem do Storage, pasta por pasta, ou pelo
disco local) e, para cada um: lê com `readMedia`, grava com `putPrivate` na mesma chave, confere que o
`readPrivateBytes` devolve o mesmo tamanho e só então apaga o original. Arquivo de envio que nunca foi salvo
também é movido.

Regras do comando:

- Contexto de sistema: Prisma cru, só nessas três tabelas e só na coluna `url` (guia 03).
- Uma falha num arquivo é contada e logada com o id da linha ou o caminho sem o nome do arquivo, e o comando segue
  para o próximo.
- Rodar de novo é seguro: o que já foi movido não aparece mais como pendente, e um arquivo copiado cujo original não
  foi apagado é copiado de novo e então apagado.
- Depois do `POST` com `pending = 0` em tudo, o endpoint pode sair num PR seguinte, junto do passo 2 do despachante.

### 7.1 Como o Eduardo roda

No README (crons), com o comando pronto:

```bash
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://metodotia.com/api/cron/private-attachments
curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" "https://metodotia.com/api/cron/private-attachments?confirm=1"
```

Primeiro o `GET`. Se os números baterem com a consulta de 01/12 (2 e 5), o `POST`. Depois, a mesma consulta no SQL
Editor deve dar 0 linhas sem `private:` e 0 arquivos em `email-attachments/` no bucket `media`.

## Erros

- Upload: as mesmas respostas de hoje (`invalid`, `size`, `count`, `type`), mais `forbidden` (403) sem a tela.
- Download: 401, 403, 404. Um arquivo que sumiu do storage dá 404.
- Despachante: o `attachment_unavailable` de hoje, que pausa o envio sem mandar nada.

## Testes

No servidor local (`npm run dev`), com dados só no Postgres local, apagados no fim:

1. o upload de cada tipo grava referência `private:`, e o arquivo vai para `.media-private/`;
2. o download pela rota dá 200, e o PDF e a imagem chegam com `inline`, o resto com `attachment`;
3. outra empresa recebe 404, e um membro sem a tela recebe 403, no upload, no download e na exclusão;
4. uma linha com URL pública ou malformada dá 404, sem redirecionar;
5. um anexo antigo criado em `.media/` (linha com `/api/media/…`) e um arquivo em `.media/email-attachments/…`:
   o `GET` do comando conta, o `POST` move (linha vira `private:`, original apagado), e um segundo `POST` não muda
   nada; sem o `CRON_SECRET`, 401;
6. o despachante lê um anexo privado e um antigo (o fallback).

Além disso, as cinco checagens do `CLAUDE.md` e um `npm run check:private-files` puro (sem banco, rede nem `.env`)
para `privateFileHeaders` (inline só nos cinco tipos, nome com acento e aspas, tipo perigoso vira download, PDF
inline só com `frame-ancestors`) e para `legacyMediaPathname` (URL do próprio projeto, `/api/media/`, URL de
**outro** projeto Supabase com o mesmo formato dá `null`, `..` e `\` codificados dão `null`).

O PDF inline é conferido num navegador de verdade (Chrome de automação, com a autorização do Eduardo), não só
pelo status 200.

## Documentação

- Guia 05: as três rotas novas na seção "Rota que entrega um arquivo privado" e o endpoint novo na tabela de
  crons.
- README: §2 "Storage" (quais arquivos são privados), §8 (o comando à mão e a conferência) e §10, item 7 (vira
  "tirar o fallback e o endpoint depois do comando").
