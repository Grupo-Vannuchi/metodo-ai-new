# Cartão de KPI comum: a receita do #360 nas outras telas — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** nenhum valor em dinheiro dos cartões de KPI sai do cartão em Financeiro, Metas, Suprimentos, RH, Meu Hub e
no detalhe da Obra, com o pior valor plausível (7 dígitos e centavos), a 768, 1024, 1280 e 1440 px, em pt e en.

**Architecture:**
- A receita do #360 vira uma peça comum em `src/components/ui/kpi.ts`, com duas constantes:
  - `KPI_CARD`: vai no cartão (`@container`);
  - `KPI_VALUE[tamanho]`: vai no valor (o `clamp` com `cqi`, `leading-snug`, `tabular-nums` e
    `[overflow-wrap:anywhere]`).
- O peso, a margem e a cor continuam em cada tela. O Painel passa a usar a peça comum, sem mudar o visual.
- A grade só muda onde o pior valor não cabe numa linha no piso da fonte. A conta está na tabela abaixo.

**Tech Stack:** Next.js 16 (server components), Tailwind 4.3.5 (container queries, `cqi`), `cn` (clsx + tailwind-merge
2.6). Conferi no Node que o `twMerge` mantém `text-[length:…]` (o tamanho) junto com `text-green-600` (a cor).

## Global Constraints

- Pedido do Eduardo, retransmitido pelo auditor (10/12): a 2ª entrega depois do #360.
- Reaproveitar a receita do #360 e extrair para um lugar comum. O Painel usa a peça comum no mesmo PR.
- Medida "antes" e "depois" a 768, 1024, 1280 e 1440 px, em pt e en, com o pior valor plausível (7 dígitos e
  centavos). Em dinheiro, nada de `truncate` nem reticências.
- Mutações no DOM, como no #360: tirar o `@container`, tirar o `overflow-wrap` e voltar a fonte fixa. Cada uma
  precisa acusar.
- O teto do `clamp` é o tamanho de hoje (`text-2xl` = 24 px, `text-xl` = 20 px): nenhuma fonte aumenta.
- Só CSS: sem lógica, sem consulta, sem i18n, sem migration, sem dependência nova.
- Antes de cada commit: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel`
  (com `</dev/null`).
- A semente, o Chrome, o push e o PR esperam o OK do Eduardo pela caixa. Ele está fora: o código e os commits locais
  vêm antes, e a medida na tela fica para a volta dele.

## A conta (estimativa; a prova é a medida)

As larguras do conteúdo (o `main` menos o padding) são as medidas no Painel: 454 px a 768, 696 a 1024, 952 a 1280 e
1112 a 1440. Útil = cartão − padding − borda: 42 px no `p-5` e 34 no `p-4`.

Em negrito com `tabular-nums`, cada caractere ocupa ~0,537 × a fonte (medido no #360):
- "R$ 1.234.567,89" (15 caracteres) ≈ 8,05 × a fonte: 145 px a 18 e 193 px a 24;
- "-R$ 1.234.567,89" (16 caracteres) ≈ 8,6 × a fonte: 155 px a 18;
- "R$ 1.234.567", sem centavos (12 caracteres) ≈ 6,44 × a fonte: 116 px a 18 e 155 px a 24.

| Tela | Cartão | Pior valor | Útil: 768 / 1024 (lg:4) / 1280 / 1440 | Hoje, a 24 px | Grade |
|---|---|---|---|---|---|
| Financeiro | `p-5`, gap 4 | "-R$ 1.234.567,89" | 177 / 120 / 184 / 224 | estoura a 768/1024/1280 | `xl:grid-cols-4` |
| RH | `p-5`, gap 4 | "R$ 1.234.567,89" | 177 / 120 / 184 / 224 | estoura a 768/1024/1280 | `xl:grid-cols-4` |
| Meu Hub | `p-4`, gap 3 | "R$ 1.234.567,89" | 187 / 131 / 195 / 235 | estoura a 768/1024 | `xl:grid-cols-4` |
| Metas | `p-5`, gap 4 | "R$ 1.234.567" | 177 / 120 / 184 / 224 | estoura a 1024 | fica `lg:grid-cols-4` |
| Suprimentos | `p-4`, gap 3 | "R$ 1.234.567" | 187 / 131 / 195 / 235 | estoura a 1024 | fica `lg:grid-cols-4` |

Com `KPI_VALUE["2xl"]` (`clamp(18px, 9,5cqi, 24px)`, o mesmo do topo do Painel):
- **Financeiro e RH:** a 1024 px, com 4 colunas, sobram 120 px úteis, e "-R$ 1.234.567,89" precisa de 155 px no
  piso. Por isso a grade muda para `xl`: de 1024 a 1279, 2 colunas, com ~298 úteis e 24 px. A 768 (177 úteis), 18 px:
  155 cabe. A 1280 (184), 18 px: 155 cabe. A 1440 (224), 21,3 px: o negativo dá 183 e cabe.
- **Meu Hub:** a 1024, 131 úteis contra 145 → `xl`. A 768 (187), 145 cabe; a 1280 (195) também; a 1440, 22,3 px dá 180
  em 235.
- **Metas:** os valores não têm centavos. A 1024, com 4 colunas, 116 px em 120 úteis: cabe no piso, com folga de
  4 px. A grade não muda.
- **Suprimentos:** sem centavos. A 1024, 116 px em 131 úteis: cabe, e a grade não muda.
- Consequência, como no Painel: com 4 colunas a 1280 px, os valores dos cartões ficam em ~18 px (hoje 24), mesmo os
  pequenos. O `clamp` segue a largura do cartão, não o tamanho do número.

**Detalhe da Obra** (`obras/[id]/page.tsx`):
- O dinheiro está na grade da linha 196 (`grid-cols-2 lg:grid-cols-3`): o custo, que é um `Link`, e os cartões de
  recebido, a receber, pago, a pagar e compras em aberto. O valor é `text-xl font-semibold`.
- A grade da linha 172 (`lg:grid-cols-5`), que eu tinha listado antes, só tem contagens: dias, RDOs, aguardando,
  mão de obra e ocorrências. Ela fica como está, para não encolher números que nunca estouraram.
- Em semibold, ~0,52 × a fonte por caractere: "R$ 1.234.567,89" ≈ 7,8 × a fonte = 156 px a 20.
- A 768 há 187 úteis; a 1024, 190; a 1280, 275: cabe a 20 px nas 4 larguras.
- Estoura no celular: a 375 px, com 2 colunas, sobram ~131 úteis. Como a Obra é usada no canteiro, a medida dela
  inclui 375 px.
- `KPI_VALUE.xl` = `clamp(16px, 12cqi, 20px)`: a 375 dá 16 px → 125 px em 131. Nas 4 larguras do pedido fica em
  20 px, então nada muda nelas.
- "N · R$ 1.234.567,89" (compras em aberto) quebra nos espaços em volta do "·", que são espaços normais.

**Fora:**
- o salário na ficha do funcionário (`hr/employees/[id]/page.tsx:141`): seção de largura inteira;
- o catálogo (`marketing/modules-grid.tsx`, `modules/module-store.tsx`): preços fixos;
- as linhas "Este mês" do Financeiro (`font-semibold`, 16 px, 3 colunas).
A varredura do `main` inteiro (Task 4) diz se algum desses estoura; se estourar, vai ao auditor como achado.

---

### Task 1: a peça comum, e o Painel usando ela (sem mudar o visual)

**Files:**
- Create: `src/components/ui/kpi.ts`
- Modify: `src/app/[locale]/app/page.tsx:44-54` (o comentário e as 4 constantes do topo)
- Modify: `docs/guia/02-mapa-do-codigo.md:27` (a linha dos componentes de UI: "19 arquivos" → 20, e a receita)

- [ ] **Step 1: `src/components/ui/kpi.ts`**

```ts
/**
 * The KPI value recipe (Painel, PR #360). Put KPI_CARD on the card and KPI_VALUE[size] on its value.
 * - The card is a size container: the value sizes by the card's own width (cqi), and a long value can't widen its
 *   grid track (that is what made the page scroll sideways).
 * - The value keeps today's font as its ceiling and shrinks in a narrow card, down to a floor.
 * - Past the floor it wraps inside the card: formatBRL's space after "R$" is non-breaking, so without overflow-wrap a
 *   long value would leave the card. Money is never clipped and never gets an ellipsis.
 * The weight, margin and color stay with each screen. Tailwind reads these class names from this file.
 */
export const KPI_CARD = "@container";

export const KPI_VALUE = {
  /** text-2xl values, cards 4 per row: 24 px when it fits, down to 18 px. */
  "2xl": "text-[length:clamp(1.125rem,9.5cqi,1.5rem)] leading-snug tabular-nums [overflow-wrap:anywhere]",
  /** text-xl values: 20 px when it fits, down to 16 px; 12cqi keeps "R$ 1.234.567,89" in semibold on one line. */
  xl: "text-[length:clamp(1rem,12cqi,1.25rem)] leading-snug tabular-nums [overflow-wrap:anywhere]",
  /** text-lg values, mini cards 3 per row: 18 px when it fits, down to 14 px. */
  lg: "text-[length:clamp(0.875rem,12cqi,1.125rem)] leading-snug tabular-nums [overflow-wrap:anywhere]",
} as const;
```

- [ ] **Step 2: o Painel**

O comentário de 6 linhas e as 4 strings do topo do `page.tsx` viram:

```tsx
// The top KPIs and the sales-report mini cards use the shared KPI recipe (components/ui/kpi.ts).
const KPI_CARD_CLASS = `${KPI_CARD} hover-lift glass rounded-xl border border-border p-5 shadow-sm`;
const KPI_VALUE_CLASS = `mt-2 font-bold ${KPI_VALUE["2xl"]}`;
const REPORT_CARD_CLASS = `${KPI_CARD} rounded-lg border border-border bg-card p-3`;
const REPORT_VALUE_CLASS = `mt-1 font-bold ${KPI_VALUE.lg}`;
```

Mais `import { KPI_CARD, KPI_VALUE } from "@/components/ui/kpi";`. As classes que saem são as mesmas de hoje, em
outra ordem, e a ordem das classes não muda o CSS. A prova fica para a Task 4: o conjunto de classes de cada cartão e
valor do Painel é igual na `main` e na branch.

- [ ] **Step 3: o guia 02**

Na linha dos componentes de UI: "20 arquivos", e uma frase no fim da linha:

> Cartão de KPI com valor (dinheiro, contagem): `KPI_CARD` no cartão e `KPI_VALUE[tamanho]` no valor (`kpi.ts`).
> Assim o valor encolhe no cartão estreito e quebra dentro dele, nunca vaza nem ganha reticências (#360).

- [ ] **Step 4: validações e commit** — `[UI] - Extrai a receita do valor de KPI para um lugar comum`

### Task 2: Financeiro, RH, Meu Hub, Metas e Suprimentos

**Files:**
- Modify: `src/app/[locale]/app/finance/page.tsx:34-38`
- Modify: `src/app/[locale]/app/hr/page.tsx:27-32` (o `Stat`) e `:54` (a grade)
- Modify: `src/components/hub/my-hub.tsx:90` (a grade) e `:209-216` (o `Stat`)
- Modify: `src/app/[locale]/app/goals/page.tsx:62-67`
- Modify: `src/app/[locale]/app/supplies/page.tsx:50` (o valor) e `:54` (o `base` do `Tile`)

- [ ] **Step 1: as mudanças** (o `cn` entra no import das telas que não o têm: Metas e RH)

Financeiro:
```tsx
      {/* 4 per row only from xl: at 1024 px a quarter leaves ~120 px, and "-R$ 1.234.567,89" needs ~155 at 18 px. */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className={cn(KPI_CARD, "rounded-xl border border-border bg-card p-5")}>
            <p className="text-sm text-muted-foreground">{c.label}</p>
            <p className={cn("mt-1 font-bold", KPI_VALUE["2xl"], c.tone)}>{formatBRL(c.value)}</p>
```

RH (o `Stat` e a grade):
```tsx
    <div className={cn(KPI_CARD, "rounded-xl border border-border bg-card p-5")}>
      …
      <p className={cn("mt-2 font-bold", KPI_VALUE["2xl"], accent && "text-brand")}>{value}</p>
```
```tsx
      {/* 4 per row only from xl: at 1024 px a quarter leaves ~120 px for the monthly cost. */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
```

Meu Hub:
```tsx
      {/* 4 per row only from xl: at 1024 px a quarter leaves ~131 px for the forecast. */}
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
```
```tsx
    <div className={cn(KPI_CARD, "rounded-xl border border-border bg-card p-4")}>
      …
      <p className={cn("mt-2 font-bold", KPI_VALUE["2xl"], tone === "danger" ? "text-red-600 dark:text-red-400" : "")}>
```

Metas (a grade continua `lg:grid-cols-4`):
```tsx
          <div key={k.label} className={cn(KPI_CARD, "hover-lift glass rounded-xl border border-border p-5 shadow-sm")}>
            …
            <p className={cn("mt-2 font-bold", KPI_VALUE["2xl"])}>{k.value}</p>
```

Suprimentos (a grade continua `lg:grid-cols-4`):
```tsx
      <div className={cn("mt-1 font-bold", KPI_VALUE["2xl"], toneCls)}>{value}</div>
  …
  const base = cn(KPI_CARD, "block rounded-xl border border-border bg-card p-4");
```

- [ ] **Step 2: validações e commit**

`[UI] - Faz os valores dos KPIs de Financeiro, RH, Meu Hub, Metas e Suprimentos caberem no cartão`

### Task 3: o detalhe da Obra

**Files:**
- Modify: `src/app/[locale]/app/obras/[id]/page.tsx:196-252` (a grade do custo e dos números ligados)

- [ ] **Step 1: as mudanças** (a grade não muda)

- O `Link` do custo:
  `className={cn(KPI_CARD, "flex flex-col rounded-xl border border-border bg-card p-4 hover:bg-muted/40")}`.
- O valor dele: `<span className={cn("font-semibold", KPI_VALUE.xl)}>`.
- Os cartões do `.map`: `className={cn(KPI_CARD, "rounded-xl border border-border bg-card p-4")}` e
  `<p className={cn("font-semibold", KPI_VALUE.xl)}>{value}</p>`.

- [ ] **Step 2: validações e commit** — `[Obras] - Faz os valores do resumo da obra caberem no cartão`

### Task 4: a prova na tela (com o OK do Eduardo pela caixa, avisando o auditor antes) e o PR

- [ ] **Step 1: a semente `$S/fix/seed-kpi2.js`** (`info`/`up`/`down`, recusa banco que não seja local)

- A empresa de demonstração local não tem obra, nem o módulo de Obras instalado.
- O `up` instala o módulo `obras` (ACTIVE), se faltar, e guarda se foi ele quem instalou.
- Cria a obra "TESTE-KPI2 Obra" (código "9999/26") e um lançamento a receber "TESTE-KPI2", vinculado a ela, para
  aparecerem os cartões de recebido, a receber, pago e a pagar.
- O `down` apaga o lançamento e a obra, e tira o módulo só se foi a semente que o instalou.
- As outras telas não precisam de dados: os cartões aparecem com zero, e a medida troca o texto do valor no DOM pelo
  pior valor, como no #360. O valor é formatado no próprio navegador, com o `Intl` da tela:
  - `formatBRL`: "R$ 1.234.567,89" e "-R$ 1.234.567,89" (pt-BR, com o NBSP);
  - Metas e Suprimentos: "R$ 1.234.567" em pt, e o formato do `en-US` em en.

- [ ] **Step 2: o ANTES, na `main`**

Na pasta: `git checkout main`, `npm run dev`, e o roteiro `$S/fix/kpi2_medida.py`. Em cada tela, a 768, 1024, 1280
e 1440 px (mais 375 na Obra), em pt e en, ele mede:
- o `main`: `scrollWidth` contra `clientWidth`;
- cada cartão: `scrollWidth` contra `clientWidth`, e o texto do valor contra a borda (`Range`);
- as linhas do valor e a fonte;
- e faz uma varredura do `main` inteiro, procurando qualquer texto que passe da borda do seu cartão;
- e tira os prints.
Esperado: os estouros da tabela acima. Se o "antes" não acusar, eu paro e reviso a medida.
O roteiro também guarda o conjunto de classes de cada cartão e valor do Painel, para a comparação do Step 3.

- [ ] **Step 3: o DEPOIS, na branch** (`git checkout feature/kpi-card-comum`, com o mesmo servidor)

Esperado nas larguras e nos 2 idiomas:
- o `main` sem rolagem;
- nenhum cartão estourando;
- o pior valor numa linha, inteiro, sem reticências;
- a cor (tom) mantida: a classe de cor continua no valor ao lado do `text-[length:…]`;
- a varredura limpa;
- o Painel com os mesmos conjuntos de classes da `main`.

- [ ] **Step 4: as mutações no DOM** (cada uma desfaz uma peça, mede nas larguras e precisa acusar em pelo menos uma)

| Mutação | O que desfaz | Onde se espera que acuse |
|---|---|---|
| a | o cartão sem `@container` (\*) | Fin. e RH a 768/1280; Hub a 768; Metas e Supr. a 1024; Obra a 375 |
| b | o valor sem `[overflow-wrap:anywhere]`, com 12 dígitos | todas: o valor sai do cartão na largura mais estreita |
| c | a fonte fixa de volta (`text-2xl` / `text-xl`, sem o `clamp`) | as mesmas da (a) |
| d | a grade volta a `lg:grid-cols-4` (Financeiro, RH, Meu Hub) | 1024: no piso de 18 px, o pior valor quebra |

(\*) Sem o container, o `cqi` passa a medir a tela: a fonte fica em 24 px (20 na Obra), e o pior valor quebra.
Como no #360, o defeito aparece como quebra de linha (o `overflow-wrap` continua), não como estouro.

- [ ] **Step 5:** o `down` (contagem 0), o servidor parado (`taskkill` depois de conferir a linha de comando) e a
  pasta de volta à `main`.

- [ ] **Step 6:** push e PR em RASCUNHO (o OK do push vem da mesma caixa), com o corpo em `$S/fix/pr-body-kpi2.md`:
  a tabela de antes e depois, as mutações, a mudança de grade em 3 telas, os ~18 px a 1280 e "Sem migration".
  O `gh pr ready` só com o APROVADO do auditor e o validate verde.

## Self-review

- O pedido do auditor:
  - a receita reaproveitada e extraída, com o Painel na peça comum: Task 1;
  - as 6 telas: Tasks 2 e 3;
  - antes e depois nas 4 larguras e nos 2 idiomas, com 7 dígitos e centavos: Task 4;
  - nada de corte: sem `truncate` nem `overflow-hidden` no valor;
  - as mutações: Task 4, Step 4;
  - o teto respeitando o tamanho de hoje: 24 px no `2xl` e 20 px no `xl`; nada aumenta.
- Mudança de layout só onde a conta pede: o `xl` em 3 telas. Metas e Suprimentos ficam com as 4 colunas, e a Obra
  fica com a grade.
- A correção da minha lista: na Obra, o dinheiro está na grade da linha 196, não na da 172.
