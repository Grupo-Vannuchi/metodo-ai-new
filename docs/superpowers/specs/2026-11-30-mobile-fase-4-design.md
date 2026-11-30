# Versão mobile — Fase 4: Painel, Financeiro e RH

Data: 30/11/2026. Faz parte do plano de 6 fases aprovado pelo Eduardo. Parte da Fase 3 (#306), então só deve ser
juntada depois do #304, do #305 e do #306.

## Como estava (360×780, Chrome de automação, usuário de teste local)

- **Listas em tabela que rola de lado:** lançamentos, funcionários, folhas e férias. No celular, o valor do
  lançamento e as ações (liquidar, editar, excluir, aprovar e recusar férias) ficavam fora da tela, à direita.
- **Funcionários e folhas abriam só pelo clique na linha** (`OpenRow`), sem link. No teclado não abriam.
- **Abas do Financeiro e do RH** (Lançamentos, Fluxo de caixa, DRE, Funcionários, Folha, Férias, Cargos): o
  "Voltar" aparecia nelas como se fossem telas internas, gastando espaço; e a aba atual não era anunciada.
- **Toque:** período do painel com 24 px; filtros dos lançamentos com 32 px; liquidar/editar/excluir com 28 px;
  aprovar/recusar/excluir férias com 32 px; atalhos de data do lançamento com 22 px; "Nova categoria" com 16 px;
  setas da DRE com 30 px; "Adicionar" dos cargos com 30 px; busca de CEP com 28 px; `select`s com 36 a 42 px.
- **Painel:** o seletor da pizza passava 2 px da tela e não tinha rótulo.
- **Rótulos:** "Excluir", "Aprovar", "Marcar como liquidado" repetidos em cada linha, sem dizer de qual; as
  setas da DRE com `aria-label` "prev"/"next" em inglês; o filtro de cliente do fluxo de caixa e da DRE sem
  rótulo.

## O que muda

1. **Cartões no celular** (`md:hidden`), com a tabela de antes no computador (`max-md:hidden`): lançamentos
   (valor, situação, data e as três ações), férias (tipo, período, dias e aprovar/recusar/excluir),
   funcionários e folhas (o cartão inteiro é um link).
2. **Links nas tabelas:** o nome do funcionário e a competência da folha viram link (o clique na linha
   continua).
3. **Ações com nome:** "Marcar “{descrição}” como liquidado", "Editar “…”", "Excluir “…”" nos lançamentos;
   "Aprovar a ausência de {nome}" etc. nas férias.
4. **Abas:** as abas do Financeiro e do RH entram na lista de telas de topo do `back-bar.tsx` (como as de
   Suprimentos) e perdem o "Voltar"; `aria-current="page"` na aba atual; 44 px no celular.
5. **Toque, 44 px no celular:** período do painel (com `aria-pressed`), filtros dos lançamentos (com
   `aria-pressed`), Receita/Despesa (com `aria-pressed`), atalhos de data, "Nova categoria", setas da DRE,
   "Adicionar" dos cargos, busca de CEP do funcionário e a busca de funcionários.
6. **`select` com 44 px no celular** (`globals.css`, junto da regra de 16 px, fora de `@layer`): todos os do app.
   O único `select` invisível usado como camada (o "Mover para…" das tarefas) já fica num rótulo de 44 px.
7. **Painel:** o cabeçalho da pizza e o do relatório quebram linha; o seletor da pizza ganha rótulo.
8. **Rótulos:** setas da DRE e filtro de cliente traduzidos.
9. i18n: `finance.settleAria`, `reopenAria`, `editAria`, `deleteAria`, `clientFilter`, `prevMonth`, `nextMonth` e
   `hr.timeOff.approveAria`, `rejectAria`, `deleteAria`.

## O que fica como está

- **Fluxo de caixa e itens da folha** continuam em tabela que rola de lado dentro do cartão: são dados de duas
  dimensões (mês × entradas/saídas/saldo; funcionário × proventos/descontos), o caso que a WCAG 1.4.10 aceita.

## O que muda no computador

- O nome do funcionário e a competência da folha sublinham ao passar o mouse (são links).
- Sem "Voltar" nas abas do Financeiro e do RH.
- O resto fica igual: as tabelas, os tamanhos e o clique na linha.

## Teste

Chrome de automação a 360×780 com toque e a 1280×800 sem toque. O usuário de teste (`scratchpad/mobile-sessao.ts`)
ganha 2 categorias, 8 lançamentos, 3 funcionários, uma ausência pendente e uma aprovada, e uma folha em rascunho.
