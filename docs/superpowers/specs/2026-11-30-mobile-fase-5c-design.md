# Versão mobile — Fase 5c: botão do assistente, chat da Equipe e Conversas (Oficial)

Data: 30/11/2026. Terceira e última parte da Fase 5 do plano de 6 fases aprovado pelo Eduardo. Parte da 5b
(#309), que já está na main.

## Como estava (360×780, Chrome de automação, usuário de teste local)

- **Botão flutuante do assistente** (`fixed bottom-4 right-4`): no celular, ficava em cima do botão de enviar de
  qualquer conversa aberta (WhatsApp, Oficial e Equipe). No Oficial, isso já acontecia em produção para o piloto.
- **Conversas (Oficial) e Equipe:** com uma conversa aberta no celular, o cartão do topo continuava ocupando a
  tela (o WhatsApp já resolvia isso desde a Fase 2).
- **Chat da Equipe:**
  - o menu de um membro (fixar, mover de pasta) e o de uma mensagem (reagir, responder, editar, excluir) só
    abriam pelo clique direito: no toque e no teclado não existiam;
  - os dois menus fechavam por uma camada `fixed` de "tocar fora", sem prender nem devolver o foco;
  - o seletor de emoji fechava pela mesma camada e passava da tela à direita (até x 385);
  - o seletor de anexos e a janela de novo canal não usavam `useModal`; o novo canal ficava dentro do quadro
    `.glass` do chat (o problema de contenção do `position: fixed`);
  - toque: voltar com 20 px, buscar e informações com 28 px, novo canal e nova pasta com 24 px, anexar, emoji e
    enviar com 40 px.

## O que muda

1. **Botão do assistente:** ganha `data-assistant-fab`; no celular, o `globals.css` o esconde enquanto a página
   tem uma conversa aberta (`:root:has([data-thread-open])`). Na lista de conversas ele continua.
2. **Conversa aberta:** o Oficial e a Equipe marcam o quadro com `data-thread-open`, como o WhatsApp. O Oficial
   ganha as classes `inbox-page`, `-header` e `-body` (as da Fase 2): no celular, o topo sai da frente e a conversa
   ocupa a altura.
3. **Menus da Equipe**, como os das Conversas na Fase 2:
   - cada membro ganha um "⋯" (sempre visível no celular; no computador, com o mouse ou o foco, transparente e não
     `invisible`, para receber o foco de volta), com `aria-expanded`;
   - cada mensagem fica focável pelo toque (`tabIndex={-1}`) e mostra um "⋯" ao lado do balão;
   - os dois menus abrem ancorados no "⋯" e presos à tela; viram modais pequenos (`useModal`), com o fundo e o
     menu num só contêiner; altura limitada à tela; itens com 44 px no celular. O clique direito continua.
4. **Emoji:** `useDismiss` (toque fora e Esc, foco de volta) e `aria-expanded`; no celular, o painel se desloca
   para caber na tela.
5. **Anexos e novo canal:** `useModal`; o novo canal vai para um `<Portal>` e o foco começa no nome.
6. **44 px no celular** no voltar, buscar, informações, novo canal, nova pasta, anexar, emoji, enviar, busca e
   campo de mensagem.
7. i18n: `teamChat.memberActions` e `teamChat.messageActions`.

## Teste

Chrome de automação, servidor local. Um script de rascunho põe um colega e uma conversa da Equipe na empresa de
teste.
- 360×780 com toque: "⋯" do membro abre o menu (x 95 a 335) com o foco em "Fixar"; Esc devolve o foco ao "⋯", sem
  `inert` sobrando. Com a conversa aberta, o botão do assistente e o topo somem. Tocar numa mensagem mostra o "⋯",
  que abre o menu da mensagem dentro da tela, com o foco na 1ª reação. Emoji dentro da tela (x 37 a 293), fecha
  com toque fora e com Esc. No WhatsApp, o botão do assistente some com a conversa aberta e o "Enviar" fica livre.
  Sem alvo abaixo de 44 px na lista e na conversa.
- 1280×800: o botão do assistente aparece; o "⋯" do membro fica transparente até o foco; Tab, Enter, Esc com o
  foco de volta.
- No servidor de dev, o indicador do Next.js (canto inferior esquerdo) cobre o "Anexar" no celular; isso só
  existe em desenvolvimento.
