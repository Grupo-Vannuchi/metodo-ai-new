# Antes de commitar: o que cada checagem prova

O `CLAUDE.md` manda rodar cinco comandos antes de qualquer commit. "Rodar os cinco" vira ritual
vazio se ninguém souber o que cada um prova — e um comando que falha sem se saber o motivo é fácil
de tratar como flaky e rodar de novo até passar. Não são flaky. Cada um prova uma coisa específica,
e uma falha específica pede uma reação diferente.

```bash
npm run typecheck && npm run lint && npm run build && npm run check:isolation && npm run check:node
```

São as mesmas cinco checagens que o CI roda em todo push/PR para `dev` e `main`, mas **em outra
ordem** e com passos a mais no meio — ver [.github/workflows/ci.yml](../../.github/workflows/ci.yml):
`typecheck` → `lint` → `check:node` → `check:devguard` → `check:page-guards` → `check:obras` → `check:painel` →
`check:orcamentos` → `check:contratos` → `check:obras-geo` → `check:ratelimit` → `prisma migrate deploy` → `build` →
`check:isolation`. O `check:devguard` (a trava de desenvolvimento do WhatsApp), o `check:page-guards` (a guarda de tela
em cada página) e, desde o PR 3c de Obras (dezembro de 2026), o `check:obras`, o `check:obras-geo` e o
`check:ratelimit`, desde o PR 1 do Painel o `check:painel`, desde o 7b-2 de Orçamentos o `check:orcamentos` e desde o
8a de Obras o `check:contratos`, ver abaixo, rodam só no CI: não entram nas cinco do commit, mas um PR que os quebre
não fica verde. Os seis últimos entraram porque rodam sem banco, sem rede
de fora e sem segredo (provado com o ambiente vazio e toda conexão que não fosse para 127.0.0.1 recusada). Rodar
local antes de commitar não é redundância: é descobrir a falha em segundos, na sua máquina, em vez
de minutos depois, na fila do CI.

| Comando | O que prova | Quando falha |
|---|---|---|
| `typecheck` | o código bate com os tipos declarados | leia o caminho e a linha do erro; se apontar para dentro de `.next/`, pare o `next dev` e rode de novo — é build cacheado, não o seu código |
| `lint` | regras de estilo e de React (`eslint-config-next`) | veja "Os avisos conhecidos" abaixo antes de investigar um aviso novo |
| `build` | o app compila e empacota de verdade, com tudo que `typecheck` sozinho não pega — com **webpack**, como na Hostinger, e não com o Turbopack do `next dev` ([README §8, gotcha 4](../../README.md)) | quase sempre import que não resolve ou API de servidor usada dentro de um client component; algo que funciona no `next dev` e quebra só aqui pode ser diferença entre os dois empacotadores |
| `check:isolation` | que o Postgres respeita um filtro `organizationId` escrito à mão — **não** que `tenantDb`, a DAL ou as actions estão de fato passando esse filtro | **a mais séria das cinco** — ver "check:isolation" abaixo |
| `check:node` | toda a árvore de dependências roda no Node de produção | ver "check:node" abaixo |

**Checagem de módulo (fora das cinco):** `npm run check:email` roda as asserções das funções puras do
submenu E-mail (normalização, deduplicação, renderização, assinatura Svix, transições de status, domínio do remetente,
espera da nova tentativa do e-mail transacional, as regras do envio pela conta Microsoft (tipo de conta, limite diário,
caminho direto ou rascunho, faixas do upload, decisão sobre falhas do Graph), as regras do envio pela conta Google (tipo de conta pelo `hd`, conta sem Gmail, permissão parcial, limite diário, upload simples ou retomável, decisão sobre falhas do Gmail, recusas que pedem reconexão e piloto por empresa), as regras do envio por SMTP (ritmo a partir do limite por hora, decisão sobre as respostas do servidor, preparação separada da entrega, regra de endereços internos e portas, validação do formulário da conta, inclusive o servidor e a porta da caixa de entrada (a segurança vem da porta), e reaproveitamento da senha guardada, que também olha o servidor, a porta e a segurança do IMAP: ligar a caixa ou trocar um deles exige digitar a senha, e salvar de novo leva a caixa que o formulário mandou, mantendo-a ou tirando-a), as regras puras da caixa de entrada por IMAP (servidor sugerido a partir do SMTP, id do e-mail e do anexo na URL, nome do erro de conexão, pasta de Enviados, assunto e cabeçalhos da resposta e se ela saiu, linha da lista a partir do envelope, anexos de uma mensagem pela estrutura, e o e-mail aberto a partir da leitura do `postal-mime`: imagens `cid:` dentro do corpo, anexos pelo índice original e destinatários; mais uma guarda que falha se algum arquivo de `src/lib/email-broadcast/imap/` apagar, mover, copiar ou expurgar e-mails, fechar a caixa (o `CLOSE` apaga de vez o que está marcado `\Deleted`), trocar ou tirar marcas, citar a marca `\Deleted` ou mexer em pastas, ou se não achar `core.ts` e `parse.ts` para varrer; e a prova de que as regex do `Re:` do assunto, a da resposta pelo IMAP e a do `normalizeSubject`, respondem em milissegundos a um assunto de 200 mil espaços, onde uma regex quadrática levaria um minuto), a montagem do MIME e os motivos de
falha em português, conferindo que o texto de cada motivo de pausa e de falha, e de cada erro da caixa de entrada no formulário da conta, existe em `pt.json` e `en.json`). Não usa
banco nem rede. Rode sempre que mexer em `src/lib/email-broadcast/`.

`npm run check:documents` ([scripts/check-documents.ts](../../scripts/check-documents.ts)) confere as páginas HTML que o
app serve inteiras, a proposta, o holerite e o RDO. Cobre:
- o sanitizador de texto rico ([src/lib/proposals/sanitize.ts](../../src/lib/proposals/sanitize.ts)), que o e-mail em massa
  também usa: nenhuma marcação hostil sai executável, o HTML normal do editor fica como está, e rodar duas vezes não muda nada;
- a `Content-Security-Policy` desses documentos ([src/lib/print-document.ts](../../src/lib/print-document.ts)): libera pelo
  hash só o script de impressão automática;
- uma proposta renderizada com seções hostis: sai só com esse script;
- um RDO ([src/lib/obras/rdo-document.ts](../../src/lib/obras/rdo-document.ts)) com valores hostis no nome da obra, no
  cliente, na função e nas atividades: sai com tudo escapado, só com esse script quando pede impressão e sem nenhum
  quando não pede, e com as fotos apontando para a rota de arquivo privado da obra.

Não usa banco, rede nem `.env`. Rode sempre que mexer no sanitizador, em `print-document.ts` ou nos renderizadores da
proposta, do holerite e do RDO.

`npm run check:tasks` faz o mesmo para as regras puras do kanban de Tarefas
([src/lib/tasks/board-core.ts](../../src/lib/tasks/board-core.ts): distribuição inicial por data no
horário de Brasília, posição entre cards, nome de coluna, coluna da tarefa nova pela data, para onde vai
o card ao concluir, reabrir ou arrastar para a coluna de concluídas). Rode sempre que mexer nesse arquivo.

`npm run check:folders` faz o mesmo para as regras puras de contato em várias pastas
([src/lib/crm/contact-folders-core.ts](../../src/lib/crm/contact-folders-core.ts): o que muda ao soltar
contatos numa pasta, mover ou adicionar, inclusive para "Sem pasta" e a partir dela; as colunas do quadro
de contatos, com o contato em cada pasta dele; e o que apagar e o que repontar nos vínculos ao mesclar
contatos). Não usa banco nem rede. Rode sempre que mexer nesse arquivo.

`npm run check:automation` cobre as regras puras da automação de WhatsApp. Em
[src/lib/automation/types.ts](../../src/lib/automation/types.ts), confere a leitura e a validação da regra:
início por palavra ou por qualquer mensagem, menu de opções, regras salvas antes do menu e a troca entre
"Fazer perguntas" e "Menu de opções" no editor. Em
[src/lib/automation/menu.ts](../../src/lib/automation/menu.ts), confere o texto do menu e qual opção cada
resposta escolhe. Em [src/lib/automation/flow-core.ts](../../src/lib/automation/flow-core.ts), confere o
caminho ativo, quando "qualquer mensagem" começa, e as notas e o título da oportunidade. Não usa banco nem
rede. Rode sempre que mexer em `src/lib/automation/`.

`npm run check:automation:e2e` testa a conversa inteira da automação de WhatsApp contra o `next dev` em
:3000 ([scripts/check-automation-e2e.ts](../../scripts/check-automation-e2e.ts)). O lead escreve pelo
webhook da Evolution e o bot responde para uma Evolution falsa em :4999, então nenhuma mensagem sai de
verdade. Os casos cobrem:
- menu por palavra-chave e por qualquer mensagem, resposta inválida, opção sem perguntas, regra antiga;
- conversa recente, atribuída ou parada há 8 dias;
- lead que some 25 h, com e sem resposta da equipe depois;
- equipe que assume no meio do menu (mensagem, atribuição ou resposta durante a espera de 8 s), e o fluxo de palavra-chave que continua;
- fluxo de palavra-chave terminado que não reabre um menu antigo abandonado;
- "Oi" + "tudo bem?" seguidos e quase ao mesmo tempo, e regra editada no meio da conversa.

Cria uma organização de teste e apaga tudo o que criou, inclusive sobras de uma rodada interrompida.
Precisa do Postgres do Docker e do `next dev` no ar; se o Turbopack responder 404 nas rotas de API, suba
com `npx next dev --webpack`. Cada turno espera o debounce de 8 s, então leva uns dois minutos.

`npm run check:search` cobre o filtro da busca ao digitar
([src/lib/search-options.ts](../../src/lib/search-options.ts): sem acento e sem maiúscula, quem começa
com o texto vem primeiro, limite da lista). Ele é usado pelo `SearchSelect`
([src/components/ui/search-select.tsx](../../src/components/ui/search-select.tsx)), que hoje atende
Empresa, Contato, Responsável e Produto/Serviço da oportunidade e Empresa, Contato e o produto de cada
item da proposta. Rode sempre que mexer nesse arquivo.

`npm run check:crm-matches` cobre o aviso "Já existe" do cadastro rápido (o "+") de Empresa e Contato na
"Nova oportunidade" (`findCompanyMatches` e `findContactMatches`, em
[src/lib/queries/duplicates.ts](../../src/lib/queries/duplicates.ts)):
- empresa com o mesmo CNPJ, de qualquer formato, ou com o mesmo nome (sem diferenciar maiúscula e sem os
  espaços das pontas), contando uma vez só quando bate pelos dois;
- contato com o mesmo telefone (os últimos 11 dígitos) ou o mesmo e-mail;
- telefone curto ou campo vazio nunca bate;
- **um registro igual em outra empresa nunca volta**.

Ele também cobre os grupos da janela "Mesclar duplicados" (`findCompanyDuplicates` e
`findContactDuplicates`, no mesmo arquivo):
- o mesmo CNPJ ou telefone em dois formatos forma um grupo;
- telefone com menos de 8 dígitos nunca forma grupo;
- um registro igual em outra empresa nunca entra no grupo.

E cobre a busca de contato da mensagem de WhatsApp recebida (`resolveContactId`, em
[src/lib/whatsapp/ingest.ts](../../src/lib/whatsapp/ingest.ts)):
- um número que já está no CRM, em qualquer formato, liga a conversa a esse contato, sem criar outro;
- o contato criado para um número novo é reencontrado na mensagem seguinte;
- o mesmo número em outra empresa nunca é o escolhido.

Antes de tudo, ele varre `src/` e falha se algum `regexp_replace` usar `'\D'`. O `$queryRaw` recebe o
template já interpretado pelo JavaScript, então esse texto chega ao Postgres como `'D'` e não limpa nada
(guia 03).

Roda contra o Postgres do Docker: cria três organizações de teste e apaga tudo o que criou, mesmo quando
falha. O `.env` serve para o `DATABASE_URL`. Rode sempre que mexer nessas funções, no SQL delas ou em
qualquer `$queryRaw` que limpe dígitos.

`npm run check:groups` cobre o "Adicionar aos contatos" com grupos do WhatsApp
([src/lib/integrations/evolution-groups.ts](../../src/lib/integrations/evolution-groups.ts): o número do
membro vem de `phoneNumber` quando o id é um LID, o nome vem do que a Evolution manda (só dígitos conta
como sem nome) e, para o membro ainda sem nome, da lista de contatos dela pelo número;
[src/lib/whatsapp/group-import.ts](../../src/lib/whatsapp/group-import.ts): o 9 nos celulares antigos de 12
dígitos, o contato com o nome do membro ou, sem nome, com o telefone no lugar, e os números que já estão no
CRM sendo pulados). Rode sempre que mexer nesses dois arquivos.

`npm run check:group-add` cobre as regras puras do "Adicionar a grupo do WhatsApp" (inclusive a chave do piloto,
`WHATSAPP_GROUP_ADD_ORG_IDS`: só as empresas listadas, vazia = ninguém, e só o id inteiro)
([src/lib/whatsapp/group-add/core.ts](../../src/lib/whatsapp/group-add/core.ts): o mesmo telefone em formatos
diferentes (com ou sem 55, com ou sem o 9, com máscara) dando a mesma chave e o mesmo número para discar (o
celular antigo de 8 dígitos ganha o 9 e conta como celular); quem entra na rodada e quem fica de fora, na ordem
das regras (opt-out, que vale para o número e não só para o registro: bloqueia todo contato da seleção com o mesmo
telefone, em qualquer ordem; sem telefone, número que não é de celular, já no grupo, saiu do grupo depois de uma
rodada anterior, já recebeu o convite, ficou em dúvida numa rodada anterior e número repetido na pasta; quem ficou em
dúvida, porque a adição ou o texto do convite pode ter saído (`interrupted`; a adição sem resposta, `uncertain`, com um
2xx sem código, `unknown_answer`, ou com o 502, 503 ou 504 de um gateway, `http_502`/`http_503`/`http_504`; e o texto sem
resposta ou com um desses três, `invite_uncertain`), fica de
fora com `previous_uncertain`, ou é `ALREADY_IN` se já está no grupo, e nunca é refeito sozinho) e as contagens da
conferência; o código
da resposta de cada adição virando adicionado, convite ou já estava; o horário das 8h às 20h de São Paulo, a
próxima tentativa depois da pausa de 30 a 90 s e a retomada às 8h do dia seguinte quando o teto de 100 por dia
acaba; o texto do convite com `{{nome}}` e `{{grupo}}` e o link sempre no fim; a previsão de término; e se a instância
ainda é do número da rodada (`linkedNumber`: o mesmo número, com ou sem o `:device`; outro telefone; ou nenhum que dê para
ler, que nunca conta como outro)).
Cobre também a nota que a tela de acompanhamento mostra embaixo de cada contato
([src/components/crm/group-add-format.ts](../../src/components/crm/group-add-format.ts), `reasonNote`), com os textos
reais do `pt.json`: toda dúvida (`UNCERTAIN_REASONS`) diz "Não foi possível confirmar…", e só ela; um erro de HTTP
definitivo diz "O WhatsApp recusou a adição (código N)"; os outros motivos mantêm a nota própria; um motivo que ninguém
grava não tem nota; e toda chave que ela devolve existe no `pt.json` e no `en.json`. E de quanto em quanto tempo essa tela
relê a rodada (`trackingRefreshMs`): a cada 5 s, e a cada minuto enquanto ela espera a janela, o teto ou a Evolution.
Cobre também como as respostas da Evolution são lidas em
[src/lib/integrations/evolution-groups.ts](../../src/lib/integrations/evolution-groups.ts): a lista de grupos, com os
participantes `@lid` resolvidos pelo `phoneNumber` e a contagem dos que ficaram sem número; se o número da pessoa é admin
do grupo (`null`, e não `false`, quando um membro sem número poderia ser ele); os dígitos de um JID sem o `:device`; o JID
do próprio número, nas respostas v2 e v1 do `fetchInstances` e só o da instância pedida; o código de cada adição, que vem
como texto ou como número; se o número tem WhatsApp; e o link do grupo, que só vale se for `https://chat.whatsapp.com/…`.
Cobre também o que as actions aceitam
([src/lib/validations/whatsapp-group-add.ts](../../src/lib/validations/whatsapp-group-add.ts)), porque elas são
endpoints públicos: o JID do grupo (dígitos, ou dígitos-dígitos, e `@g.us`: `x@g.us` e o JID de uma pessoa,
`…@s.whatsapp.net`, não passam), o texto do convite (aparado, de 1 a 1.000 caracteres: vazio e 1.001 não passam) e a
origem da rodada (uma pasta, com `folderId` `null` para "sem pasta" e nunca omitido, ou de 1 a 1.000 contatos
marcados: lista vazia e 1.001 não passam).
E tem uma guarda estática, porque as únicas escritas no WhatsApp são adicionar um participante e mandar o texto do
convite: ela falha se algum arquivo de `src/lib/whatsapp/group-add/` citar `sendInvite` ou `updateSetting` ou escrever
`"remove"`, `"promote"` ou `"demote"` (comentários também contam), se o `evolution-client.ts` citar `sendInvite` ou
`updateSetting` ou mandar `action` `remove`, `promote` ou `demote`, ou se ela não achar o `core.ts` para varrer.
Tem uma segunda guarda estática, para a auditoria: lê [src/app/actions/whatsapp-group-add.ts](../../src/app/actions/whatsapp-group-add.ts)
(sem os comentários) e falha se o `meta` de algum `audit(...)` citar JID, telefone ou convite (`jid`, `phone`, `invite`,
em qualquer grafia), espalhar um objeto dentro dele (`...x`) ou não for um objeto literal, ou se faltar uma das quatro
entradas (`started`, `paused`, `resumed`, `canceled`) no arquivo lido. O motivo: o JID antigo de grupo é
`<telefone>-<carimbo>@g.us`, o número de quem criou o grupo (muitas vezes um terceiro), e a tabela de auditoria dura
tanto quanto a empresa; as entradas levam o id da rodada e o NOME do grupo. Ela confere a regra em exemplos que têm de
falhar e em exemplos que têm de passar antes de varrer o arquivo, para que um erro nela não vire um passe silencioso.
Não usa banco nem rede. Rode sempre que mexer em `src/lib/whatsapp/group-add/`, em `src/lib/validations/whatsapp-group-add.ts`, em `src/app/actions/whatsapp-group-add.ts`, em `src/lib/integrations/evolution-groups.ts`, em `src/lib/integrations/evolution-client.ts`, em `src/components/crm/group-add-format.ts` ou nos textos `crm.groupAdd.reason` do `pt.json`/`en.json`.

`npm run check:group-add:e2e` testa o código de servidor do "Adicionar a grupo do WhatsApp"
([scripts/check-whatsapp-group-add-e2e.ts](../../scripts/check-whatsapp-group-add-e2e.ts)): o que fala com a
Evolution e o que grava no banco. A Evolution é uma falsa em loopback
([scripts/shims/fake-evolution.ts](../../scripts/shims/fake-evolution.ts)), então nada chega ao WhatsApp; o banco é o
Postgres local. Primeiro cobre as chamadas novas de
[src/lib/integrations/evolution-client.ts](../../src/lib/integrations/evolution-client.ts): a lista de grupos do número
(`fetchAllGroups`), um grupo pelo JID (`fetchGroupSummary`, em todos os formatos de resposta que o `findGroupInfo` já
aceita), o JID do próprio número (`fetchOwnerJid`, respostas v2 e v1), a adição (`addGroupParticipant`), a conferência de
que o número tem WhatsApp (`checkOnWhatsapp`), o link do grupo (`fetchGroupInviteUrl`) e o envio do texto
(`sendPlainText`). De cada uma confere o método, o caminho, a query e o corpo exatos que saem (o nome da instância vai
codificado, mesmo com espaço ou barra, e o `apikey` vai no cabeçalho), o tempo limite próprio (30, 20, 15, 30, 15, 15 e
30 s) e a resposta lida: a lista de grupos com os participantes, o código de cada adição (200, 403 pela privacidade da
pessoa, 409, qualquer outro, ou nenhum) e o texto do convite, que sai sem mudar um espaço. Confere também o que acontece
quando a Evolution falha: uma conexão fechada sem resposta, ou um servidor fora do ar, dá `httpStatus` 0 e nenhum código
na adição, `ok` falso no envio e `null` nas leituras; um status de erro vale como erro mesmo com um corpo que parece
certo, e uma resposta que não é uma lista de grupos não vira lista vazia; um 200 cujo corpo é só `null` não derruba
nenhuma das sete chamadas; e um erro 500 que repete o número e o texto, como a Evolution faz, não deixa nenhum dos dois
em nenhuma linha do console. Só duas escritas chegam à Evolution falsa: a adição (sempre `action: "add"`) e o texto, e
nenhuma chamada cai fora das rotas que ela serve.
Depois cobre o serviço, o executor e as consultas
([src/lib/whatsapp/group-add/service.ts](../../src/lib/whatsapp/group-add/service.ts),
[runner.ts](../../src/lib/whatsapp/group-add/runner.ts) e
[src/lib/queries/whatsapp-group-add.ts](../../src/lib/queries/whatsapp-group-add.ts)), com um relógio e um
agendador do próprio teste no lugar dos reais (`groupAddRuntime`: dormir só move o relógio, e o `after()` nunca é
usado, nem a fila, a não ser no teste do job, que aponta o cliente para um QStash falso em loopback). Confere, entre
outras coisas: os grupos do próprio número com `admin` verdadeiro, falso ou `null`, e
`no_connection` para quem não tem número seu, mesmo com um colega da empresa conectado; a conferência com as contagens
exatas (rodada anterior incluída) e sem escrever nada; a pasta lida pelos vínculos (`ContactFolderLink`): um contato em
duas pastas entra na conferência e na rodada de qualquer uma delas, "Sem pasta" é só quem não tem vínculo nenhum (o
contato cuja única pasta foi apagada incluído, nunca o de outra empresa), e a conferência conta as mesmas pessoas que a
tela de Contatos mostra na pasta (`getContactsBoard`); uma rodada inteira (adicionado, convite por texto, já estava,
falha, sem WhatsApp) em que o contato com opt-out, e o de mesmo número de um opt-out fora da pasta, não aparecem em
nenhuma requisição; um opt-out feito depois de começar (do próprio contato, ou de outro da empresa com o mesmo número)
valendo na vez da pessoa, sem chamada nenhuma; o horário das 8h às 20h e o relógio lido de novo antes da adição e do
convite; o teto de 100 por dia contado por número em todas as empresas, no dia de São Paulo e só com adicionado,
convite, falha e a consulta que achou o número sem WhatsApp (ela também leva a pausa entre as pessoas), e a rodada que
continua no dia seguinte; uma rodada por número com a fila subindo na ordem e a
pausada segurando a fila; a pausa de
30 a 90 s entre as pessoas, que vale pelo número e não pela rodada (a que sobe depois do fim de outra, de um
cancelamento ou de uma retomada espera a pausa da última tentativa do número, de qualquer empresa); número
desconectado, Evolution fora do ar e não ser admin (pausam sem adicionar ninguém); o número desconectado no app (conexão
`INACTIVE` e instância apagada, que a Evolution responde com 404): pausa como desconectado em vez de esperar, e nem a lista
do cron nem o `pokeGroupAdd` perguntam nada à Evolution sobre ele até a conexão voltar a `ACTIVE`, quando ele volta sozinho;
o telefone trocado (Conversas reconectado com outro número na mesma instância): a rodada pausada que voltaria sozinha, e a
que esperava a noite, pausam como `number_changed` sem adicionar ninguém pelo outro número, o "Retomar" recusa até o número
de antes voltar, e o número que não dá para ler deixa a rodada como estava (ou esperando 5 min); a visita pergunta o número
uma vez, não uma por pessoa; a trava (dois executores ao mesmo
tempo, trava vencida, trava perdida no meio de uma espera) com uma chamada por número e quem ficou em andamento
virando `interrupted` sem ser refeito; resposta sem código, erro de HTTP e sem resposta da adição; o link do grupo
pedido uma vez, o texto do convite e o link que falta; o texto do convite sem resposta, ou com o 503 de um gateway,
virando `invite_uncertain` (a recusa continua `invite_failed`); a adição com um 504 ou com um 2xx de corpo ilegível (uma
página HTML) ficando em dúvida (`http_504`, `unknown_answer`), enquanto um 500 e um 4xx são recusas que a rodada seguinte
tenta de novo; e a rodada seguinte do grupo pulando, sem chamada, quem ficou `interrupted`, `uncertain`,
`unknown_answer`, `http_502`, `http_503`, `http_504` ou `invite_uncertain`, só do mesmo grupo e da mesma empresa; dois
cliques em "Começar" dando uma rodada só; o
nome do grupo que o começo devolve ao lado do id da rodada, o mesmo que a rodada guarda (`Grupo` se o grupo não tem nome,
e nunca o JID, nem o antigo com o número de quem criou o grupo), que é o que a auditoria grava; o excedente de
1.024 participantes como `group_full`; pausar, retomar e cancelar, inclusive no meio de uma chamada (a pausa feita durante a
consulta do número segura a adição, e o cancelamento entre a adição recusada e o convite segura o texto: a pessoa volta
para a fila sem contar no dia); a rodada de uma empresa tirada do piloto pausada como `pilot_off` sem chamada nenhuma, que
nem a lista do cron retoma quando ela volta à lista, só o "Retomar"; a lista de
rodadas devidas do cron e o `pokeGroupAdd`; a rota do cron (`/api/cron/whatsapp-groups`): sem o segredo, com um errado,
de outro esquema ou com o segredo não configurado ela responde 401 e não toca em nada; com ele, chama só as rodadas
devidas e deixa em paz a de trava ainda viva (até 90 s, o limite incluído) e a que um executor está trabalhando, e
responde `{ ok: true, resumed }` (as chamadas autorizadas só rodam quando não há rodada aberta de outra empresa no
banco, porque a rota lê todas, e o teste avisa quando as pula); o job da fila `whatsapp-group-add` (trabalha por 50 s,
volta depois da espera que a rodada pede e é o nome que o `kickGroupAddRun` publica); a rodada pausada porque o grupo
não deu para ler (`not_admin` com a nota
`group_unreadable`), que volta sozinha na lista do cron e no `pokeGroupAdd` quando o grupo lê de novo e o número é admin,
e que fica como estava, sem escrita nenhuma, enquanto o grupo não lê, o número não é admin ou não dá para saber (um
`not_admin` de verdade, sem a nota, e qualquer outro motivo de pausa nunca voltam sozinhos, nem perguntam nada à
Evolution, e uma rodada cuja conexão é de outra empresa não é aberta); o que as telas de acompanhamento leem (a nota
da pausa na consulta da rodada; a data e a situação da rodada no registro do contato, para quem ficou de fora antes de
qualquer chamada e para quem uma rodada cancelada nunca alcançou; e a previsão de término, `forecastGroupAddRun`, que é a
mesma conta da conferência a partir do que o número já tentou no dia, em todas as rodadas dele, e que o teto empurra para
as 8h do dia seguinte, sem dar data para rodada que não está rodando, sem ninguém esperando ou de outra empresa); e que
outra empresa não vê, não pausa, não cancela nem retoma uma rodada, e que nenhum erro deixa número ou texto do convite no
console nem no `lastError`.
Precisa de um `.env` (o comando o carrega; o segredo do cron é do próprio teste, então o `.env` não precisa ter um) e do
Postgres do Docker, e leva uns 30 s; não usa a internet. O banco é só o
local, e o script recusa rodar contra outro. Cria duas empresas de teste (`wga-e2e-<carimbo>` e `wga-e2e-<carimbo>-b`),
com usuários, vínculos e uma conexão Evolution cada, e apaga tudo no fim, mesmo se falhar (rodadas e itens, contatos,
vínculos de contato com pasta, pastas, conexões, vínculos de membro, usuários e empresas). Se o processo for morto no
meio (Ctrl+C, queda do Docker), sobram as empresas `wga-e2e-%` e os usuários `wga-*@test.local`: apague só esses, à
mão. Toda conexão aponta para a Evolution
falsa em loopback: o script lê cada uma de volta e confere que tem `baseUrl`, chave e instância próprias em loopback antes
de qualquer chamada (uma conexão sem `baseUrl` cairia na Evolution real do `.env`), e recusa qualquer requisição a outro
host. Os números dos testes só vão para a falsa. Roda com `tsx --tsconfig scripts/tsconfig.server.json`, como o
`check:imap`: o shim `scripts/shims/server-only.ts` deixa os módulos `server-only` carregarem fora do Next, e o tsconfig
traz o alias `@/`. A falsa serve também `connectionState` (padrão `open`) e `fetchInstances`, que o executor da rodada
usa; cada rota tem uma resposta padrão, o teste troca a que quiser (`set`) e a falsa guarda método, caminho, query e
corpo de toda chamada. Rode sempre que mexer em `src/lib/integrations/evolution-client.ts`, em
`scripts/shims/fake-evolution.ts`, em `src/lib/whatsapp/group-add/` ou em `src/lib/queries/whatsapp-group-add.ts`.

`npm run check:page-guards` ([scripts/check-page-guards.ts](../../scripts/check-page-guards.ts)) confere que toda
página de `/app` confere a própria tela antes de ler dados (o porquê está no guia 04, "Toda página confere a própria
tela"). Puro, só lê os arquivos. Para cada pasta de `src/app/[locale]/app`: se o `layout.tsx` chama
`guardArea(ctx, "x"` (ou `requireScreen(ctx, "s"`), toda página e todo layout aninhado chamam a mesma coisa; pasta
sem esse layout exige a conferência em cada página, salvo as de `NO_SCREEN` (Loja, "Meus itens", Configurações, com
o motivo). Antes da guarda, só `params`, `searchParams`, `requireOrgContext` e `getTranslations`, e nada importado da
camada de dados (queries, `prisma`, `tenantDb`, actions), nem sem `await`. Tem autoteste: uma página boa passa, e
guarda depois do `Promise.all`, consulta disparada antes da guarda, `tenantDb` antes e guarda ausente são pegos.
Roda no CI. Falhou: ponha `await guardArea(ctx, "<área>", locale)` logo depois do `requireOrgContext`.

`npm run check:devguard` cobre a trava de desenvolvimento do WhatsApp
([src/lib/whatsapp/dev-guard.ts](../../src/lib/whatsapp/dev-guard.ts)): em produção nada é segurado;
fora dela (inclusive `NODE_ENV` vazio dos scripts `tsx`), só sai mensagem para quem está em
`WHATSAPP_DEV_ALLOWED_NUMBERS`, em qualquer formato (com ou sem 55, com ou sem o 9, `@s.whatsapp.net`),
grupo só pelo JID listado, LID e destino vazio segurados, e uma Evolution em loopback (a falsa dos e2e)
liberada. Não usa banco, rede nem `.env`; todos os números do teste são inventados e não saem do processo.
**Roda também no CI** (passo "Trava de desenvolvimento do WhatsApp" do `ci.yml`), porque o `.env` local aponta
para a Evolution real e é essa trava que impede o ambiente de desenvolvimento de escrever para cliente. Rode
sempre que mexer nesse arquivo ou em [channels/evolution.ts](../../src/lib/integrations/channels/evolution.ts).
A adição a grupo e o texto do convite de [evolution-client.ts](../../src/lib/integrations/evolution-client.ts)
usam a mesma trava (a adição exige o JID do grupo e o número da pessoa; o executor a consulta antes até da
consulta do número); quem confere que eles a consultam antes de chamar a Evolution é o `check:group-add`.
O WhatsApp oficial usa `cloudSendBlocked`, do mesmo arquivo, em `postMessage`
([meta-api.ts](../../src/lib/whatsapp-cloud/meta-api.ts)) e no adaptador antigo
[channels/meta-cloud.ts](../../src/lib/integrations/channels/meta-cloud.ts): telefone em `to` precisa estar na lista, destino só por
BSUID é segurado, o recibo de leitura (sem destino) passa, e não há exceção de loopback (a Graph API é sempre a Meta
de verdade). O `check:devguard` cobre a regra; quem confere que o disparo a consulta antes de chamar a Meta é o
`check:wa-cloud:e2e`.

`npm run check:inbox-media` cobre como o envio de arquivo de Conversas informa uma falha
([scripts/check-inbox-media-send.ts](../../scripts/check-inbox-media-send.ts), contra o `sendMedia` de
[channels/evolution.ts](../../src/lib/integrations/channels/evolution.ts)). O envio aceito devolve o id. A recusa
da Evolution é uma falha comum, que pode ser repetida, com o motivo que vem em `response.message`, e não o
"Bad Request" genérico. A conexão que cai sem resposta é `uncertain` (o arquivo pode ter saído, e a tela diz para
conferir antes de tentar de novo) e deixa a linha `[evolution] sendMedia no response` no log, sem o telefone. A
Evolution é uma falsa em 127.0.0.1, liberada pela trava; não usa banco, e o `.env` só serve para o `env.ts`
carregar. Rode sempre que mexer em `channels/evolution.ts` ou em
[src/app/api/inbox/messages/media/route.ts](../../src/app/api/inbox/messages/media/route.ts). Nasceu do envio
que falhou em produção em 17/11/2026 sem deixar nenhuma linha no log.

`npm run check:safe-fetch` cobre a busca de endereços que alguém digitou
([src/lib/net/safe-fetch.ts](../../src/lib/net/safe-fetch.ts), usada pela Evolution própria de uma empresa, pelo webhook
das automações, pelo Baixador e pela prospecção) contra servidores que o script sobe em 127.0.0.1, sem banco, internet nem
`.env`: quais endereços podem ser discados (público sim; privado, link-local do metadado da nuvem, NAT64 e, fora do
permitido, loopback, não), inclusive por IP mapeado em IPv6 e pelo nome `localhost`, sem chegar a conectar; só http e
https; redirecionamento seguido à mão e conferido de novo (salto para endereço privado recusado, `allowHost` em todo salto,
303 transforma POST em GET sem corpo, credenciais não vão para outro host, redirecionamentos demais param,
`maxRedirects: 0` devolve o 3xx); nome que não existe (um host `.invalid`) chega como `host_not_found`; o prazo vale
para a chamada inteira, corpo incluído (um corpo que pinga devagar estoura), e, com `streaming: true` (os vídeos do
Baixador), só até os cabeçalhos; corpo com limite de tamanho, também depois de descompactar. Rode sempre que mexer em `src/lib/net/` ou em `src/lib/email-broadcast/smtp/address.ts`, cuja lista de
faixas proibidas ela reaproveita.

`npm run check:stale-deploy` cobre o "O sistema foi atualizado" das telas de erro
([src/lib/stale-deploy.ts](../../src/lib/stale-deploy.ts)), sem banco, rede nem `.env`
([scripts/check-stale-deploy.ts](../../scripts/check-stale-deploy.ts)). A aba aberta durante um deploy chama uma Server
Action que não existe mais ou pede um arquivo de JavaScript ou CSS que sumiu; o script confere que:
- a ação não reconhecida, com a classe real do Next, conta como aba antiga;
- o arquivo que sumiu conta, pelo nome `ChunkLoadError` ou pelo texto (o do webpack, que é o build de produção, e o do
  Turbopack, que é o `next dev`);
- um erro comum, o de rede, um objeto parecido, um texto e o vazio não contam;
- o código (`digest`) mostrado na tela é só texto não vazio;
- os textos das telas existem nos dois catálogos.

Cada ramo foi conferido com uma mutação que o quebra (sem a ação, sem o nome, sem o texto, sem a conferência de `Error`,
o código vazio aceito, o código de qualquer tipo). Rode sempre que mexer em `src/lib/stale-deploy.ts`, nas telas de
erro ou num `catch` que o use.

`npm run check:upload-guards` cobre as travas em volta de arquivo e corpo recebidos, todas funções puras, sem
banco, rede nem `.env`
([scripts/check-upload-guards.ts](../../scripts/check-upload-guards.ts)): o tipo com que um arquivo gravado é
servido ([src/lib/storage/content-type.ts](../../src/lib/storage/content-type.ts); HTML, XHTML, SVG, XML e `*+xml`,
script, XSL e multipart viram download, com qualquer maiúscula e parâmetro, e mídia, PDF e os tipos do Office
continuam como vieram); a recusa de upload pelo tamanho declarado
([src/lib/http/upload-size.ts](../../src/lib/http/upload-size.ts)); a leitura do corpo com teto do webhook da Meta
([src/lib/http/body.ts](../../src/lib/http/body.ts)), também sem `Content-Length`; e o caminho da mídia local
([src/lib/storage/local-path.ts](../../src/lib/storage/local-path.ts)): outra empresa é 403, e `..`, `.`, pedaço vazio
ou com barra não saem da pasta da empresa. Rode sempre que mexer nesses arquivos.

`npm run check:private-files` cobre os cabeçalhos e a leitura de endereço antigo dos arquivos privados
([src/lib/storage/file-headers.ts](../../src/lib/storage/file-headers.ts), em
[scripts/check-private-files.ts](../../scripts/check-private-files.ts)), funções puras, sem banco, rede nem `.env`.
`inline` só para PDF e os quatro tipos de imagem, e só quando a rota pede; tipo que o navegador abriria como página
vira download; `nosniff`, `no-store`, `no-referrer`; `default-src 'none'; sandbox` em tudo, menos no PDF aberto na
aba, que leva só `frame-ancestors 'self'`; nome com acento e aspas no `Content-Disposition`. E a leitura do caminho
de uma URL pública antiga para o comando de mudança: só a origem exata do próprio projeto Supabase e o
`/api/media/`, nunca outro projeto com o mesmo formato, e nunca com `%`, `?`, `#`, `\`, `..`, `.` ou pedaço vazio.
E quais respostas do Supabase Storage contam como "o arquivo não existe" (`isMissingObjectAnswer`): só o objeto ausente; um bucket ausente ou renomeado, ou qualquer outra resposta, é erro, para o envio de e-mail não cair em silêncio na cópia pública. Rode sempre que mexer nesse arquivo ou em [src/lib/storage/serve.ts](../../src/lib/storage/serve.ts).

`npm run check:obras` cobre as partes puras do módulo Obras ([scripts/check-obras.ts](../../scripts/check-obras.ts)), sem
banco, rede nem `.env`: o dia e o ano em America/Sao_Paulo (às 22h de Brasília, o UTC já é o dia seguinte), o valor
gravado numa coluna `@db.Date` (meia-noite UTC do dia) e a exibição sem pular um dia, os dias decorridos, o código
"0001/26" (o maior do ano + 1), a validação do formulário da obra e a vitrine de módulos: módulo em prévia só para as
empresas liberadas e nunca dentro de um pacote (o "Completo" soma só os módulos prontos). Do RDO: os movimentos
permitidos e quem faz cada um, a data futura recusada no dia de Brasília (o caso das 22h) e a validação (função ×
quantidade, nunca um CPF; os limites de linhas). Das fotos do RDO: o tipo pelos bytes iniciais (JPEG, PNG e WebP; GIF,
HTML, WAV e assinatura cortada recusados), o tamanho na redução no aparelho (lado maior 1600 px, sem ampliar), a data
do aparelho (só entre 2000 e amanhã) e o início do mês de Brasília (03:00 UTC do dia 1; às 23h30 de 30/11 em Brasília
ainda é novembro), que o limite do mês usa. Das ocorrências: a validação (cada impacto, em dias ou em custo, só com a
sua chave ligada). Da linha do tempo: a junção das fontes do mais novo para o mais velho, o cursor da página e o empate
na virada, que entra inteiro na página. Do mapa: quando a obra é geocodificada (endereço suficiente e mudado, sem
diferenciar maiúscula nem espaço), as URLs da BrasilAPI e do Nominatim (só rua, número, cidade e UF, nunca nome), a
leitura das respostas (só ponto dentro do Brasil; vazio não vira 0,0) e os links do OpenStreetMap. Do PDF do período:
o período (dias reais, até 31, o padrão é o mês de Brasília até hoje, inclusive às 23h do dia 30) e os documentos (a
capa, uma folha por RDO na ordem, o escape, as fotos só com `fotos=1`, e o PDF de um RDO com uma folha só e a seção
de fotos). Do cronograma: o código pela ordem entre irmãos (nunca pela posição gravada), o desempate (posição,
criação, id), os valores dos grupos, a situação, ciclo e órfão, os dias com as duas pontas e a faixa de 2000 a 2100, e
para onde um item pode ir (nunca para dentro de si mesmo nem passando de 4 níveis). Da planilha do cronograma:
cabeçalhos e sinônimos, o código pelo número e a renumeração, as datas (texto, serial do Excel, nunca ano de 2 dígitos,
nunca o `cell.text`), os valores em reais (o 0 é sem valor), os erros por linha, a projeção nas cinco colunas (o
parse dela é igual ao do original, numa planilha de 40 colunas), a célula de mais de 500 caracteres (cortada na
leitura, e a projeção cabe no limite do servidor) e a leitura de um .xlsx de verdade, gerado na hora. Do avanço
([src/lib/obras/progress.ts](../../src/lib/obras/progress.ts)): o % oficial (o RDO aprovado de dia mais recente; o
rascunho nunca conta; o reaberto sai na hora), o aguardando aprovação, o anterior de um RDO, os pesos (pelo valor só
se todas têm; senão pela duração), o % do grupo (para baixo; 100 só com todas), a situação, a linha inválida, a
escolha no RDO, a validação das linhas e a seção nos PDFs. Da curva S
([src/lib/obras/scurve.ts](../../src/lib/obras/scurve.ts)): a fração planejada, o eixo (semana, mês e o teto de 20
anos), o histórico do aprovado (o enviado nunca conta; o do próprio dia conta), os pontos depois de hoje sem
realizado, a curva financeira (o medido pelo valor, nunca pelo peso), o pago (o último ponto soma todos), o "hoje" da
obra encerrada (nunca depois de hoje) e a curva sem R$. Do dia de calendário (`calendarDay`, e o `paymentDay`, que é
o mesmo): meia-noite UTC é a data gravada; qualquer outro instante, o dia de Brasília. O `formatCalendarDay` escreve o
mesmo texto com o processo em Brasília e em UTC (o teste troca o fuso de verdade e confere a troca), e o `addDays`
atravessa o 29/02, o mês e o ano. Dos números do Geral: previsto × realizado, as atrasadas e a
programação da semana (a faixa que cruza a semana, nas duas pontas). Da aprovação de compra
([src/lib/supplies/approval.ts](../../src/lib/supplies/approval.ts)): sem configuração (OWNER/ADMIN, de uma vez);
o gestor até o limite, no limite exato e acima dele, comparando em centavos; a diretoria pelos dois pendentes; o
dono sempre; quem saiu ou perdeu a tela; o status de origem errado; quem recebe o aviso; a validação da política; e
que a lista de status bate com o enum do banco. Da solicitação de compra
([src/lib/supplies/purchase-request.ts](../../src/lib/supplies/purchase-request.ts)): a situação pelas linhas
compradas, o que cada situação permite (editar, cancelar, recusar, encerrar, gerar), o vínculo que a compra editada
carrega (pelo `id` da linha, nunca pela posição, e uma linha pedida numa compra só), o texto da linha de compra com a
unidade, a validação (quantidade com vírgula e até 3 casas, de 1 a 50 linhas, o motivo de 3 a 1000) e o código pelo
maior do ano + 1 (o número apagado não volta), que vale para obra, solicitação e compra. Do histórico de preços
([src/lib/supplies/price-history.ts](../../src/lib/supplies/price-history.ts)): os status que entram, o filtro (o
item, o preço acima de 0, a empresa na linha e na compra, o período em dias de Brasília com o último dia incluído, o
fornecedor), a ordem (a aprovação mais recente primeiro), o período da tela e o resumo. Do custo da obra (etapa 4):
as compras que se cancelam (as abertas menos `PARTIAL`), o encerrar com o recebido
([src/lib/supplies/close-partial.ts](../../src/lib/supplies/close-partial.ts)): as linhas que saem, as que ficam e o
total em centavos, e o que a gravação faz com a atividade da compra e do lançamento (`activityStep`, em
[src/lib/obras/cost-activity.ts](../../src/lib/obras/cost-activity.ts)). E as contas do custo
([src/lib/obras/cost.ts](../../src/lib/obras/cost.ts)): os status que comprometem, cada real uma vez (antes e depois
de lançar), "Sem atividade" (o id que não é do cronograma inclusive), a soma dos grupos, os centavos, o saldo negativo
e o % sem previsto. Das datas de Brasília que o CRM e o Financeiro usam (`src/lib/obras/dates.ts`): o mês de colunas de
"dia" (`monthDayBounds`, dezembro virando janeiro), a faixa de dias do calendário como instantes (`brasiliaDayRange`, de
03:00Z ao último milissegundo do dia; dia inexistente ignorado) e o começo do período das listas (`periodStart`: às
22:00 de 30/11 em Brasília, "hoje" ainda é 30/11 e "este mês" ainda é novembro). O script roda com `TZ=UTC`, como o
servidor e o CI: numa máquina em Brasília, um ajudante que voltasse à meia-noite do servidor (`setHours(0, 0, 0, 0)`)
passaria despercebido.
Rode sempre que mexer em `src/lib/obras/`, `src/lib/supplies/approval.ts`, `src/lib/supplies/purchase-status.ts`,
`src/lib/supplies/purchase-request.ts`, `src/lib/supplies/price-history.ts`, `src/lib/supplies/close-partial.ts`,
`src/lib/validations/purchase-approval.ts`,
`src/lib/validations/purchase-request.ts`, `src/lib/validations/occurrence.ts`, `src/lib/validations/obra.ts`,
`src/lib/validations/rdo.ts`, `src/lib/validations/obra-activity.ts` ou no registro de módulos. Roda também no CI.

`npm run check:obras-geo` cobre a geocodificação de verdade ([src/lib/obras/geocode.ts](../../src/lib/obras/geocode.ts))
contra uma BrasilAPI e um Nominatim falsos em 127.0.0.1: a BrasilAPI primeiro, o Nominatim só quando ela não acha
(sem coordenadas, 404 ou ponto fora do Brasil), o limitador consultado antes do Nominatim (recusado ou sem Redis =
nenhuma busca), resposta vazia, erro 500 ou demora sem derrubar nada (desiste no prazo), nenhum pedido quando não há o
que buscar, e o `User-Agent` do app nas duas. Não usa banco, rede de fora nem `.env`: a configuração é falsa e sem as
chaves da Upstash. Rode junto com o `check:obras` ao mexer em `src/lib/obras/geo.ts` ou `geocode.ts`. Roda também
no CI.

`npm run check:ratelimit` cobre o limitador de tentativas ([src/lib/ratelimit.ts](../../src/lib/ratelimit.ts))
contra um Redis falso da Upstash em 127.0.0.1 (o protocolo REST, inclusive o `/pipeline` que o cliente usa
sozinho). Dentro do limite passa, acima bloqueia, cada identificador tem a própria contagem, e o Redis só vê o
HMAC do identificador com chave do servidor (`rateLimitKey`), nunca o e-mail nem um sha256 que se recalcule. O mais
importante: Redis que recusa o token, responde 500, não responde em `RATE_LIMIT_TIMEOUT_MS` (2 s) ou está fora
do ar **deixa passar** (fail-open) em vez de derrubar o login. O limitador que fecha (`makeStrictRateLimiter`, só
para chamar terceiro, como o Nominatim do mapa da obra) faz o contrário nos mesmos casos: recusa, e sem Redis nem
existe. O aviso `[ratelimit]` sai no máximo uma vez por
minuto por prefixo e nunca com o e-mail, que a Upstash põe na mensagem de erro (`command was: [...]`). Não usa
banco, rede de fora nem `.env`: as variáveis obrigatórias ganham valores falsos só para o `env.ts` carregar.
Desde 30/11/2026 confere também o IP em que os limites por visitante contam
([src/lib/client-ip.ts](../../src/lib/client-ip.ts)): `X-Real-IP`, senão a **última** entrada do
`X-Forwarded-For` (a primeira é escrita pelo cliente), só IP válido, e IPv6 agrupado pela rede /64.
Rode sempre que mexer nesses arquivos ou ao atualizar `@upstash/redis` ou `@upstash/ratelimit`. Para ligar o
Redis em produção, ver o README §8 ("Limites de tentativas"). Roda também no CI.

`npm run check:mcp` cobre as regras puras do servidor MCP de leitura
([src/lib/mcp/core.ts](../../src/lib/mcp/core.ts): comparação da chave com espaço ou quebra de linha
colados, datas `AAAA-MM-DD` como dias UTC com o fim inclusivo, período invertido ou longo demais,
limite de 50 a 200 itens por página, a linha única "Folha de pagamento" do resumo financeiro e a
varredura que acha campo sensível na resposta). Ele também falha se algum arquivo de `src/lib/mcp/` ou
`src/lib/queries/mcp/` chamar escrita do Prisma ou SQL cru: o MCP é só leitura. Não usa banco nem rede.
Rode sempre que mexer nessas duas pastas.

`npm run check:mcp:e2e` testa o servidor MCP de ponta a ponta contra o `next dev` em :3000
([scripts/check-mcp-e2e.ts](../../scripts/check-mcp-e2e.ts)): 404 sem chave ou com chave errada, 405
no GET, o cliente oficial do MCP conectando pela chave no caminho e no header, a lista exata de
ferramentas (todas marcadas como só leitura), as asserções de cada módulo e, por último, a varredura:
toda ferramenta com `organizationId` é chamada para a organização de teste A, que tem um texto-sentinela
plantado em cada campo sensível, e para a B, vazia — nada sensível, nada da outra organização e nenhum
erro na organização vazia. Precisa do Postgres
do Docker, do `next dev` no ar e de `MCP_API_KEY` no `.env` (a mesma que o servidor lê). Cria duas
organizações de teste e apaga tudo o que criou, mesmo quando falha; erros nunca mostram a chave. Se o
`next dev` com Turbopack responder 404 em todas as rotas de API, suba com `npx next dev --webpack`.
Com o Redis configurado, duas rodadas seguidas podem bater no limite de 120 chamadas por minuto —
espere um minuto.

`npm run check:imap` testa o código de servidor da caixa de entrada por IMAP da conta SMTP
([scripts/check-email-imap.ts](../../scripts/check-email-imap.ts)) contra uma caixa descartável da
Ethereal (um servidor SMTP e IMAP de verdade, que não entrega nada para fora) e o Postgres local. Hoje
cobre as credenciais da conta (`sealSmtpSettings` → `openSmtpSettings` devolve o IMAP igual; conta
antiga, sem as chaves do IMAP, ou com chaves que não servem, abre com `imap: null` e o SMTP intacto) e a
conexão de [src/lib/email-broadcast/imap/connect.ts](../../src/lib/email-broadcast/imap/connect.ts): login
real em TLS, senha errada, certificado sempre conferido, nome que não resolve, endereço interno recusado
antes de qualquer conexão, e a porta 143 só com STARTTLS (um servidor de mentira em loopback prova que
nenhum login sai em texto puro; outros, que um servidor hostil não alcança: linha, literal e resposta têm
teto (por resposta; o teto do pedido inteiro é do `inbox.ts`, mais abaixo), não há `COMPRESS=DEFLATE`, e o
texto de falha é cortado em 400 caracteres depois de redigido).
Nenhum texto de falha leva a senha. Cobre também a leitura da caixa de
[src/lib/email-broadcast/imap/inbox.ts](../../src/lib/email-broadcast/imap/inbox.ts): dois e-mails reais
entram pelo SMTP da própria Ethereal (um texto em ISO-8859-1 e um HTML com imagem `cid:` e `tabela.pdf`) e o
script confere a lista (mais recente primeiro, não lidas, anexo, no máximo 50 e a contagem de todas), o
filtro e a busca (acento, aspas, barra invertida, quebra de linha), abrir (corpo com a imagem embutida,
marcado como lido na mesma resposta e no servidor, sem marcar os outros), o anexo (os mesmos bytes; fora da
lista do e-mail é "não encontrado"), a UIDVALIDITY trocada, o limite de tamanho (a mensagem acima dele só
mostra cabeçalhos e um aviso), uma mensagem que o parser recusa, outra empresa, conta sem IMAP, desconectada
ou com credencial que não abre, senha recusada (`reconnect`, e a conta fica `NEEDS_RECONNECT`: o pedido
seguinte responde `reconnect` sem abrir conexão nenhuma; um login recusado com `[UNAVAILABLE]`, `[LIMIT]` ou
`[INUSE]` é `temporary` e deixa a conta como está) e servidor fora do ar (`temporary`, sem a senha no log e com a
conta intacta). Servidores de mentira em loopback provam o que o imapflow esconde, porque ele responde
`false`, `undefined` ou `[]` quando a conexão cai, sem erro. O `inbox.ts` roda de verdade contra eles
(`openImap` recusa loopback de propósito, então o check troca o `imapRequest` que o `inbox.ts` exporta, o mesmo
que baixa o teto de tempo e de bytes para caberem em frações de segundo): busca recusada é `not_found`;
`listImapInboxFrom` (os e-mails de um remetente, na ficha do contato) pede `FROM`, fica só com o remetente
exato (o `FROM` do servidor casa parte do endereço), vem do mais novo, respeita o limite e não marca nada
como lido; lista,
contagem ou STATUS recusados, conexão perdida ou cortada no meio do pedido (no STATUS, na busca, na lista, ao
abrir, entre o tamanho e o arquivo de um download, antes da marca de lido) e estouro do tempo são `temporary`,
nunca uma caixa vazia, um 404 ou um zero; um servidor que despeja linhas que ninguém pediu é cortado depois de
poucas, e o pedido que passa do teto de bytes também; linhas de e-mails que ninguém pediu, partidas em duas ou
repetidas não viram e-mail em branco nem em dobro; a linha guarda só o que a lista pediu (um literal pendurado
nela, de 16 MB na vida real, não fica na memória); e o e-mail com a estrutura mais funda do que o imapflow lê
(ele larga o e-mail sem avisar) não some da lista, e a segunda consulta recusada só tira esse e-mail da
página. Cobre também a resposta (`replyToImapMessage`, `smtp/send.ts`): `sendSmtpMail` continua entregando e
`sendSmtpMime` recusa servidor interno e senha errada sem repetir a senha; responder ao M1 sai pelo SMTP da
Ethereal na mesma conversa (`In-Reply-To`, `References`, `Re:`), grava a cópia na pasta `\Sent` e deixa só o M1
`\Answered`; Reply-To, assunto numa linha só e cadeia de `References` cortada; remetente sem endereço simples
(inclusive um que fecharia o `RCPT TO`) não recebe nada; e, contra o servidor de mentira
(`scripts/shims/fake-imap.ts`, que agora também aceita `APPEND` e `LIST` com pastas), que o envio recusado é
`temporary`, o que pode ter saído é `uncertain` (sem cópia, sem marca, sem segundo pedido) e que, depois de
enviada, nada do IMAP (pasta sem marca, cópia recusada, conexão caída, UIDVALIDITY trocada, outra conta) a
transforma em falha nem a envia duas vezes. O vigia do pedido que falha corta o pedido como `temporary` em vez de
virar exceção solta no processo; `openImap` aceita o tempo máximo de abertura como argumento, e o pedido que guarda a
cópia depois do envio tem limites só dele (10 s para abrir e 10 s de trabalho, `imapRequest.postSendOpenMs` e
`postSendBudgetMs`, em vez dos 30 s e 60 s dos outros pedidos): uma caixa muda nele custa só a cópia (`savedToSent`
falso), sem esperar esses outros limites, e a resposta sai uma vez só.
Precisa de **internet** (a API da Ethereal e o IMAP dela, porta 993), do
Postgres do Docker e de um `.env` válido, e **recusa rodar** se o `DATABASE_URL` não for local. Cada pedido à
caixa é uma conexão nova (uma dúzia de idas e vindas): com a rede daqui o script leva uns 3 minutos (a
Ethereal fica longe), e a linha de cada check lento mostra o tempo dele. Cria uma organização `IMAP-E2E-<carimbo>` (e outra, para
provar o isolamento) e apaga o que criou, mesmo quando falha; **se você matar o script no meio** (Ctrl+C,
tempo esgotado), o que ele criou fica no banco e é preciso apagar a mão (`organizations` com nome
`IMAP-E2E-%` e as linhas de `email_sender_accounts` delas). A caixa da Ethereal não tem como ser apagada
(expira sozinha) e a senha dela nunca vai para a saída. Roda com
`tsx --tsconfig scripts/tsconfig.server.json`: o shim `scripts/shims/server-only.ts` deixa os módulos
`server-only` carregarem fora do Next, e o tsconfig traz o alias `@/` e o `env.ts`. A rede instável derruba a
criação da conta na Ethereal de vez em quando: o script tenta 3 vezes antes de desistir; se o erro for de
rede, rode de novo (os pedidos à caixa que devem ter resposta de verdade repetem até 2 vezes se vier
`temporary`). Rode sempre que mexer em `src/lib/email-broadcast/imap/` ou em
`src/lib/email-broadcast/smtp/credentials.ts` ou `smtp/send.ts`.

`npm run check:folders:db` testa no Postgres local o que só ele prova sobre contato em várias pastas
([scripts/check-contact-folders-db.ts](../../scripts/check-contact-folders-db.ts)). Hoje cobre:
- o gatilho `contacts_folder_link_sync` da fase 1 (migration `20261029120000_contact_folder_links`): contato
  inserido com `folderId` ganha o vínculo, mudar o `folderId` move o vínculo, um vínculo extra sobrevive à
  mudança, `folderId` nulo tira só o vínculo legado, e apagar a pasta não apaga o contato;
- o quadro (contato em duas pastas aparece nas duas; sem vínculo, em "Sem pasta"; vínculo para contato de
  outra empresa nunca aparece) e o `getContact` com as pastas;
- mover, adicionar e tirar da pasta, inclusive com pasta ou contato de outra empresa e com a origem do mover
  faltando (é recusada e não apaga nada);
- os filtros por pasta do e-mail em massa e da campanha, e a mesclagem de duplicados;
- a importação do WhatsApp (o único `createManyAndReturn` de `src/`): contato e vínculo saem com a empresa.

Contatos e `folderId` entram por SQL cru, para o script sobreviver à renomeação do campo; o `makeContact`
põe o contato na pasta pela coluna legada e o gatilho, e a fase 2 precisa trocar isso por `addLink`
([README §10](../../README.md#10-pendências--próximos-passos), item 5). Cria duas empresas `FOLDERS-DB-A/B-<carimbo>` e apaga o que criou
(contatos, pastas, empresas; os vínculos saem junto, em cascata), mesmo quando falha; se você matar o script no meio, apague a mão as
organizações cujo `slug` começa com `folders-db-` (o LIKE diferencia maiúsculas de minúsculas). Precisa do Postgres do Docker e de um `.env` válido. Rode sempre que mexer em
`ContactFolderLink`, nas ações de pasta de contato ou em `src/lib/crm/whatsapp-import-contacts.ts`.

`npm run check:merge:db` testa no Postgres local a mesclagem da janela "Mesclar duplicados"
(`mergeContactRecords` e `mergeCompanyRecords`, em [src/lib/crm/merge-records.ts](../../src/lib/crm/merge-records.ts)),
passando pelo `tenantDb` como a ação faz e conferindo o resultado com o client cru. O script
[scripts/check-merge-db.ts](../../scripts/check-merge-db.ts) cobre:
- o descadastro (LGPD) de qualquer um dos repetidos continua no contato que fica;
- a conversa do WhatsApp oficial e a tarefa passam para o contato que fica;
- o contato, o chamado, o equipamento de cliente, o lead importado e os favoritos passam para a empresa que fica;
- dois repetidos na mesma campanha deixam um destinatário só, e cada usuário fica com um favorito só (antes, isso derrubava a mesclagem);
- os campos vazios do que fica são preenchidos pelos repetidos, e as etiquetas somam;
- um id de outra empresa é ignorado e não é tocado, e um principal de outra empresa é recusado.

Cria duas empresas `MERGE-DB-A/B-<carimbo>` e dois usuários `merge-db-*@test.local` e apaga tudo o que criou, mesmo quando falha. Se
você matar o script no meio, apague à mão as organizações cujo `slug` começa com `merge-db-` e os usuários cujo e-mail começa com
`merge-db-`. Precisa do Postgres do Docker e de um `.env` válido. Rode sempre que mexer na mesclagem. **Tabela nova com `contactId`
ou `companyId` entra no `merge-records.ts` e ganha um caso aqui**; senão, a mesclagem a deixa apontando para um registro apagado,
porque nenhuma chave estrangeira impede a exclusão.

`npm run check:stages:db` testa no Postgres local a ordem dos estágios de um funil
([src/lib/crm/stages.ts](../../src/lib/crm/stages.ts), guia 03). O script
[scripts/check-stages-db.ts](../../scripts/check-stages-db.ts) cobre:
- o estágio criado depois de apagar um do meio nasce com o maior + 1, sem repetir a ordem;
- mover num funil com ordens repetidas troca com o vizinho que aparece na tela e deixa 0..n-1, para baixo e para cima;
- os gêmeos aparecem pela criação, seja qual for a ordem em que estão gravados;
- na ponta, nada se move;
- o funil criado depois de apagar um nasce com o maior + 1;
- um estágio ou funil de outra empresa nunca é tocado.

Cada caso foi conferido com uma mutação que o quebra: o `count` no lugar do maior + 1 (estágio e funil), sem a renumeração
e sem o desempate. Cria duas empresas `STAGES-DB-A/B-<carimbo>` e as apaga com tudo o que têm, mesmo quando falha; se você
matar o script no meio, apague à mão as organizações cujo `slug` começa com `stages-db-` (antes, os estágios e os funis
delas). Roda só na sua máquina, não no CI. Rode sempre que mexer na ordem dos estágios ou dos funis.

`npm run check:dashboard-funnel:db` testa no Postgres local o Painel por funil (`/app`, guia 03). O script
[scripts/check-dashboard-funnel-db.ts](../../scripts/check-dashboard-funnel-db.ts) cobre:
- os cartões de cada funil e o "Geral" como a soma, com a previsão pelo % de cada estágio, e as barras (em "Geral",
  uma por funil);
- a venda ganha no mês passado e editada hoje fica fora dos ganhos do período, do ranking e deste mês da tendência,
  e a sem `closedAt` conta pelo `updatedAt`;
- a pizza em "Geral" separa o "Novo" de dois funis ("Funil · Novo") e, com um funil, mostra só os estágios dele, cada
  um com a cor da sua ordem; com mais de 7 fatias, ficam as 7 maiores e "Outros" com a soma;
- o funil só é aceito entre os da empresa: id de outra empresa, "all" e lixo viram "Geral";
- o relatório, os produtos e as cidades seguem o funil, e o relatório nunca filtra por um id que não achou;
- as metas contam pelo `closedIn`, somando todos os funis;
- todas as etapas com abertas em 0% marcam a previsão como "não configurada";
- o mês é o de Brasília: uma venda às 23:30 do último dia (já o mês seguinte em UTC) conta no mês dela na tendência,
  nas metas e no período ("Este mês" e "Este ano");
- um período personalizado conta o dia "até" inteiro, em Brasília: 23:30 entra e 00:00 do dia seguinte fica fora, nos
  cartões, no relatório, no ranking, nos "mais orçados" e nas cidades;
- a lista Fechadas conta o mesmo que o cartão "Ganhos no período" (quantidade e valor), com funil e em "Geral"; um
  funil de outra empresa é ignorado, e uma ganha de outra empresa nunca aparece;
- a lista Fechadas pagina de 50 em 50 sem repetir nem perder linhas, com 70 ganhas no mesmo instante e 15 antigas sem
  `closedAt` (sempre no fim); depois da última página, nenhuma linha e o total;
- os serviços ganhos por região (`getWonByRegion`) contam só as ganhas do período (a antiga sem `closedAt` pelo
  `updatedAt`) e do funil, somam todos os funis em "Geral", nunca mostram a cidade de outra empresa, mostram o nome de
  um serviço inativo e, no período personalizado, contam o dia "até" inteiro.

O script roda com `TZ=UTC`, como o servidor de produção: numa máquina no horário de Brasília, um `new Date(ano, mês, 1)`
no lugar do mês de Brasília passaria despercebido. Cada caso foi conferido com uma mutação que o quebra: os cartões sem
o funil, a volta para o `updatedAt`, o resolve aceitando o id cru, a pizza juntando pelo nome, o relatório filtrando
pelo id sem conferir, sem o "Outros", a previsão nunca "não configurada", os produtos sem o funil e, no mês, as metas, a
tendência, o "Este mês", o "Este ano" e o mês atual de volta ao fuso do servidor; no período personalizado, o fim do dia
sem o dia "até" inteiro e o `lt` ignorado nos ganhos (`closedInPeriod`), nos "mais orçados" e nas cidades; na lista
Fechadas (`listClosedOpportunities`), sem o `closedInPeriod`, o funil pelo id cru, sem o `nulls: "last"`, sem o
desempate pelo id, a página além do fim virando a última e o `prisma` cru no lugar do `tenantDb` (na consulta toda e só
na contagem e nas linhas); nos serviços ganhos por região (`getWonByRegion`), sem o `WON`, sem o `closedInPeriod`, sem o
funil, o `lt` ignorado, o `prisma` cru no lugar do `tenantDb` e o serviço inativo virando "Sem serviço". Cria duas
empresas `DASHBOARD-FUNNEL-A/B-<carimbo>` e dois usuários `dashboard-funnel-<carimbo>-*@example.test` e apaga tudo
(também os produtos delas), mesmo quando falha; se você matar o script no meio, apague à mão as organizações cujo `slug`
começa com `dashboard-funnel-` (antes, os dados delas) e esses usuários. Roda só na sua máquina, não no CI. Rode sempre
que mexer no Painel, no `closedIn`, no relatório de vendas, na lista Fechadas ou nos serviços ganhos por região.

`npm run check:painel` testa sem banco as partes puras do pacote do Painel
([scripts/check-painel.ts](../../scripts/check-painel.ts)):
- o fim do dia de Brasília (`brasiliaDayEnd`, 00:00 do dia seguinte, exclusivo);
- o intervalo de/até (`brasiliaDayInterval`), que é nulo se faltar um lado, se a data não existir ou se `from > to`;
- a saída do `brasiliaDayRange`, a mesma de antes;
- os botões fixos;
- a precedência da URL: `from/to` vencem o `period`, e um par inválido cai no padrão da tela, nunca no `period`;
- de quem é o Valor da oportunidade (`valueFromProduct`): vazio é preenchido; o preenchido pelo produto troca ou limpa;
  o digitado nunca muda; um valor salvo maior que 0 é da pessoa;
- a Cidade/UF da empresa cliente (`companyCity`); o rótulo da mesma cidade digitada de jeitos diferentes
  (`betterCityLabel`, o de maiúscula);
- o agrupamento dos serviços ganhos por região (`rankWonByRegion`): as 6 cidades de maior valor, 3 serviços em cada,
  "Sem serviço" entre eles pelo valor, "Sem cidade" à parte mesmo quando é a maior, os centavos e os empates (mais
  vendas primeiro, depois a chave);
- a página da URL (`parsePage`: texto, 0, negativo, fração e repetido viram 1) e o endereço da lista Fechadas
  (`closedListHref`: mantém situação, período e funil; nunca leva a página 1).

Roda com `TZ=UTC` e também no CI. Cada caso foi conferido com uma mutação que o quebra: o intervalo sem o `from > to`, o
fim do dia sem as 24 horas, o `brasiliaDayRange` sem o − 1 ms, o `period` vencendo o `from/to`, o par inválido caindo no
`period`, o Valor do produto que não troca de preço, o digitado sem proteção, o `parsePage` aceitando qualquer número, o
`closedListHref` levando a página 1 e a UF sem maiúsculas; nos serviços por região, sem o corte nas 6 cidades e nos 3
serviços, "Sem cidade" entrando como cidade, os serviços pela quantidade, a cidade pelo rótulo, o `betterCityLabel`
sempre com o primeiro, sem o `cents` na cidade, nos serviços e no "Sem cidade", e sem cada desempate (a quantidade e a
chave). Rode sempre que mexer em `dates.ts`, no período do Painel, no Valor dos formulários da oportunidade, na lista
Fechadas ou nos serviços ganhos por região.

`npm run check:orcamentos` testa sem banco a leitura do arquivo do SINAPI, as regras e o cálculo do orçamento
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
  repetido, estados em outra ordem e aba de outro mês; o cursor e o erro de ida e volta pelo JSON;
- o orçamento: o código (4 dígitos e o ano), o cabeçalho (BDI de 0 a 100 e impostos de 0 a 50, com até duas casas; o
  título, o cliente e o vínculo com o CRM), os nós (a quantidade e o teto dela, o item livre, os nomes e os códigos), o
  termo da busca (sem acento, minúsculo, até 100 caracteres e 6 palavras), a montagem que abre com as etapas recolhidas
  acima de 500 linhas, a lista de insumos na tela (as 200 primeiras e todo ajustado, ou todas a pedido), a quantidade da
  lista na tela (até 4 casas, ou 4 algarismos significativos abaixo de 1), o preço ajustado (maior que 0, 2 casas, o
  teto), os bloqueios da aprovação (nenhum serviço, sem custo, não encontrado, item livre a 0 e a etapa vazia, com a
  primeira pela ordem da árvore), o `?versao=N` e a troca de mês (o que muda no catálogo, com o nome e a unidade do mês
  novo ou o "não encontrado"; os ajustes mantidos e os apagados; o aviso, com os códigos sem repetição); a numeração e
  as linhas da proposta gerada (os três níveis, o "vb", o caminho, o centavo, o `too_large` e as etapas da IA, 7d); o
  cronograma que a versão aprovada vira (os níveis, o corte, o nome em 160, o centavo e o `too_large`, 7e);
- o motor do cálculo (`src/lib/budget/engine.ts`): a receita explodida em três níveis sem arredondar, a composição
  publicada mais os insumos ajustados (60 dígitos guardam o centavo), o "sem custo" pela receita, o custo do insumo,
  a linha ao centavo, o `too_large` e a soma pelos custos guardados; quem um ajuste de insumo toca (a receita que o
  tem, em qualquer nível, ou a que não explode) e a lista de insumos (`src/lib/budget/inputs.ts`: as receitas
  explodidas e os insumos diretos somados, os sem preço primeiro, depois por valor e pelo código, e o ajustado sem
  uso).

Roda no CI. Cada caso foi conferido com uma mutação que o quebra: sem a reordenação (falha pela armadilha), sem a guarda
(a gravação lenta falha com `missing_sheet`), as colunas dos estados por posição fixa, sem os códigos gravados na
própria fatia, o custo vazio aceito, o cursor sem a receita, a flag 3 aceita, sem a conferência do nome local, sem a
ordem das abas, o mês da aba sem comparar ao do cursor e a coluna de estado conferida na aba de outro regime; as do
orçamento estão nos planos do 7c-1, do 7c-2, do 7c-3a, do 7c-3b-1, do 7d e do 7e. **Depende de comportamento interno do exceljs 4.4.0
e do unzipper 0.10.14** (o comentário de `src/lib/sinapi/zip-order.ts`): numa troca de versão, é este check que avisa.
Rode sempre que mexer em `src/lib/sinapi/`, em `src/lib/budget/` ou no xlsx sintético. Para testar na tela, `npx
--no-install tsx --tsconfig scripts/tsconfig.server.json scripts/sinapi-fixture.ts <arquivo.xlsx>` grava o mesmo
sintético fora do repositório (ele recusa um caminho dentro).

`npm run check:contratos` testa sem banco as regras do contrato do cliente da obra (`src/lib/obras/contract-rules.ts`,
etapa 5 de Obras): os centavos exatos, o "Dividir em N" (a sobra na última parcela; a data no último dia do mês quando
ele não tem o dia da primeira), a conferência da entrada (os tetos, o teto do contrato por data, a ordem das datas e a
soma das parcelas ao centavo), o zod (só "por data" no 8a) e a decisão da trava no Financeiro (o que a conta do contrato
pode mudar). Roda no CI. Quando falha, a mensagem diz qual regra (P1–P8) e com quais números.

`npm run check:datas-brasilia:db` testa no Postgres local o dia e o mês de Brasília no CRM e no Financeiro
([scripts/check-datas-brasilia-db.ts](../../scripts/check-datas-brasilia-db.ts)). Às 22:00 de 30/11 em Brasília (já
01/12 em UTC), o "este mês" do resumo do Financeiro ainda é novembro, a janela do fluxo de caixa ainda termina em
novembro, e o DRE de novembro pega o lançamento com vencimento em 30/11 e não o de 01/12. Uma guarda lê o quadro do CRM,
a lista de propostas, o DRE e as consultas do Financeiro e exige as chamadas `brasiliaDayRange(`, `periodStart(`,
`brasiliaMonth(` e `monthDayBounds(`, sem nenhum `new Date(ano, mês, 1)`, `setHours(0` ou dia lido sem fuso. A guarda
também lê a lista de lançamentos do Financeiro (`src/components/finance/entries-table.tsx`), que roda no navegador: o
vencimento é um dia guardado como meia-noite UTC, então ela exige o `formatDay(` (lido em UTC) e proíbe o
`toLocaleDateString(`, que no fuso de Brasília mostrava o dia anterior (a proibição vale só nesse arquivo, pelo campo
`forbid` do item: o DRE usa `toLocaleDateString` com `timeZone: "UTC"`). Roda com
`TZ=UTC`, como o servidor. Cada parte foi conferida com uma mutação: o resumo e o fluxo de caixa pelo mês do servidor (o
caso do banco pega), o DRE, o quadro e as propostas de volta ao relógio do servidor (a guarda pega), a lista do
Financeiro de volta ao `toLocaleDateString` sem fuso (a guarda pega) e, de controle, o
resumo sem o `TZ=UTC`, que passa numa máquina em Brasília.

A mesma guarda cobre as outras telas que mostram um dia guardado e o que cria esses dias (2º PR das datas):
- telas: férias e documentos do RH, manutenção, pedidos de compra e equipamentos de clientes, a lista da Equipe e
  a página da oportunidade mostram o dia com `formatDay(` ou `formatCalendarDay(` (de `src/lib/obras/dates.ts`),
  nunca com `toLocaleDateString(` ou `new Intl.DateTimeFormat(` no fuso do navegador;
- "hoje": os formulários de manutenção, de equipamento e de lançamento usam `brasiliaDay(`, nunca o dia UTC de
  `toISOString().slice(0, 10)`, que vira amanhã das 21h às 24h; o formulário de edição do lançamento mostra a
  data de pagamento com `paymentDay(`;
- criadores: a compra enviada ao Financeiro, o Copiloto e as automações gravam o vencimento e a previsão de
  fechamento como dia de Brasília (`brasiliaDay(` e `addDays(`), nunca `new Date(Date.now() + …)`; o prazo de
  tarefa continua com hora e não entra na proibição; as parcelas do lançamento calculam o mês em UTC (proibido
  `due.getFullYear()`).

Cada item proíbe só o que vale para ele (o campo `forbid`). Antes de entrar, a guarda foi rodada contra o código
anterior e pegou todos os itens. Quatro mutações conferiram também o fluxo (a guarda pega cada uma):
- a lista de férias de volta ao `fmtDate` com `toLocaleDateString`;
- o "Hoje" da `entry-form` de volta ao `toISOString`;
- o `settledAt: dateStr(…)` no formulário de edição;
- o `?? new Date()` no envio da compra.

Cria a empresa `DATAS-BR-<carimbo>` e a apaga mesmo quando falha. Se você matar o script no meio, apague à mão a
organização cujo `slug` começa com `datas-br-` (antes, os lançamentos dela). Roda só na sua máquina, não no CI.
Rode sempre que mexer num período do CRM, num mês do Financeiro, nas datas da lista de lançamentos ou numa tela,
formulário ou criador de dia guardado da lista acima.

`npm run check:orcamentos:db` testa no Postgres local a importação do SINAPI em fatias e o orçamento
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
- o estado do painel de envio e a última escolha (duas gravações ao mesmo tempo, uma linha só);
- o orçamento: a tabela em uso que não se apaga; a numeração (cinco ao mesmo tempo, o ano de Brasília); o cliente e a
  tabela de outra empresa recusados; o cabeçalho numa transação, com o rascunho primeiro; o padrão da empresa; as
  consultas de uma empresa sem as de outra;
- a montagem: etapas e serviços com os totais; os níveis; a versão velha (`conflict`) e a aprovada; a foto do preço;
  editar, mover e apagar; o teto de 5.000 nós e o `too_large`, desfeitos; o BDI que recalcula tudo num comando; o nó
  de outra versão ou empresa recusado; a receita em ciclo e a composição em dois níveis; o ajuste de insumo, que
  recalcula ao centavo só as linhas que o usam (a foto das outras fica, mesmo com o preço da tabela mudado), volta ao
  preço da Caixa, dá custo à linha "sem custo" quando o preço que faltava é informado e é recusado e desfeito no
  conflito, no código fora do cadastro, na versão de outra empresa, no `too_large` e na versão aprovada; e o
  invariante: o custo guardado de cada linha é o que adicioná-la de novo daria; a lista de insumos (as receitas
  explodidas e os insumos diretos somados, os sem preço primeiro, o ajustado sem uso, a versão de outra empresa
  `null`);
- a busca: sem acento e pelo código; "sem custo" e "sem preço"; `%` e `_` literais; as 30 primeiras na ordem, com o
  preço da 30ª; a descrição que começa com a primeira palavra na frente, também dentro das 30; o código em ordem
  numérica, também na escolha das 30 (9000 antes de 10000); só o mês e a tabela da versão, e a versão de outra empresa
  dá `null`;
- as versões: a nova versão copia todas as colunas de cada linha (a lista do `information_schema`), o pai pelo mapa e os
  ajustes, numa árvore de 3 níveis; só sem rascunho; a trava (a nova versão espera e vê o outro rascunho; aprovar e
  apagar o orçamento esperam um ao outro; outra empresa nunca espera a trava); cada bloqueio da aprovação sozinho, o
  `conflict` e a versão aprovada que recusa toda gravação; apagar o rascunho (só com uma aprovada, e o `conflict`) e o
  orçamento nunca aprovado (o número do fim volta, o do meio não);
- a troca de mês: no rascunho, o nome, a unidade e o custo do mês novo, a linha que não existe "não encontrado" (fora do
  total, sem ser "sem custo"), o "sem custo" que ganha preço e o inverso, o insumo direto, o item livre intocado, os
  ajustes mantidos e os apagados, os totais pela soma das linhas e o BDI e os impostos iguais; sem rascunho, a cópia da
  aprovada, que fica intacta; a volta ao mês antigo; as recusas antes da cópia; a contagem do `writeNodeCatalog`; a
  trava; e o "não encontrado" contado à parte do "sem custo" na árvore, fora da lista de insumos e nunca tocado por um
  ajuste;
- a proposta gerada (7d): nos três níveis, em rascunho, numerada, com os elos, o cliente e as linhas ao centavo com a
  versão; o clique duplo (uma proposta só, a segunda resposta é a primeira); o rascunho recusado; o elo do CRM que sumiu
  (o aviso, e a empresa da oportunidade no lugar da apagada); o `too_large` acima do Decimal(14,2) da proposta, sem
  gravar nada; a trava do `saveProposal` (a gerada mantém itens, desconto e totais; a à mão troca os itens; outra
  empresa, `false`); a FK NO ACTION, que não deixa apagar a versão nem o orçamento antes da proposta; a empresa com
  proposta gerada apagada inteira (o `wipe`); e a isolação;
- o previsto da obra (7e): a obra existente com o cronograma um para um e o valor do contrato só quando pedido; o corte
  num nível; as travas pela função comum com a planilha (o avanço, as solicitações, os custos e o `needs_confirm`) e a
  obra encerrada; a planilha que solta o elo; a obra nova com o cronograma numa transação e as recusas (o nível
  inválido, a versão não aprovada ou sumida, o limite de etapas, o `too_large`, a soma que não fecha, o código repetido
  e o estouro do banco, sem sobrar obra); o RESTRICT, que não deixa apagar a versão de uma obra, e a empresa com obra
  apagada inteira (o `wipe`); a lista de obras de destino (só as abertas, as da oportunidade do orçamento primeiro) e
  o "Previsto em", que mostra também a obra arquivada; e a isolação das escritas e das leituras.

Cada caso foi conferido com uma mutação que o quebra (as tabelas dos planos do 7b-2, Task 2, do 7c-1, do 7c-2, do 7c-3a,
do 7c-3b-1, do 7c-3b-2, do 7d e do 7e). Cria as empresas `SINAPI-DB-A/B-<carimbo>` (um caso, também a `SINAPI-DB-C-<carimbo>`)
e as apaga, com os arquivos em `.media-private/sinapi/<empresa>/`, mesmo quando falha; se você matar o script no meio,
apague à mão as organizações cujo `slug` começa com `sinapi-db-` (antes, as obras com os pedidos, os lançamentos, as
solicitações, os RDOs e o cronograma delas, depois as propostas, os orçamentos, as
oportunidades, os funis, os contatos, as empresas do CRM, as linhas `sinapi_*` e `budget_settings` delas) e essas
pastas. Além do `assertLocalDatabase` e do `assertLocalRedis`,
chama `assertLocalStorage` (mesmo arquivo), que recusa rodar com o armazenamento de arquivos de fora configurado. Roda
só na sua máquina, não no CI. Rode sempre que mexer em `src/lib/sinapi/`, `src/lib/budget/`,
`src/lib/queries/sinapi.ts`, `src/lib/queries/budget*.ts`, `src/app/actions/budget*.ts` ou
`src/lib/obras/schedule-replace.ts`.
A medição da fatia com o arquivo real é outro script, `npm run measure:sinapi -- <caminho do .xlsx>`: só números, no
Postgres local, numa empresa temporária apagada no fim; o arquivo fica fora do repositório.

A medida do orçamento no teto é `npm run measure:budget`: uma versão com 5.000 linhas e, para abrir a página, adicionar
um serviço SINAPI, mudar uma quantidade, trocar o BDI e buscar, listar os insumos e ajustar o preço do insumo que toda
receita tem (as receitas geradas como as reais: 8 insumos, o comum e metade com uma filha), e apagar um orçamento de
5.000 linhas com a tabela `budget_nodes` a ~50 mil linhas (9 orçamentos a mais, a cascata do `parentId`) e, depois, com
ela entre ~40 e ~20 mil, aprovar, a nova versão (a cópia), apagar o rascunho e apagar um orçamento nunca aprovado, e a
troca de mês (no rascunho de 5.000 linhas e, o pior caso, sem rascunho: a cópia e a troca), com a folga contra os 20 s
da transação, e a proposta gerada de uma versão aprovada, uma linha por serviço (gerar, abrir o detalhe, montar o
documento e abrir a edição, 7d), e o previsto da obra (virar o previsto de 5.000 linhas cortadas no nível 2, os 500
itens do teto numa obra existente e numa obra nova, e os níveis de todas as versões aprovadas, 7e); o tempo, as idas ao banco (cada comando que o driver `pg` manda, `BEGIN` e `COMMIT` incluídos), as linhas
lidas e as gravadas. Só números, no Postgres local, numa empresa temporária (`ORC-MEDIR-<carimbo>`) apagada no fim; se
você matar o script no meio, apague à mão a organização cujo `slug` começa com `orc-medir-` (antes, o cronograma e as
obras, depois as propostas, os orçamentos e as linhas `sinapi_*` dela). Ela mede logo depois de gravar o cadastro, sem `ANALYZE`, de propósito: é o pior caso das
estatísticas do Postgres, o mesmo de logo depois de uma importação (foi assim que ela pegou a busca de 10 s que o 7c-2
corrigiu). Rode quando mexer no recálculo (`src/lib/budget/nodes.ts`, `engine.ts`), na leitura da árvore
(`src/lib/queries/budget-tree.ts`), na busca (`src/lib/queries/budget-search.ts`), na lista de insumos
(`src/lib/queries/budget-inputs.ts`, `src/lib/budget/inputs.ts`), nas versões (`src/lib/budget/versions.ts`) ou na
proposta gerada (`src/lib/budget/proposal.ts`, `src/lib/queries/proposals.ts`, `src/lib/proposals/document.ts`) ou
no previsto da obra (`src/lib/budget/obra.ts`, `src/lib/obras/schedule-replace.ts`).

`npm run check:contratos:db` testa no Postgres local o contrato do cliente por data (`src/lib/obras/contract.ts`,
etapa 5 de Obras): criar, editar, apagar e "Lançar no Financeiro" em transações reais, a coerência entre parcela e
conta a receber depois de cada passo, o Financeiro ativo e desinstalado, o duplo clique, a baixa no meio da edição e a
proposta tomada ao mesmo tempo; a edição da obra sob a trava do contrato (`has_contract`); e a recusa do Financeiro ao
apagar a conta do contrato. As parcelas e as contas mudadas são gravadas em lote, por SQL cru (o guia 03 explica), e o
script relê o que o lote gravou: o dia da conta à meia-noite UTC, os centavos e o `updatedAt` das duas. Ele também é o
vigia desse SQL: escuta cada comando que o driver `pg` manda e falha, mostrando o SQL, se um `UPDATE` ou `DELETE` nas
tabelas do contrato ou em `finance_entries` passar sem `"organizationId"` no `WHERE`. Cria as empresas
`CONTRATOS-DB-A/B-<carimbo>` e sempre as apaga, contratos primeiro. Não roda no CI (precisa do banco). A recusa do 7e
(`has_contract` no `budgetToObra`) fica no `check:orcamentos:db`. `npm run measure:contratos` mede o pior caso do 8a
(120 parcelas) e a edição da obra em transação: o tempo, as idas ao banco, as linhas lidas e as gravadas; só imprime
números.

`npm run check:oauth:db` testa no Postgres local como o login social vira sessão (`resolveOAuthSession`, em
[src/lib/oauth/session.ts](../../src/lib/oauth/session.ts), e `microsoftEmailVerified`, em
[src/lib/oauth/providers.ts](../../src/lib/oauth/providers.ts)). O script
[scripts/check-oauth-db.ts](../../scripts/check-oauth-db.ts) cobre:
- quando a Microsoft conta um e-mail como verificado: conta pessoal, ou conta corporativa com o claim `xms_edov`;
- uma identidade já ligada entra sem olhar o e-mail;
- um e-mail não verificado não liga nem cria conta;
- um e-mail verificado liga ao usuário que tem esse e-mail: a senha de uma conta confirmada fica, e a de uma conta cujo e-mail
  nunca foi confirmado sai, junto com as sessões abertas dela (a versão da sessão sobe);
- uma conta antiga gravada com maiúsculas é achada pelo e-mail que o provedor manda em minúsculas, sem criar uma segunda;
- a busca de usuário por e-mail ([src/lib/user-email.ts](../../src/lib/user-email.ts)): ignora maiúsculas, trata `_` e `%`
  como letras (nunca como curinga), e numa duplicata antiga fica com a grafia em minúsculas;
- um e-mail novo cria usuário e empresa.

Cria a empresa `OAUTH-DB-<carimbo>` e usuários `oauth-db-*-<carimbo>@test.local`, e apaga tudo o que criou, inclusive a empresa
que o cadastro pelo login social abre, mesmo quando falha. Se você matar o script no meio, apague à mão os usuários cujo e-mail começa
com `oauth-db-` e as empresas deles. Precisa do Postgres do Docker e de um `.env` válido. Rode sempre que mexer em `src/lib/oauth/`
ou em `src/lib/user-email.ts`.

`npm run check:limits:db` testa no Postgres local os limites que precisam do banco para serem provados. O script
[scripts/check-limits-db.ts](../../scripts/check-limits-db.ts) sobe um Redis falso da Upstash em 127.0.0.1 (o mesmo protocolo
do `check:ratelimit`) e esvazia a `RESEND_API_KEY` antes de carregar a app, então **nada é enviado**: um envio que passa por
todas as travas termina em `not_configured`. Nem WhatsApp sai: a Evolution também é falsa. Cobre:
- o e-mail que o remetente da plataforma manda em nome de uma empresa (`sendTenantEmail`, em
  [src/lib/email/tenant-send.ts](../../src/lib/email/tenant-send.ts), usado pelas automações e pelo assistente de IA): corpo
  escapado em HTML; endereço inválido recusado; a lista de supressão e os contatos descadastrados da empresa pulados, com
  qualquer combinação de maiúsculas e só para aquela empresa; o limite por hora da empresa, também pela ação "Enviar e-mail"
  de uma automação, sem afetar outra empresa; o teto somando todas as empresas; o limite batido vai para o log com o id da
  empresa, nunca com o endereço;
- o descadastro no WhatsApp das automações ([src/lib/automation/engine.ts](../../src/lib/automation/engine.ts)): contato
  descadastrado não recebe, qualquer outro recebe. O envio vai para uma Evolution falsa que o próprio script sobe em 127.0.0.1
  (endereço local, que a trava de dev deixa passar e não chega a ninguém);
- os limites de cadastro no login social ([src/lib/signup-limits.ts](../../src/lib/signup-limits.ts) por
  [src/lib/oauth/session.ts](../../src/lib/oauth/session.ts)): 10 contas novas por IP e 30 no site por hora, só ao criar conta
  (entrar numa conta que já existe não conta), sem limite por IP quando não há IP; e a mensagem do `/login` para isso;
- a virada das cotas mensais à meia-noite de Brasília, e não às 21:00 (a meia-noite UTC): um disparo, uma busca, um lead e um
  e-mail da plataforma 30 minutos antes do `brasiliaMonthStart()` não contam no mês, e 30 minutos depois contam (o quadro
  "Uso e cotas" e a cota do E-mail). Uma guarda lê os seis arquivos das travas (disparo, WhatsApp oficial, uso, prospecção
  e os dois do E-mail) e exige a **chamada** `brasiliaMonthStart(` em cada um, sem nenhum `new Date(ano, mês, 1)`: é o que
  prova as travas que só rodam com Evolution, Meta ou Resend.

O script roda com `TZ=UTC`, como o servidor de produção: numa máquina no horário de Brasília, um `new Date(ano, mês, 1)` no
lugar do mês de Brasília passaria despercebido no caso do banco. Cada parte da virada foi conferida com uma mutação: o
quadro de uso e a cota do E-mail com o início do mês local (o caso do banco pega), cada uma das quatro outras travas de
volta ao `new Date(ano, mês, 1)` e uma com o import sem a chamada (a guarda pega).

Cria empresas `LIMITS-DB-*-<carimbo>` e usuários `limits-db-*-<carimbo>@test.local`, e apaga tudo o que criou, mesmo quando
falha. Se você matar o script no meio, apague à mão os usuários cujo e-mail começa com `limits-db-` e as empresas cujo slug
começa com `limits-db-`. Leva uns 25 s. Precisa do Postgres do Docker e de um `.env` válido. Rode sempre que mexer em
`src/lib/email/tenant-send.ts`, `src/lib/signup-limits.ts`, nos limites de `src/config/limits.ts`, numa trava de cota mensal
ou nas ações "Enviar e-mail" e "Enviar WhatsApp" das automações.

`npm run check:opp-code` e `npm run check:opp-code:db` cobrem o número da oportunidade por funil
([src/lib/crm/opportunity-code.ts](../../src/lib/crm/opportunity-code.ts), guia 03). O primeiro
([scripts/check-opportunity-code.ts](../../scripts/check-opportunity-code.ts)) não usa banco: o formato "0007/26" e o ano de
Brasília na virada (às 21:00 de 31/12 o UTC já está no ano seguinte). O segundo
([scripts/check-opportunity-code-db.ts](../../scripts/check-opportunity-code-db.ts)) roda no Postgres local dois dos três
caminhos reais (o robô do WhatsApp e o "Enviar ao funil"; a "Nova oportunidade" é uma action que pede sessão e chama o
mesmo helper) e cobre:
- cada funil segue do próprio maior, não do da empresa; um funil novo começa em 1; um número do ano anterior não conta;
- o ano é o de Brasília na virada (o script roda com `TZ=UTC`, como o servidor, então um `getFullYear()` no lugar
  aparece aqui);
- 10 criações ao mesmo tempo no mesmo funil saem com 10 números seguidos, sem repetir (a trava do funil);
- um lote de 3 sai com 3 números seguidos enquanto uma criação simples roda ao mesmo tempo, sem repetir;
- a oportunidade movida para outro funil fica com o código, e o destino passa a contar o número dela.

Cada caso foi conferido com uma mutação que o quebra: sem o funil no `where`, sem a trava, com o `getFullYear()`, sem o
ano no `where` e o lote sem o `first + i`. Cria a empresa `OPP-CODE-<carimbo>` e a apaga com tudo o que ela tem, mesmo
quando falha; se você matar o script no meio, apague à mão a organização cujo `slug` começa com `opp-code-` (antes, as
oportunidades, os contatos, as etapas e os funis dela). Leva uns 5 s. **Os dois rodam só na sua máquina**, não no CI: rode
os dois sempre que mexer na numeração ou num caminho que cria oportunidade. A trava, o ano e o "maior + 1" moram desde
09/12/2026 no helper comum `takeYearlyNumber` ([src/lib/crm/yearly-number.ts](../../src/lib/crm/yearly-number.ts)), que
as propostas também usam: mexeu nele, rode também o `check:proposal-code:db`.

`npm run check:proposal-code:db` testa no Postgres local o número da proposta
([src/lib/crm/proposal-code.ts](../../src/lib/crm/proposal-code.ts); script
[scripts/check-proposal-code-db.ts](../../scripts/check-proposal-code-db.ts)). A criação é o mesmo par das duas actions de
[src/app/actions/proposals.ts](../../src/app/actions/proposals.ts) (que pedem sessão): uma transação com o
`takeProposalNumber` e o `create`. Cobre:
- o formato "PROP-0007/26";
- o maior da empresa no ano + 1, não a contagem; um número do ano anterior não conta;
- as propostas antigas sem ano (`seqYear` NULL) não entram na conta e convivem no índice único;
- outra empresa tem a própria sequência;
- o ano de Brasília na virada (o script roda com `TZ=UTC`, como o servidor);
- 10 criações ao mesmo tempo saem com 10 números seguidos (a trava da empresa);
- o índice único recusa um número repetido feito à mão (P2002);
- uma guarda: as duas actions chamam `takeProposalNumber`, sem `getFullYear()` nem código montado ali.

Cada caso foi conferido com uma mutação que o quebra: o miolo sem a trava (sem ela, quem pega a repetição é o índice
único) e com o `getFullYear()` (as duas também derrubam o `check:opp-code:db`), o `where` sem o ano e sem a empresa, uma
action de volta à conta antiga e o índice único trocado por um comum no banco local. Cria as empresas
`PROP-CODE-A/B/C-<carimbo>` e as apaga mesmo quando falha; se você matar o script no meio, apague à mão as organizações cujo
`slug` começa com `prop-code-` (antes, as propostas delas). Precisa do banco local com a migration
`20261209141715_proposals_code_unique`. Roda só na sua máquina, não no CI. Rode sempre que mexer na numeração ou num
caminho que cria proposta (o Orçamentos, quando chegar, inclusive).

`npm run check:assistant-opp` e `npm run check:assistant-opp:db` cobrem a criação de oportunidade pelo Copiloto
(`create_opportunity`, guias 03 e 04). O primeiro ([scripts/check-assistant-opp.ts](../../scripts/check-assistant-opp.ts))
não usa banco. Ele lê os argumentos do modelo com os limites da tela:
- título e etapa obrigatórios;
- o valor em reais como número, sem "1.500" virar 1,5;
- a data AAAA-MM-DD de verdade.

O segundo ([scripts/check-assistant-opp-db.ts](../../scripts/check-assistant-opp-db.ts)) roda no Postgres local o
executor que o clique em Confirmar alcança, o cartão e as leituras. Ele cobre:
- o funil escolhido (não o padrão), com empresa, contato, valor, o número do funil e o audit;
- o MEMBER sempre responsável;
- empresa, contato, responsável e etapa de outra empresa recusados, sem criar nada;
- o responsável escolhido por um ADMIN, com a notificação;
- `list_pipeline_stages` com todos os funis, e `list_members` sem e-mail;
- a tela, que continua descartando em silêncio;
- o cartão com funil › etapa, o valor em R$ e o "(não encontrado nesta empresa)";
- sem a tela ou o módulo `crm`, nada é oferecido nem criado.

Cada caso foi conferido com uma mutação que o quebra:
- o Copiloto sem o modo estrito;
- a lista só com o funil padrão;
- o MEMBER aceitando outro responsável;
- o responsável sem a conferência de membro;
- o executor sem o `canUseScreen`.

Cria duas empresas `ASSISTANT-OPP-A/B-<carimbo>` e três usuários `assistant-opp-<carimbo>-*@example.test`, e apaga
tudo, mesmo quando falha. Se você matar o script no meio, apague à mão as organizações cujo `slug` começa com
`assistant-opp-` e os usuários cujo e-mail começa com `assistant-opp-`. Roda só na sua máquina, não no CI. Rode
sempre que mexer no Copiloto ou na criação de oportunidade.

**Os programas que gravam dados de teste ou de demonstração no banco só rodam contra um Postgres local.** São eles o
`check:isolation`, o `check:crm-matches`, os `check:*:db`, o `check:mcp:e2e`, o `check:automation:e2e`, o simulador
`scripts/wa-cloud-webhook.ts` e o seed (`npm run db:seed`, `prisma/seed.ts`). Cada um chama `assertLocalDatabase`
([scripts/lib/local-db.ts](../../scripts/lib/local-db.ts)), que recusa, antes de conectar, um `DATABASE_URL` cujo servidor não
seja `localhost`, `127.0.0.1` ou `::1`. Vale para o Docker e para o serviço do CI. Os outros e2e têm a mesma trava, cada um no
seu arquivo. Programa novo que grava no banco chama essa função logo depois de ler o `DATABASE_URL`.

O mesmo vale para o Redis dos limitadores: os `check:*:db` chamam também `assertLocalRedis` (mesmo arquivo), que recusa um
`UPSTASH_REDIS_REST_URL` que não seja local. Sem Redis o limitador deixa passar e não grava nada; com a Upstash de produção no
`.env`, o `check:oauth:db` (que cria conta e conta o limite de cadastro) gravaria chaves de teste lá. O `check:limits:db` sobe o
próprio Redis falso em 127.0.0.1.

## `check:isolation`

Isolamento multi-tenant é [a regra inviolável nº 1 do `CLAUDE.md`](../../CLAUDE.md) e o
[guia 03](03-multi-tenancy.md) é onde o mecanismo (`tenantDb`, `TENANT_MODELS`, o que o `$extends`
cobre e o que não cobre, e exatamente o que este script prova) está explicado em detalhe — não
repetido aqui. Resumo que importa pra reagir a uma falha: `scripts/check-isolation.ts` usa o
Prisma **cru**, com `where: { organizationId: ... }` escrito à mão — ele prova que o Postgres
honra esse filtro quando a query o inclui, não que o `$extends` de `tenantDb`, a DAL ou as actions
o incluem de fato. **Só o vermelho é garantia de algo: se `check:isolation` ficou vermelho, a
mudança que você acabou de fazer quebrou algo real** (o próprio Postgres, uma chave única, ou a
asserção que você mexeu). Verde não é prova de que a aplicação está isolando — é, ainda assim, a
única rede automatizada que o repositório tem para essa fronteira (não há suíte de testes
unitários aqui), então tratar uma falha como instável em vez de investigar é o erro mais caro que
dá pra cometer aqui.

Desde 03/12/2026 ele começa por **uma trava que não depende do banco**: lê os models do schema
(`Prisma.dmmf`) e fica vermelho se algum model com `organizationId` não estiver em `TENANT_MODELS` nem
nas exceções de [src/lib/tenant-models.ts](../../src/lib/tenant-models.ts), ou se a lista tiver um nome que não
existe no schema. A mensagem diz qual: `missing: <Model>` (acrescente na lista, ou nas exceções com o
motivo, se ele for mesmo lido pelo prisma cru com a empresa explícita) ou `unknown: <Nome>` (erro de
digitação, ou model renomeado). Esta parte, sim, protege o `tenantDb` (guia 03, "A trava do schema").

Pré-requisito: Postgres local rodando (`docker compose up -d postgres`) e um `.env` válido — o
script lê `DATABASE_URL` direto
([scripts/check-isolation.ts](../../scripts/check-isolation.ts)). Ele cria duas organizações reais,
roda as asserções e limpa os próprios dados ao final; um erro de conexão ("Postgres não
respondeu") não é falha de isolamento, é ambiente não subido.

Reação a uma falha real: identifique qual leitura/escrita da sua mudança não passou por
`tenantDb(orgId)`, ou usou `findUnique`/`update`/`delete`/`upsert` num model de negócio sem somar
o filtro de organização à mão. O guia 03 tem o padrão certo para cada caso.

## `check:node`

Produção roda travada em Node 20.x na Hostinger (não é possível trocar — ver
[Armadilhas específicas deste repo](../../CLAUDE.md) no `CLAUDE.md`). `engines` no `package.json`
é só aviso para o npm; nada barra `npm install` de uma dependência que precise de Node mais novo.
`npm run check:node` ([scripts/check-node.ts](../../scripts/check-node.ts)) é quem barra: varre
`node_modules` inteiro, separa o que entra no bundle de produção (alcançável a partir de
`dependencies`) do que só roda durante o build (`devDependencies`), e falha se algum pacote de
qualquer um dos dois grupos declarar `engines.node` incompatível com o major do `.nvmrc` — hoje
`20`. A mensagem de erro já diz qual pacote e qual faixa de versão ele exige.

Quando falhar: troque a dependência por uma que suporte Node 20, ou fixe uma versão anterior dela
no `package.json`. Não há como "ignorar e seguir" — quebraria só no deploy, sem sintoma local.

Exemplo: `nodemailer` (monta o MIME do envio pelas contas Microsoft e Google e, no canal SMTP, também envia por
SMTP, pelo `nodemailer/lib/smtp-connection`) exige Node >= 20; por isso cabe na árvore de produção.

## `lint`: os avisos conhecidos

No estado atual do repositório, `npm run lint` termina com **4 avisos, 0 erros** — confirmado
rodando o comando, não um número herdado de documentação antiga. Só **3** são sobre `watch()` do
`react-hook-form` (o React Compiler avisa "Compilation Skipped: Use of incompatible library" porque
`watch()` devolve uma função que ele não consegue memoizar com segurança):
`src/components/crm/opportunity-form.tsx`, `src/components/integrations/connection-form.tsx` e
`src/components/supplies/item-form.tsx`. São conhecidos e não bloqueiam — o formulário funciona,
só perde memoização automática naquele componente.

O 4º aviso é outra coisa: `'t' is assigned a value but never used` em
`src/app/[locale]/app/supplies/items/[id]/edit/page.tsx:20` (`@typescript-eslint/no-unused-vars`) —
uma variável não usada, sem relação com `watch()`. Também preexistente e não bloqueia o build, mas
vale corrigir se você mexer nesse arquivo por outro motivo.

Se `lint` voltar com um número de avisos diferente destes 4 (ou um erro, que é sempre bloqueante),
o aviso novo é seu — não assuma que é mais um da lista conhecida sem conferir o arquivo e a regra.

## `test:wa-cloud` (fora das cinco obrigatórias)

`npm run test:wa-cloud` roda `src/lib/whatsapp-cloud/__tests__/*.test.ts` com o `node:test`
nativo via `tsx` — a primeira suíte de testes do repositório, sem dependência nova. Cobre só as
unidades **puras** da integração com a WhatsApp Cloud API (parser do webhook, assinatura, janela
de 24h, erros, modelos, mídia, payloads). Não precisa de banco nem de `.env`.

Regra que mantém a suíte rodando: os módulos testados não importam `server-only`, `@/lib/env`
nem `@/lib/prisma` — fora do Next, `server-only` nem existe e o `env` exige variáveis. Não está no
CI nem nas cinco checagens obrigatórias (decisão da spec de 28/09/2026); rode antes de commitar
qualquer mudança em `src/lib/whatsapp-cloud/`.

`npm run check:wa-cloud:e2e` testa o disparo das campanhas oficiais contra o Postgres local
([scripts/check-whatsapp-cloud-campaign-e2e.ts](../../scripts/check-whatsapp-cloud-campaign-e2e.ts)). A Graph API
é falsa: o `fetch` é trocado no processo inteiro, uma chamada a `graph.facebook.com` recebe a resposta que o caso
enfileirou (ou uma falha de rede) e qualquer outro host é recusado; o token é inventado. Prova que o envio sem
resposta (rede ou HTTP 5xx sem código) vira falha incerta, nunca reenviada, e pausa a campanha (ou a termina, se era
o último); que a reserva vencida de um processo que morreu vira a mesma falha incerta, sem chamada; que o 131000 volta
para a fila; que a trava de dev segura o número fora da lista antes da chamada; que tirar a empresa do piloto pausa a
campanha; e que só o dono do número dispara e uma campanha já enviada não recomeça. Cria a empresa `wcc-e2e-<stamp>`
e a apaga sempre; recusa banco que não seja local. Rode sempre que mexer em `src/lib/whatsapp-cloud/campaign.ts`,
`send.ts`, `meta-api.ts`, `errors.ts` ou no `startCampaign`.

## Convenção de commit

`[ÁREA] - Verbo + Tarefa` no título, corpo estruturado explicando o porquê (não só o quê), e a
mensagem termina com a linha de co-autoria. Exemplo real:
`[CRM] - Adiciona autofill de CEP na empresa`. Ver
[README.md](../../README.md), seção "9. Convenções", para a lista completa ao lado das outras
convenções do projeto (sem repetir aqui).

## Branch → PR → `main`

Trabalha-se numa branch `feature/<nome>` ou `fix/<nome>` criada a partir da `main`, com PR para a
`main` (a `dev` não é usada desde 01/10/2026; fluxo completo no
[guia 07](07-como-trabalhamos.md)). **Mergear na `main` publica em produção automaticamente** — a Hostinger
observa a branch e implanta a cada push, rodando `npm install` (com `prisma generate` no
`postinstall`) e depois `npm run build`. Não existe passo manual depois do merge, nem revisão
humana entre ele e o ar: **o CI verde é o único portão**. Por isso vale a pena rodar as cinco
checagens localmente antes, em vez de descobrir no PR.

> **O deploy automático não roda `prisma migrate deploy`.** Se a sua mudança toca
> `prisma/schema.prisma`, aplique a migration no Supabase **antes** de mergear. Código novo com
> schema antigo quebra; schema novo com código antigo costuma sobreviver. Procedimento no §8 do README.

`main` é uma branch protegida no
GitHub — push direto é rejeitado, e a única forma de levar código até lá é por Pull Request.
Conferido na configuração real do repositório: a proteção exige que o check `validate` do CI
([.github/workflows/ci.yml](../../.github/workflows/ci.yml) — as mesmas cinco checagens deste
guia, mais o `check:devguard`, o `check:page-guards`, o `check:obras`, o `check:painel`, o `check:orcamentos`, o `check:contratos`, o `check:obras-geo`, o `check:ratelimit` e o `prisma migrate deploy` contra um Postgres efêmero do próprio job) esteja verde antes do
merge, bloqueia force-push e deleção da branch, e vale até para admin (`enforce_admins`). Ela
**não** exige aprovação humana configurada — o gate é o CI, não um revisor. Isso não dispensa pedir
revisão quando fizer sentido; só significa que o GitHub não vai impedir o merge por falta dela.

Desde 27/11/2026 há um segundo check, `migration-aplicada`
([.github/workflows/migration-aplicada.yml](../../.github/workflows/migration-aplicada.yml)): falha
enquanto um PR que muda `prisma/migrations/` não tiver o label `migration-aplicada`, posto depois de
aplicar a migration no Supabase ([guia 07](07-como-trabalhamos.md)). Ele só **bloqueia** o merge se
estiver na lista de checks obrigatórios da proteção da `main` (Settings → Branches no GitHub, ajuste
do admin do repositório); fora dela, aparece vermelho no PR, mas o botão de merge continua liberado.

O runbook completo — o que o pipeline faz, o procedimento de migração e o histórico de incidentes — está no
[README, seção 8 (Runbook de produção)](../../README.md) — não repetido aqui.

## Resumo

- Os cinco comandos rodam no CI, na mesma composição mas em ordem diferente e com `check:devguard`,
  `check:page-guards`, `check:obras`, `check:painel`, `check:orcamentos`, `check:contratos`, `check:obras-geo`, `check:ratelimit` e `prisma migrate deploy` no meio; rodar
  local antes só adianta o feedback.
- `typecheck`/`build` pegam erro de tipo e de compilação de verdade; `.next/` velho engana o
  `typecheck` — reinicie o dev server se a linha apontada não existir no seu editor.
- `lint`: 4 avisos conhecidos hoje (3 sobre `watch()`, 1 var não usada) — nenhum bloqueia; um
  número diferente é sinal de algo novo.
- `check:isolation` vermelho = fronteira de segurança furada, não teste instável. Verde prova que
  o Postgres respeita filtro explícito, não que a aplicação sempre o passa. Ver
  [guia 03](03-multi-tenancy.md).
- `check:node` vermelho = dependência incompatível com o Node 20.x de produção. Troque ou fixe
  versão.
- `main` só recebe código via PR com o check `validate` verde — nunca push direto.
