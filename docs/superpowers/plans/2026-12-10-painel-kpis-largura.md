# Painel: os valores dos KPIs do topo cabem no cartão — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** os 4 cartões do topo do Painel (`/app`) mostram valores de até 9 dígitos ("R$ 123.456.789,00") inteiros,
numa linha, sem sobrepor o vizinho e sem rolagem horizontal, em qualquer largura. Nenhum valor do Painel sai do
cartão: a Task 2 leva a mesma receita aos 3 mini-cartões dos "Relatórios de vendas" (o Ticket médio estoura hoje).

**Architecture:**
- A grade passa de `lg:grid-cols-4` para `xl:grid-cols-4`: de 1024 a 1279 px, 2 colunas.
- O cartão vira `@container`, e o valor tem o tamanho pela largura do próprio cartão
  (`clamp(1.125rem, 9.5cqi, 1.5rem)`): 24 px quando cabe e até 18 px num cartão estreito.
- Se ainda assim não couber (10 dígitos num cartão estreito), o valor quebra a linha
  (`overflow-wrap: anywhere`). Nunca é cortado nem ganha reticências.

**Tech Stack:** Next.js 16 (server component), Tailwind 4.3.5 (container queries e unidades `cqi`).

## Global Constraints

- Achado da conferência do PR 3 (#359), anterior a ele: a fileira veio do 5bc0557 (15/06).
- Exigências do auditor:
  - grade e tamanho do valor pelo `@container` do cartão;
  - nada de corte nem reticências em dinheiro;
  - prova na tela a 768, 1024, 1280 e 1440 px, com 9 dígitos nos cartões e também em inglês;
  - `scrollWidth` igual a `clientWidth` no `main`.
- Sem i18n novo, sem migration, sem dependência nova. Nada muda na consulta: só o `className` da fileira.
- Fora do escopo: a segunda fileira (Empresas, Contatos, Disparos), que só mostra contagens em `text-xl`.
- Antes do commit: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards` (com `</dev/null`).

## O que foi medido (Painel, 10/12, com R$ 12.590.678,90 nos ganhos)

Largura útil do cartão = largura − 40 px (o `p-5`).

| Tela | Colunas | Cartão | Útil | "R$ 12.590.678,90" em `text-2xl` |
|---|---|---|---|---|
| 768 | 2 | 219 | 179 | ~205 px: estoura |
| 1024 | 4 | 162 | 122 | ~205 px: estoura e sobrepõe; o `main` rola (790/758) |
| 1280 | 4 | 226 | 186 | ~205 px: estoura |
| 1440 | 4 | 266 | 226 | cabe |

Em negrito de 24 px, cada caractere do valor ocupa cerca de 0,53 da altura da fonte. "R$ 123.456.789,00" (17
caracteres) dá cerca de 9,1 × a fonte: ~218 px a 24 px e ~164 px a 18 px.

- Com 4 colunas a 1024 px (122 px úteis), 9 dígitos só caberiam com fonte de ~13 px. Por isso a grade muda.
- A 1024 px, com 2 colunas, o cartão tem ~339 px (299 úteis): o valor fica em 24 px.
- Com `9.5cqi` e as larguras úteis acima, a fonte fica assim:

| Tela | Útil | 9,5cqi | Fonte (clamp 18–24) | 9 dígitos | Folga |
|---|---|---|---|---|---|
| 768 | 179 | 17,0 | 18 | ~164 | 15 px |
| 1024 | 299 | 28,4 | 24 | ~218 | 81 px |
| 1280 | 186 | 17,7 | 18 | ~164 | 22 px |
| 1440 | 226 | 21,5 | 21,5 | ~195 | 31 px |

Os números são estimativas; a prova é a medida na tela (Step 4).

---

### Task 1: a grade e o valor pelo cartão, com a prova na tela

**Files:**
- Modify: `src/app/[locale]/app/page.tsx`: as 2 constantes no topo; `:217` (a grade), `:226` (o valor), `:243` (o `cls`)

A branch `fix/painel-kpis-largura` já parte da `main` com o #359 (139266d): não há rebase a fazer.

- [ ] **Step 1: dados sintéticos e a medida ANTES (com o OK do Eduardo pela caixa, avisando o auditor antes)**

O script `$S/fix/seed-kpi.js` (`info`/`up`/`down`) recusa banco que não seja local. O `up` cria na empresa de
demonstração local, com o prefixo `TESTE-KPI`:
- um funil "TESTE-KPI Funil" com um estágio "TESTE-KPI Fechamento" a 100%;
- uma aberta de R$ 123.456.789,00 nesse funil;
- uma ganha de R$ 123.456.789,00 nesse funil, fechada agora;
- um segundo funil "TESTE-KPI Sem %", com um estágio a 0% e uma aberta e uma ganha de R$ 123.456.789,00. Nele a
  Previsão mostra "—" com a nota "As etapas deste funil estão sem % · Configurar" (en: "… have no % · Set up").

Com `?funnel=<o primeiro funil>&period=MONTH`, os três cartões de dinheiro mostram "R$ 123.456.789,00": Valor em
aberto, Previsão ponderada (100%) e Ganhos no período. O cartão "Oportunidades abertas" é uma contagem (1).
Para medir esse cartão com 9 dígitos, a medida troca o texto dele por "123.456.789" no DOM, só durante a medida.

O roteiro `$S/fix/kpi_medida.py` faz o seguinte, a 768, 1024, 1280 e 1440 px, em `/pt/app` e `/en/app`:
- Mede `main.scrollWidth` e `main.clientWidth`.
- Mede cada um dos 4 cartões: `scrollWidth` contra `clientWidth`, e se algum elemento de dentro (o valor, a seta do
  cartão de ganhos, o "Configurar") passa da borda do cartão.
- Conta em quantas linhas o valor ficou (altura ÷ `line-height`) e lê o tamanho da fonte.
- Tira o print da fileira.

Esperado antes da mudança:
- a 768 px, o cartão de ganhos estoura: no achado, ele media 225 contra 219 com R$ 12.590.678,90;
- a 1024 px, os cartões estouram e o `main` rola;
- a 1280 px, os cartões de 9 dígitos estouram.

Essa é a prova de que a medida acusa o defeito. Se o "antes" não acusar, eu paro e reviso a medida.

O espaço do `formatBRL` depois do "R$" é sem quebra (U+00A0). Por isso, sem o `overflow-wrap`, o valor nunca quebra
a linha: ele sai do cartão.

- [ ] **Step 2: a mudança**

```tsx
      {/* 2 columns up to xl: 4 columns of a 1024 px screen leave ~120 px for a value of up to 17 characters. */}
      <section className="stagger-children grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
```

As classes do cartão e do valor vão para duas constantes com nome, no topo do arquivo, depois do
`export const dynamic`. Assim o PR seguinte (o cartão de KPI comum) só precisa movê-las:

```tsx
// A top KPI card is a size container, so its value sizes by the card's own width (cqi), and a long value can't
// widen its grid track. The value: 24 px when it fits, down to 18 px; past that it wraps (formatBRL's space is
// non-breaking, so without overflow-wrap it would leave the card). Never clipped, never an ellipsis.
const KPI_CARD_CLASS = "@container hover-lift glass rounded-xl border border-border p-5 shadow-sm";
const KPI_VALUE_CLASS =
  "mt-2 text-[length:clamp(1.125rem,9.5cqi,1.5rem)] leading-snug font-bold tabular-nums [overflow-wrap:anywhere]";
```

Na fileira, `:226` vira `<p className={KPI_VALUE_CLASS}>{k.value}</p>` e `:243` vira
`const cls = KPI_CARD_CLASS;`. Hoje a fileira está nas linhas 217 (a `section`), 226 (o valor) e 243 (o `cls`).
A `section` da linha 573 é a segunda fileira e fica como está.

- O `@container` (Tailwind 4: `container-type: inline-size`) faz o `cqi` medir a largura do próprio cartão.
- Como efeito colateral, o conteúdo do cartão deixa de alargar a coluna da grade (as 4 ficam iguais).
- O `leading-snug` (1,375) faz o papel da altura de linha que o `text-2xl` trazia (1,333).
- O `tabular-nums` deixa os dígitos com a mesma largura, então um valor não "pula" de tamanho entre os cartões.

- [ ] **Step 3: typecheck, lint e a classe no CSS gerado**

Run: `npm run typecheck && npx --no-install eslint "src/app/[locale]/app/page.tsx"`
Expected: verdes.

Depois do `npm run build` (do cinco.sh): `grep -rl "9.5cqi" .next/static/css`
Expected: um arquivo, ou seja, o Tailwind gerou a classe.

- [ ] **Step 4: a medida DEPOIS (o mesmo roteiro do Step 1)**

Esperado nas 4 larguras, em pt e em en:
- `main.scrollWidth === main.clientWidth`;
- nenhum cartão com `scrollWidth > clientWidth`;
- "R$ 123.456.789,00" e "123.456.789" numa linha só, inteiros, sem reticências;
- no funil "TESTE-KPI Sem %", a 1024 px (2 colunas): o "Configurar" / "Set up" da nota da Previsão fica dentro do
  cartão;
- a 1280 px (4 colunas): a seta do cartão de ganhos (o `Link`) fica dentro do cartão, em pt e en.

Duas sondas a mais:
- a 768 e a 1280 px, troca no DOM um valor por "R$ 1.234.567.890,00" (10 dígitos): ele pode quebrar em duas linhas,
  mas nada sai do cartão;
- a 375 px (1 coluna), nada muda: 24 px, numa linha.

Prints da fileira nas 4 larguras, pt e en, em `$S/fix/kpi-*.png`.

- [ ] **Step 4b: mutações na tela (no lugar das mutações de código)**

A mudança é só CSS: não tem parte pura, então não entra caso no `check:painel` nem mutação de código. Para provar
que cada peça é necessária, o roteiro desfaz uma peça por vez no DOM (só na aba, sem tocar no arquivo), mede de
novo e devolve a classe original:

| Mutação | O que desfaz | Largura | Esperado |
|---|---|---|---|
| M1 | a grade volta a `lg:grid-cols-4` | 1024 | os 9 dígitos quebram em 2+ linhas |
| M2 | o valor volta a `text-2xl` (sem o `clamp`) | 1280 | a fonte vai a 24 px e os 9 dígitos quebram |
| M3 | o cartão perde o `@container` (o `cqi` mede a tela) | 1280 | a fonte vai a 24 px e os 9 dígitos quebram |
| M4 | o valor perde o `[overflow-wrap:anywhere]` | 768, com 12 dígitos | o valor sai do cartão |

- Em M1–M3 as outras peças continuam lá: o `overflow-wrap` segura o valor dentro do cartão. Então o defeito que
  aparece é a quebra de linha, que o Step 4 proíbe para 9 dígitos, e não o estouro.
- Em M4, o valor de teste é "R$ 123.456.789.012,00" (12 dígitos, ~200 px a 18 px, contra ~179 px úteis). Com 10
  dígitos a sobra seria de 2 px, dentro do erro da estimativa.
- Cada mutação precisa acusar o defeito. Se alguma não acusar, a peça é desnecessária ou a medida é fraca, e eu
  paro para revisar antes do commit.
- Depois: `down` (contagem 0) e o servidor parado.

- [ ] **Step 5: validações e commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel` (com `</dev/null`)

```bash
git add "src/app/[locale]/app/page.tsx"
git commit -m "[Painel] - Faz os valores dos KPIs do topo caberem no cartão" -m "<corpo: o defeito medido, a mudança, a medida antes e depois>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 6: PR em rascunho (depois da Task 2)**

Com o APROVADO do auditor e o OK do Eduardo pela caixa (avisando o auditor antes):
`git push -u origin fix/painel-kpis-largura` e
`gh pr create --draft --base main --title "[Painel] - Valores dos KPIs do topo cabem no cartão" --body-file "$S/fix/pr-body-kpis.md"`.
O corpo leva:
- a tabela das medidas antes e depois;
- as duas sondas;
- "Sem migration".

O `gh pr ready` só com o APROVADO do auditor e o validate verde.

### Task 2: os 3 mini-cartões dos "Relatórios de vendas" (Ticket médio)

Achado na medida do "antes" da Task 1. O auditor decidiu: entra neste fix, porque o PR é "nenhum valor do Painel
sai do cartão".

**Files:**
- Modify: `src/app/[locale]/app/page.tsx`: 2 constantes novas no topo; a grade do bloco (`lg:grid-cols-2`, hoje na
  linha 380) e os 3 mini-cartões (`:387` e o valor em `:389`). A `section` da linha 531 é outro bloco e fica.

**O "antes" (código atual, 9 dígitos no Ticket médio, varredura do `main`):** o valor passa da borda do
mini-cartão nas 4 larguras: +48 px a 768, +79 a 1024, +37 a 1280 e +10 a 1440.

**As medidas** (útil = `clientWidth` − 24 do `p-3`; textos em negrito com `tabular-nums`, medidos no Chrome):

| Tela | Grade do bloco hoje | Mini-cartão | Útil |
|---|---|---|---|
| 768 | 1 coluna (3 mini-cartões dividem ~412 px) | 129 | 103 |
| 1024 | 2 metades (`lg:grid-cols-2`) | 98 | 72 |
| 1280 | 2 metades | 141 | 115 |
| 1440 | 2 metades | 167 | 141 |

- "R$ 1.234.567,89" (7 dígitos) ocupa ~8,03 × a fonte: 144,5 px a 18 px e 112,4 px a 14 px.
- "R$ 123.456.789,00" (9 dígitos) ocupa ~9,3 × a fonte: 167,4 px a 18 px.
- Com o `tabular-nums`, todo valor de 7 dígitos tem a mesma largura.

A 1024 px, 72 px úteis não cabem 7 dígitos com fonte de 14 px ou mais (precisaria de ~9 px). Por isso a grade do
bloco muda como a do topo: as duas metades só a partir de `xl`.

**Critérios do auditor:**
- a receita vale para os 3 mini-cartões (Taxa de ganho, Ticket médio, Ciclo de vendas), que ficam iguais;
- com 9 dígitos, nada sai do mini-cartão nas 4 larguras e nos 2 idiomas; os 9 dígitos podem quebrar em 2 linhas;
- "R$ 1.234.567,89" fica numa linha a 1024, 1280 e 1440. A 768, se não couber, a medida vai a ele para decidir;
- o mínimo do `clamp` não fica abaixo de 14 px.

- [ ] **Step 1: a mudança**

Duas constantes novas, logo abaixo das do topo (o tamanho é outro, então não reaproveito a `KPI_VALUE_CLASS`):

```tsx
// A sales-report mini card: the same recipe in a narrower card (3 per row): 18 px when it fits, down to 14 px; past
// that it wraps. 12cqi is about the largest factor that keeps "R$ 1.234.567,89" (~8 × the font) on one line.
const REPORT_CARD_CLASS = "@container rounded-lg border border-border bg-card p-3";
const REPORT_VALUE_CLASS =
  "mt-1 text-[length:clamp(0.875rem,12cqi,1.125rem)] leading-snug font-bold tabular-nums [overflow-wrap:anywhere]";
```

- A grade do bloco: `grid gap-4 lg:grid-cols-2` → `grid gap-4 xl:grid-cols-2`, com o comentário
  `{/* Side by side only from xl: below it, a half fits 3 mini cards at 14 px but not 7 digits (~1218-1263 px). */}`
  (texto corrigido depois da opção b: a 1024 px os mini-cartões empilham na metade; o `xl` age em ~1218–1263 px).
- A grade dos 3 mini-cartões (decisão do auditor para os 768 px, opção b): ela ganha um `<div className="@container">`
  em volta e passa de `grid grid-cols-3 gap-3` para `grid grid-cols-1 gap-3 @min-[26rem]:grid-cols-3`, com o
  comentário `{/* 3 per row only when the block has room (26rem): at 768 px they stack. */}`. Motivo do auditor:
  com o NBSP, o `overflow-wrap` quebra no meio do número ("R$ 1.234.567,8" / "9"), o que pode ser lido errado.
  A quebra serve de rede para valores extremos, não de caminho normal para 7 dígitos a 768.
- O mini-cartão: `className="rounded-lg border border-border bg-card p-3"` → `className={REPORT_CARD_CLASS}`.
- O valor: `<p className="mt-1 text-lg font-bold">` → `<p className={REPORT_VALUE_CLASS}>`.
- Por que 12cqi: 7 dígitos ocupam 8,03 × 0,12 = 0,96 da largura útil, então cabem sempre que a fonte não está no
  piso. No piso (14 px), cabem com 112,4 px úteis ou mais.

**Esperado depois** (estimativa; a prova é a medida):

| Tela | Grade dos mini-cartões | Útil | Fonte | 7 dígitos | 9 dígitos |
|---|---|---|---|---|---|
| 768 | 1 coluna (412 < 416) | ~386 | 18 | 1 linha | 1 linha |
| 1024 | 3 colunas (bloco empilhado) | ~184 | 18 | 144,5 px: 1 linha | 167 px: 1 linha |
| 1280 | 3 colunas (metade do bloco) | 115 | 14 (piso) | 112,4 px: 1 linha, folga de 2,6 px | 130 px: 2 linhas, dentro |
| 1440 | 3 colunas | 141 | 16,9 | 136 px: 1 linha, folga de 5 px | 157 px: 2 linhas, dentro |

- **Ponto mais estreito do PR** (vai assim para o corpo): a 1280 px, 7 dígitos no piso de 14 px, com 2,6 px de folga
  medidos; com outra fonte de sistema, pode quebrar em 2 linhas, dentro do cartão. O piso não desce.
- **Faixa estreita** (vai para o corpo): a grade dos mini-cartões tem 412 px a 768 e cresce 1 px por pixel de tela
  até 1279. De ~772 px (416, o `26rem`) até ~795 px (cada útil chega a 112,4), ficam 3 colunas no piso de 14 px, e os
  7 dígitos podem quebrar em 2 linhas, dentro do cartão. O auditor aceitou. A medida confere a 780 e a 800 px.

- [ ] **Step 2: a medida DEPOIS e as mutações**

O roteiro `$S/fix/kpi_medida.py` ganha a medida dos 3 mini-cartões nas 4 larguras, em pt e en. O Ticket médio
recebe "R$ 1.234.567,89" e depois "R$ 123.456.789,00" no DOM. Ele confere:
- o `scrollWidth` contra o `clientWidth` de cada mini-cartão;
- o texto contra a borda;
- o número de linhas e a fonte, que é igual nos 3.

| Mutação | O que desfaz | Largura | Esperado |
|---|---|---|---|
| M5 | o valor volta a `text-lg` (sem o `clamp`) | 1280 | 18 px: os 7 dígitos (144,5) quebram em 115 úteis |
| M6 | o mini-cartão perde o `@container` (o `cqi` mede a grade, ~447 px) | 1280 | 18 px: os 7 dígitos quebram |
| M7 | a grade do bloco volta a `lg:grid-cols-2` | 1240 | metade de 426 px, 3 colunas com 108 úteis: quebram |
| M8 | o valor perde o `[overflow-wrap:anywhere]`, com 9 dígitos | 1280 | 130 px em 115: o valor sai do mini-cartão |
| M9 | a grade dos mini-cartões volta a `grid-cols-3` (sem o `@min-[26rem]`) | 768 | 103 úteis: os 7 dígitos quebram |

Além das 4 larguras, a medida passa a 780 px (3 colunas, 7 dígitos podem quebrar, nada sai) e a 800 px (7 dígitos
numa linha).

O auditor sugeriu a M5 a 1024. Com o bloco empilhado a 1024, os mini-cartões têm ~184 px úteis e o `clamp` fica no
teto: lá ele não age. O piso age a 1280, então a M5 e a M6 rodam a 1280.

**A M7 saiu de 1024 para 1240** (medido; decisão do auditor, opção i):
- Na medida, a M7 a 1024 não acusou. Com a grade dos mini-cartões pelo `@min-[26rem]`, a metade esquerda tem 318 px
  a 1024. É menos que 416, então os 3 empilham sozinhos dentro dela (292 úteis, uma linha).
- O `xl` age em outra faixa. Com `lg:grid-cols-2`, a metade cresce 0,5 px por pixel de tela: chega a 416 px por
  volta de 1218 e só tem 112,4 úteis por volta de 1264. No meio, ficam 3 colunas no piso, e os 7 dígitos quebram.
- A varredura de 1200 a 1260 (`$S/fix/mini-m7.txt`) mostra isso:
  - não acusa a 1200 (metade de 406 px, 1 coluna);
  - acusa a 1220 (105 úteis), 1240 (108) e 1260 (111);
  - com o `xl`, as mesmas larguras empilham o bloco e ficam com 242 a 262 úteis, numa linha.
- Sem o `xl`, haveria uma 2ª faixa estreita, ~1218–1263, em janelas comuns de notebook. Com ele, sobra só a de
  ~772–795.

- [ ] **Step 3: validações e commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel` (com `</dev/null`)

Commit: `[Painel] - Faz os valores dos Relatórios de vendas caberem no cartão`, com a medida antes e depois no corpo.
O PR (Step 6 da Task 1) sai depois deste commit. O corpo leva o "antes" do Ticket médio, as mutações M5–M9, o
ponto mais estreito e a faixa estreita.

## Self-review

- **As exigências do auditor:**
  - a grade e o valor pelo `@container`: Step 2;
  - sem corte nem reticências: `overflow-wrap: anywhere`, sem `truncate` nem `overflow-hidden` no valor;
  - 768/1024/1280/1440 com 9 dígitos nos cartões, pt e en: Steps 1 e 4;
  - `main.scrollWidth === clientWidth`: Step 4.
- **Prova de que a medida pega o defeito:** o Step 1 roda antes da mudança e precisa acusar o estouro; o Step 4b
  desfaz cada peça e cada uma precisa acusar de novo.
- **Parte pura:** não há (só CSS); a prova é a medida na tela.
- **Fora:** a segunda fileira (contagens) e as outras telas abaixo.

## O mesmo padrão em outras telas (só a lista; nada muda neste fix)

Busca por cartões de KPI com valor em `text-2xl` numa grade que chega a 4 colunas em `lg`. O `formatBRL`
(`src/lib/money.ts`) sempre traz centavos, então 9 dígitos dão os mesmos 17 caracteres do Painel.

Mesmo padrão, com dinheiro no valor:

| Tela | Onde | Grade | Cartão | Cartões com dinheiro |
|---|---|---|---|---|
| Metas | `goals/page.tsx:60` e `:67` | `sm:2 lg:4` | `p-5` (cópia do Painel) | 3 de 4, sem centavos: "R$ 123.456.789" |
| Financeiro | `finance/page.tsx:34` e `:38` | `sm:2 lg:4` | `p-5` | 4 de 4 (`formatBRL`) |
| Suprimentos | `supplies/page.tsx:86`, `Tile` em `:50` | `sm:2 lg:4` | `p-4` | 2 de 8 (estoque `:95`, ativos `:121`) |
| RH | `hr/page.tsx:54`, `Stat` em `:32` | `sm:2 lg:4` | `p-5` | 1 de 4 (custo mensal `:56`) |
| Meu Hub | `hub/my-hub.tsx:90`, `Stat` em `:214` | `sm:2 lg:4` | `p-4` | 1 de 4 (previsão `:101`, com CRM) |

Parecido, mas com fonte menor:
- Obra (detalhe): `obras/[id]/page.tsx:172`, `grid-cols-2 lg:grid-cols-5`, valor em `text-xl font-semibold`, com
  dinheiro (`formatBRL`). Cinco colunas a 1024 px também são estreitas; vale medir.

Fora de risco:
- Campanhas (`campaigns/[id]`), E-mail (`email/[id]`) e grupo de WhatsApp (`group-add-run.tsx`): só contagens, em
  `text-xl`.
- RDO (`rdo-editor.tsx`): é formulário, não KPI.
- Catálogo público (`marketing/modules-grid.tsx`): preços fixos do catálogo, em grade de 3 colunas.

Se o auditor e o Eduardo decidirem corrigir essas telas, o mesmo `@container` + `clamp` deste fix serve; o ideal
seria um componente de cartão de KPI comum, mas isso é outro PR.
