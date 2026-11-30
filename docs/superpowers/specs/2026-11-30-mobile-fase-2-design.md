# Versão mobile — Fase 2: Conversas (WhatsApp)

Data: 30/11/2026. Faz parte do plano de 6 fases aprovado pelo Eduardo. Parte da Fase 1 (`useDismiss`, o 44 px
do `sm`), então só deve ser juntada depois dela (#304).

## Como estava (360×780, Chrome de automação, WhatsApp falso apontando para 127.0.0.1)

A lista ou a conversa já ocupavam a tela inteira no celular, com botão de voltar. Faltava:
- **Conversa aberta:** o cartão do topo da página ("Conversas", abas, Exportar) continuava em cima. A conversa
  começava em y ≈ 460 e ficava espremida.
- **Ações de uma mensagem** (responder e reagir): uma barra `hidden … group-hover:flex`, que só aparecia com o
  mouse. No dedo e no teclado não havia como responder nem reagir.
- **Menu da conversa** (fixar, renomear, mover, excluir): só abria pelo clique direito, que o iPhone e o teclado
  não têm. Também não fechava com Esc e não segurava o foco.
- **Toque:** o voltar tinha 20×20 px; nova pasta, info, renomear/excluir pasta, cancelar resposta, as abas, o
  Exportar e o "Número e agente" tinham de 18 a 38 px.
- A linha de abas do topo (WhatsApp, Equipe, Exportar) saía pela direita.
- As respostas rápidas (⚡) não fechavam com Esc.

## O que muda

1. **Conversa aberta no celular:** o `InboxClient` marca o quadro com `data-thread-open`; o `globals.css` (fora
   de `@layer`, para vencer o `h-[calc(...)]` da página) esconde `.inbox-page-header` e dá ao `.inbox-page-body`
   `calc(100dvh - 6rem)`, com `:has()`.
2. **Ações das mensagens:** cada mensagem ganha `tabIndex={-1}`, e a barra passa a aparecer também com
   `group-focus-within`. Um toque (ou clique) mostra responder + 6 reações, com botões de 36 px no celular. Não é
   parada de Tab: numa conversa longa, seriam centenas de Tabs até o compositor. Reações pelo teclado (roving
   tabindex) ficam para uma fase própria, se o Eduardo quiser.
3. **Menu da conversa:** cada linha vira um `div` com o botão de abrir e, ao lado, um "⋯"
   (`aria-label` "Ações da conversa com {nome}", `aria-haspopup="dialog"`). No celular ele está sempre visível;
   no computador aparece com o mouse em cima ou com o foco do teclado. O menu abre ancorado no "⋯" e preso à
   tela, e vira um modal pequeno (`role="dialog"`, `useModal`: Esc, foco preso e devolvido, resto inerte). O
   fundo e o menu ficam num mesmo contêiner, para o `inert` poupar os dois. O clique direito continua. A altura
   do menu vai no máximo até o rodapé da tela (rola se crescer), e o "⋯" tem `aria-expanded`.
4. **Confirmar e Renomear (`confirm.tsx` e `prompt.tsx`), usados em todo o app:** passam a `<Portal>` +
   `useModal`. Antes, eles abriam dentro da árvore do app; ao abrir pelo menu (que deixa o resto `inert`), o
   `autoFocus` falhava e o foco voltava ao "⋯" atrás do diálogo. Com os dois na pilha do `useModal`, o React roda
   a saída do menu antes da entrada do diálogo, e o foco vai ao lugar certo. O `useModal` aceita
   `data-autofocus` para escolher onde o foco começa.
   - Confirmar: o foco começa no "Cancelar" quando a ação é destrutiva (`variant: "danger"`), e no botão
     principal nos outros casos. Sai o Enter global, que confirmava até com o foco no "Cancelar"; agora o Enter
     aciona o botão em foco.
   - Renomear: o foco começa no campo; o rótulo passa a ser ligado ao campo.
5. **Respostas rápidas:** `useDismiss` (toque fora e Esc, com o foco de volta ao ⚡) e `aria-expanded`.
6. **Toque:** 44 px no celular para o voltar, a nova pasta, a info, renomear/excluir pasta, a busca, o cancelar
   resposta, o anexar, o ⚡, o enviar, o campo de texto, as abas, o Exportar e o "Número e agente"; itens do menu
   com 44 px.
7. **Topo:** a linha de abas quebra (`flex-wrap`).
8. **Quadro do funil (notas do auditor no #304):** o aviso "Movida para…" alterna um caractere invisível, para
   repetir a leitura; o `focusAfterMove` é zerado quando o mover não acontece.

## O que muda no computador

O "⋯" ao passar o mouse (ou com o Tab) numa conversa, e a barra de ações de uma mensagem também com o clique.
No Confirmar de todo o app, o Enter aciona o botão em foco (que começa no "Cancelar" nas ações destrutivas). O
resto fica igual: topo, altura e layout.

## Teste

Chrome de automação a 360×780 e a 1280×800. O servidor local sobe com `EVOLUTION_API_URL` em 127.0.0.1,
`WHATSAPP_DEV_ALLOWED_NUMBERS` vazia e `RESEND_API_KEY` vazia. O usuário de teste tem uma conexão falsa e 6
conversas com mensagens (`scratchpad/mobile-sessao.ts`). Nada fala com a Evolution real.
