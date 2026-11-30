# Versão mobile — Fase 3: Contatos, Empresas e Tarefas

Data: 30/11/2026. Faz parte do plano de 6 fases aprovado pelo Eduardo. Parte da Fase 2 (#305: Confirmar e
Renomear na pilha do `useModal`), então só deve ser juntada depois do #304 e do #305.

## Como estava (360×780, Chrome de automação, usuário de teste local)

- **Topo de Contatos e de Empresas:** o título e os 4 botões numa linha só, sem quebra. O "Importar CSV" quebrava
  em duas linhas, o "Exportar" saía da tela e o "Novo contato" sumia. O conteúdo rolava de lado (506 e 521 px).
- **Pastas:** abriam só com duplo clique, num `div` sem foco. No teclado não abriam; no celular, o duplo toque
  não é confiável. Renomear e excluir pasta (22 px) só apareciam com o mouse por cima.
- **Contatos e empresas dentro da pasta:** abriam pelo clique no cartão (`div`), sem link. No teclado não
  abriam. A seleção para as ações em massa (mover de pasta, etiqueta, enviar ao funil, excluir) era só pelo
  laço do mouse; mover para outra pasta, só arrastando. No celular e no teclado, nenhuma dessas ações existia.
- **Toque:** grade/lista com 28 px, excluir com 22 px, o "Conversar" da lista espremido em 38 px, o Exportar
  com 42 px, os campos dos formulários com 42 px, o Voltar com 20 px de altura, a busca de CNPJ e de CEP com
  28 px, as caixas de concluir tarefa com 20 px, as abas e os botões da tarefa com 32 a 40 px.
- **iPhone:** os campos usam fonte de 14 px, e o Safari dá zoom na página ao focar campo abaixo de 16 px.
- **Tarefas:** abriam pelo clique no item, sem link (no teclado não abriam). O "Nova tarefa" dividia a linha
  com as abas, que ficavam cortadas. No quadro, as colunas não "encaixavam" ao deslizar, o menu da coluna não
  devolvia o foco e se dizia `role="menu"` sem as setas. O "Mover para…" do cartão (um `select`, que já serve
  ao toque e ao teclado) tinha 24 px.
- **Janelas** (importar CSV, mesclar duplicados, enviar ao funil, adicionar a grupo): já em portal, mas sem
  foco preso, sem `inert` e sem devolver o foco.

## O que muda

1. **Topo de Contatos e Empresas:** título em cima e botões embaixo, quebrando linha no celular; no computador,
   lado a lado como antes. Botões sem quebra de texto.
2. **Exportar** (`export-button.tsx`): 44 px no celular, `useDismiss` (toque fora e Esc, com o foco de volta),
   `aria-expanded`/`aria-controls`.
3. **Pastas** (`folder-explorer.tsx`):
   - o cartão da pasta vira um botão de verdade: no mouse, um clique seleciona e o duplo clique abre, como
     antes; no toque, um toque abre; no teclado, Enter ou Espaço abre. `aria-expanded` diz se está aberta;
   - renomear e excluir pasta: sempre visíveis no celular, visíveis com o foco no computador, 44 px no celular;
   - nova pasta: o campo ocupa a linha no celular; grade/lista com 44 px e `aria-pressed`.
4. **Selecionar** (novo, no cabeçalho da pasta aberta, em todos os tamanhos): liga o modo de seleção. Cada
   contato ou empresa ganha uma caixa de marcar ("Selecionar {nome}"), e tocar no cartão marca em vez de abrir.
   A barra de ações em massa aparece como antes. É a alternativa ao laço do mouse e ao arrastar (mover de pasta
   pela barra), para o toque e o teclado. O laço e o arrastar continuam. Com o modo ligado, aparece também
   "Selecionar tudo" (que vira "Limpar seleção"). A caixa tem 20 px, mas o cartão inteiro marca ao toque, então
   há um alvo grande equivalente.
5. **Cartões de contato e empresa:** o nome vira link (abre a ficha pelo teclado), com `draggable={false}`;
   excluir com 44 px no celular; na lista, a coluna de ações cresce no celular.
6. **Barra de ações em massa:** listas de pasta e limpar com 44 px no celular.
7. **Janelas** (CSV, duplicados, enviar ao funil, grupo): `useModal` (Esc, foco preso e devolvido, resto
   inerte), no lugar dos ouvintes de Esc próprios; fechar com 44 px no celular.
8. **Campos** (`globals.css`, fora de `@layer`): no celular, `input`, `select` e `textarea` com fonte de 16 px
   (sem o zoom do iPhone) e no mínimo 44 px de altura nos campos de uma linha.
9. **Voltar** (`back-bar.tsx`): 44 px de altura no celular. Busca de CNPJ e de CEP: 44 px no celular.
10. **Tarefas, lista** (`tasks-manager.tsx`): o título vira link; a caixa de concluir ganha área de toque de
    44 px sem mudar o desenho; editar e excluir com 44 px no celular; as abas ocupam a linha inteira no
    celular (rolam de lado) com o "Nova tarefa" embaixo; `aria-pressed` nas abas.
11. **Tarefas, quadro:** o título vira link; as colunas encaixam ao deslizar no celular; o menu da coluna com
    `useDismiss` e sem `role="menu"` (vira um grupo de botões com `aria-expanded`/`aria-controls`); botões e
    "Mover para…" com 44 px no celular.
12. **Tarefa aberta:** status, adicionar item e anexar com 44 px no celular. Lista/Kanban com 44 px e
    `aria-current`.
13. **Notas do auditor no #305:** o Renomear (`prompt.tsx`) seleciona o texto ao abrir, e o guia 02 ganha a
    regra "diálogo aberto de dentro de um `useModal` também usa `useModal`".

## O que muda no computador

- O botão "Selecionar" no cabeçalho da pasta aberta, e as caixas de marcar enquanto ele está ligado.
- O nome do contato, da empresa e da tarefa sublinha ao passar o mouse (é link).
- Renomear e excluir pasta aparecem também com o foco do teclado.
- O resto fica igual: o clique no cartão abre, o duplo clique abre a pasta, o laço e o arrastar continuam.

## Teste

Chrome de automação a 360×780 com toque e a 1280×800 sem toque, servidor local com a Evolution em 127.0.0.1,
sem e-mail. O usuário de teste (`scratchpad/mobile-sessao.ts`) tem 9 contatos e 9 empresas (4 numa pasta), 6
tarefas (atrasada, hoje, futuras, sem data, concluída, uma com checklist).
