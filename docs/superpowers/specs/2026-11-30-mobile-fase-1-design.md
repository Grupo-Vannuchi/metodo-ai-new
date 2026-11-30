# Versão mobile — Fase 1: funil e oportunidades

Data: 30/11/2026. Faz parte do plano de 6 fases aprovado pelo Eduardo; a Fase 0 é o
`2026-11-30-mobile-fase-0-design.md`. Desenho aprovado em 30/11. A decisão do Eduardo foi mover a etapa pelo botão
"Mover" no cartão.

## Como estava (360×780, Chrome de automação)

- **Topo do funil:** Fechadas, Produtos e serviços, Gerenciar funis e Nova oportunidade ocupavam uma linha
  inteira cada. Os filtros ocupavam mais três linhas, e as colunas só começavam em y ≈ 520, com o primeiro
  cartão cortado. A página tinha altura fixa (`h-[calc(100dvh-7rem)]`), e o quadro ficava com o que sobrava.
- **Arrastar o cartão:** o funil usa o drag-and-drop do HTML, que não responde ao dedo nem ao teclado (WCAG
  2.5.7). O cartão também não recebia foco: era uma `div` com `onClick`.
- **Lista:** uma tabela de 5 colunas espremida, com o título quebrado palavra por palavra.
- **Ficha:** os botões do topo (`shrink-0`) saíam pela direita da tela.
- **Popovers:** o calendário do período e a lista das visões salvas saíam pela direita da tela, e o apagar de
  uma visão só aparecia com o mouse por cima.

## O que muda

1. **`components/ui/use-dismiss.ts` (novo):** `useDismiss(open, close, rootRef, returnRef?)` fecha um popover
   com toque fora (`pointerdown` no documento) ou com Esc, e devolve o foco. O Esc é tratado na fase de captura e
   marcado (`preventDefault`), para que um popover dentro de um modal feche sozinho. O sino, o seletor de período,
   as visões salvas e o novo menu "⋯" passam a usar o hook.
2. **`useModal`:** ignora o Esc já tratado e o de composição (IME), e não deixa inertes as regiões `aria-live`
   (o anúncio de rota e os toasts). São as notas do auditor no #302/#303.
3. **Topo do funil:** no celular ficam "Nova oportunidade" e o "⋯" (`board-more-menu.tsx`); os outros três
   links continuam como botões a partir de `md`. A altura fixa da página só vale a partir de `md`.
4. **Filtros (`board-toolbar.tsx`):**
   - no celular, a busca, o "Filtros" (com o número de filtros ativos) e o quadro/lista ficam numa linha;
   - o painel abre embaixo, com funil, situação, período, todas/minhas e as visões salvas (que entram pela prop
     `extra`). O calendário e as visões ancoram no painel e ficam dentro da tela;
   - a partir de `md`, o painel é `display: contents`, e a ordem visual é a mesma de antes;
   - todos os controles têm 44 px no celular, e os botões de alternar ganham `aria-pressed`.
5. **Quadro (`board.tsx`):**
   - no celular, 70dvh de altura e `scroll-snap` por coluna;
   - o título do cartão vira `<Link>`, para chegar pelo teclado;
   - botão "Mover" (⇄) em todo cartão, também no computador, abrindo `move-stage-dialog.tsx` (Portal +
     useModal). No celular é uma folha que sobe de baixo; a partir de `sm`, um diálogo centrado. A etapa atual
     aparece desabilitada, e mover usa a mesma função do arrastar (`moveCard`: otimista, depois o servidor).
6. **Lista (`opportunity-list.tsx`):** no celular vira cartões, com o cartão inteiro como link e o WhatsApp ao
   lado; a tabela continua a partir de `md`.
7. **Ficha (`crm/[id]/page.tsx`):** os botões do topo quebram de linha.
8. **Toque, no app inteiro:** `buttonVariants` `sm` e o `StartChatButton` em ícone passam a ter 44 px abaixo de
   `md`.

## O que muda no computador

Só o botão "Mover" nos cartões (ícone ⇄ ao lado do WhatsApp), a alternativa ao arrastar para quem usa teclado.
O arrastar continua igual.

## Teste

Chrome de automação a 360×780 e a 1280×800, servidor local, usuário de teste com 9 oportunidades
(`scratchpad/mobile-sessao.ts`). Conferir:
- a posição e a altura do quadro;
- o painel de filtros, o "⋯", o calendário e as visões dentro da tela;
- o "Mover" mudando a etapa no banco;
- os cartões da lista, os botões da ficha e a ordem da barra no computador;
- as cinco checagens.
