# Versão mobile — Fase 0: a base do celular

Data: 30/11/2026. Pedido do Eduardo: deixar o MétodoAI responsivo e acessível no celular. O chefe relatou que
"o sidebar não está sobrepondo".

## Plano geral (aprovado)

Responsivo nas telas que já existem, por fases, um PR por fase. Sem app separado.

| Fase | Área |
|---|---|
| 0 | Base: gaveta do menu, sino, altura da tela, toque, margens, "Pular para o conteúdo" |
| 1 | Funil e oportunidades |
| 2 | Conversas (WhatsApp) |
| 3 | Contatos, empresas e tarefas |
| 4 | Painel, Financeiro e RH |
| 5 | O resto (Propostas, Suprimentos, E-mail, Configurações…) |

Meta de acessibilidade: WCAG 2.1 nível AA no que cada fase toca. A largura de referência é 360 px.

## Causa do bug

A gaveta do menu (`components/app/mobile-nav.tsx`) é `fixed inset-0`, mas fica dentro do cabeçalho do celular,
que tem `.glass-strong` (`backdrop-filter`). Pela especificação do CSS, um ancestral com `backdrop-filter` vira o
bloco de contenção dos descendentes `position: fixed`. Por isso a gaveta fica presa ao tamanho do cabeçalho, uma
faixa de ~56 px, em vez de cobrir a tela.

O `backdrop-filter` também cria um contexto de empilhamento. Assim, a lista do sino (`notification-bell.tsx`,
também no cabeçalho do celular) pode ficar atrás do conteúdo da página. E a camada `fixed inset-0` que fecha a
lista ao tocar fora cobre só o cabeçalho.

Medido antes da correção, no Chrome de automação a 360×780:
- a camada da gaveta ficou com 360×60 em vez de 360×780, e o menu aparecia atrás dos cartões do painel;
- a lista do sino ficou atrás do cartão de boas-vindas;
- as áreas de toque do cabeçalho eram de 20×20 (☰ e Sair) e de 32 a 36 px (os demais).

## O que muda

1. **`components/ui/portal.tsx` (novo):** `<Portal>` desenha os filhos em `document.body` depois de montar.
   Serve para qualquer camada que precise cobrir a tela, mesmo dentro de um ancestral com `backdrop-filter` ou
   `transform`.
2. **`components/ui/use-modal.ts` (novo):** o hook `useModal(open, onClose, ref)` dá o comportamento de janela
   modal acessível:
   - Esc fecha;
   - Tab e Shift+Tab ficam presos dentro do `ref`;
   - ao abrir, o foco vai para o primeiro elemento focável;
   - ao fechar, o foco volta para o elemento que tinha antes;
   - enquanto está aberta, a rolagem do `body` fica travada.
3. **Gaveta do menu:**
   - `<Portal>` + `useModal`, com `role="dialog"`, `aria-modal="true"` e `aria-label` "Menu";
   - o botão ☰ ganha `aria-expanded` e `aria-controls`;
   - fecha também ao trocar de rota (`usePathname`), além do toque num link e do toque fora.
4. **Sino:**
   - a camada `fixed` que fechava ao tocar fora sai; no lugar, um `pointerdown` no documento fecha quando o toque
     é fora do sino e da lista;
   - Esc fecha;
   - o botão ganha `aria-expanded` e `aria-haspopup`;
   - no celular, a lista abre presa às bordas da tela (`fixed`, 16 px de cada lado, logo abaixo do cabeçalho), em
     vez de `absolute` alinhada ao sino. Medido em 360 px: ela começava em x = −80, com 80 px fora da tela;
   - o texto do aviso "pedido de férias" (`kind.HR_TIMEOFF_REQUEST`, "{actor} solicitou ausência para {name}")
     aparecia como código, porque o sino não repassava o `name` dos dados da notificação e o next-intl falhava na
     formatação. Isso vale também no computador e em produção. Os outros tipos de aviso conferem.
5. **Cabeçalho do celular:** `relative z-30`, para que o que abre a partir dele fique por cima do conteúdo da página.
6. **Altura:** o contêiner do app passa de `h-screen` (100vh) para a altura visível real, `100dvh`, com 100vh de
   reserva para navegadores antigos (classe `.app-viewport` no `globals.css`).
7. **Toque:** os botões do cabeçalho do celular ganham área mínima de 44×44 px, e o ícone continua do mesmo
   tamanho. Os 7 botões de hoje, a 44 px, não cabem em 360 px: dariam 6 × 44 de ícones, mais o ☰ e o logo,
   ~408 px. Por isso, no celular, o cabeçalho fica com ☰, logo, busca e sino, e **Loja, Configurações, tema e
   Sair** passam para o rodapé da gaveta do menu, também com 44 px. O computador não muda.
8. **Margens do conteúdo:** `p-6 sm:p-8` vira `p-4 sm:p-6 lg:p-8`. No celular sobram 16 px a mais de largura útil
   em todas as telas.
9. **"Pular para o conteúdo":** um link que só aparece ao receber foco (Tab) e leva ao
   `<main id="conteudo" tabIndex={-1}>`. É a chave nova `app.nav.skipToContent`, nos dois idiomas.

O computador não muda: os itens 3 a 5 e 7 só valem abaixo de `md`. O item 9 fica invisível até alguém usar o Tab.

## Fora desta fase

Os outros 17 componentes com `fixed inset-0` (diálogos do CRM, das Conversas, da Loja etc.) entram nas fases
das telas deles. Eles reaproveitam `<Portal>` e `useModal`. Não serão trocados em massa, porque alguns usam a
camada `fixed` só para fechar um menu posicionado (`absolute`), e mudar a ordem de empilhamento deles quebraria
o menu.

## Teste

- As cinco checagens do CLAUDE.md.
- O Chrome de automação no servidor local, simulando um celular de 360×780 (`Emulation.setDeviceMetricsOverride`,
  `mobile: true`), com a sessão de um usuário de teste local posta como cookie (sem digitar senha):
  - print antes e depois do menu aberto e da lista do sino aberta;
  - Tab circula dentro da gaveta, Esc fecha e o foco volta ao ☰;
  - a gaveta cobre 360×780;
  - a lista do sino fica por cima do conteúdo;
  - o "Pular para o conteúdo" aparece com o Tab e leva o foco ao `<main>`;
  - na largura de computador (1280 px), nada muda.
