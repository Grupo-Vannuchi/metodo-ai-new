# Painel: os valores dos KPIs do topo cabem no cartão — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** os 4 cartões do topo do Painel (`/app`) mostram valores de até 9 dígitos ("R$ 123.456.789,00") inteiros,
numa linha, sem sobrepor o vizinho e sem rolagem horizontal, em qualquer largura.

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
- Modify: `src/app/[locale]/app/page.tsx:217`, `:226` e `:243` (a grade, o `<p>` do valor e o `cls` do cartão)

A branch `fix/painel-kpis-largura` já parte da `main` com o #359 (139266d): não há rebase a fazer.

- [ ] **Step 1: dados sintéticos e a medida ANTES (com o OK do Eduardo pela caixa, avisando o auditor antes)**

O script `$S/fix/seed-kpi.js` (`info`/`up`/`down`) recusa banco que não seja local. O `up` cria na empresa de
demonstração local, com o prefixo `TESTE-KPI`:
- um funil "TESTE-KPI Funil" com um estágio "TESTE-KPI Fechamento" a 100%;
- uma aberta de R$ 123.456.789,00 nesse funil;
- uma ganha de R$ 123.456.789,00 nesse funil, fechada agora.

Com `?funnel=<esse funil>&period=MONTH`, os três cartões de dinheiro mostram "R$ 123.456.789,00": Valor em
aberto, Previsão ponderada (100%) e Ganhos no período. O cartão "Oportunidades abertas" é uma contagem (1).
Para medir esse cartão com 9 dígitos, a medida troca o texto dele por "123.456.789" no DOM, só durante a medida.

O roteiro `$S/fix/kpi_medida.py` faz o seguinte, a 768, 1024, 1280 e 1440 px, em `/pt/app` e `/en/app`:
- Mede `main.scrollWidth` e `main.clientWidth`.
- Mede cada cartão: `scrollWidth` contra `clientWidth`, e se o `<p>` do valor passa da borda direita.
- Conta em quantas linhas o valor ficou (altura ÷ `line-height`).
- Tira o print da fileira.

Esperado antes da mudança: o `main` rola a 1024 px, e os cartões estouram a 768, 1024 e 1280 px. Essa é a prova de
que a medida acusa o defeito.

- [ ] **Step 2: a mudança**

```tsx
      {/* 2 columns up to xl: 4 columns of a 1024 px screen leave ~120 px for a value of up to 17 characters. */}
      <section className="stagger-children grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
```

```tsx
              {/* The value sizes by this card's width (@container): 24 px when it fits, down to 18 px; past that
                  it wraps (overflow-wrap), never clipped. */}
              <p
                className={cn(
                  "mt-2 text-[length:clamp(1.125rem,9.5cqi,1.5rem)] leading-snug font-bold tabular-nums",
                  "[overflow-wrap:anywhere]",
                )}
              >
                {k.value}
              </p>
```

O `cn` já é importado no `page.tsx` (linha 36). Hoje a fileira está nas linhas 217 (a `section`), 226 (o valor) e
243 (o `cls`). A `section` da linha 573 é a segunda fileira e fica como está.

```tsx
          const cls = "@container hover-lift glass rounded-xl border border-border p-5 shadow-sm";
```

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
- "R$ 123.456.789,00" e "123.456.789" numa linha só, inteiros, sem reticências.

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
| M1 | a grade volta a `lg:grid-cols-4` | 1024 | cartão estoura e o `main` rola |
| M2 | o valor volta a `text-2xl` (sem o `clamp`) | 1280 | o cartão de 9 dígitos estoura |
| M3 | o cartão perde o `@container` (o `cqi` passa a medir a tela) | 1280 | a fonte vai a 24 px e estoura |
| M4 | o valor perde o `[overflow-wrap:anywhere]` | 768, com 10 dígitos | o valor sai do cartão |

Cada uma precisa acusar o defeito; se alguma não acusar, a peça é desnecessária ou a medida é fraca, e eu paro
para revisar antes do commit. Depois: `down` (contagem 0) e o servidor parado.

- [ ] **Step 5: validações e commit**

Run: `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel` (com `</dev/null`)

```bash
git add "src/app/[locale]/app/page.tsx"
git commit -m "[Painel] - Faz os valores dos KPIs do topo caberem no cartão" -m "<corpo: o defeito medido, a mudança, a medida antes e depois>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 6: PR em rascunho**

Com o APROVADO do auditor e o OK do Eduardo pela caixa (avisando o auditor antes):
`git push -u origin fix/painel-kpis-largura` e
`gh pr create --draft --base main --title "[Painel] - Valores dos KPIs do topo cabem no cartão" --body-file "$S/fix/pr-body-kpis.md"`.
O corpo leva:
- a tabela das medidas antes e depois;
- as duas sondas;
- "Sem migration".

O `gh pr ready` só com o APROVADO do auditor e o validate verde.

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
