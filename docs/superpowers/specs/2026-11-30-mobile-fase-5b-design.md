# Versão mobile — Fase 5b: janelas restantes, Suprimentos, Conexões, Loja e menu

Data: 30/11/2026. Segunda parte da Fase 5 ("o resto") do plano de 6 fases aprovado pelo Eduardo. Parte da 5a
(#308), que já está na main.

## Como estava (360×780, Chrome de automação, usuário de teste local)

- **Janelas sem `useModal`** (Esc, foco preso e devolvido, resto `inert`):
  - a paleta de comandos (a busca do topo): fora de portal, com o próprio Esc;
  - a imagem ampliada das Conversas: sem nome e com o botão "Close" em inglês;
  - o recorte da foto do perfil;
  - os detalhes de módulo e os termos da Loja: fora de portal, com o próprio Esc e a própria trava de rolagem;
  - a janela das Conversas (Oficial) (`inbox-oficial/modal.tsx`, usada pela nova conversa e pelos modelos): fora
    de portal.
- **Variáveis do editor de texto:** a lista fechava por uma camada `fixed inset-0` de "tocar fora".
- **Suprimentos:** filtros em aba com 32 px; tipos da manutenção com 24 px; botões de ícone (editar, excluir,
  concluir, remover linha) com 28 px; buscas com 36 px.
- **Conexões:** a tabela cortava a coluna do provedor; "Testar" com 28 px e excluir com 24 px.
- **Loja:** abas com 32 px e nomes de módulo com 24 px.
- **Menu do celular:** títulos de grupo com ~28 px. **Equipe:** "Ver perfil" com 16 px.
- **Rótulos:** "Excluir" e "Reabrir" repetidos nos cartões de campanha e de fechada (nota do auditor no #308).

## O que muda

1. **`useModal` nessas seis janelas**, com o painel como `role="dialog"` nomeado e o fundo `aria-hidden`; a paleta,
   a Loja e a janela do Oficial passam a `<Portal>`. A paleta perde o Esc próprio (o Cmd/Ctrl+K continua) e o
   foco começa no campo de busca, que ganha rótulo. A imagem ampliada ganha nome e o botão traduzido.
2. **Variáveis do editor:** `useDismiss` (toque fora e Esc, foco de volta ao botão) e `aria-expanded`.
3. **44 px no celular:** filtros, tipos, botões de ícone e buscas de Suprimentos; "Testar" das conexões; abas
   (com `aria-pressed`) e nomes da Loja; títulos de grupo do menu; "Ver perfil".
4. **Conexões:** topo quebra linha; no celular o provedor vai para baixo do nome em vez de ocupar uma coluna.
5. **Rótulos com nome:** excluir conexão, excluir campanha, excluir e reabrir oportunidade fechada
   ("Excluir “{nome}”", "Reabrir “{nome}”"); o `ReopenButton` aceita `label`.
6. i18n: `crm.common.deleteNamed`, `crm.common.reopenNamed`, `inbox.closeImage`.

## O que fica para a Fase 5c

O chat da Equipe (menus de clique direito, como as Conversas tinham antes da Fase 2; seletor de anexos e de emoji)
e as Conversas (Oficial) por inteiro. A barra do editor de texto continua com botões de 32 px (passa no mínimo AA
de 24 px; com 44 px ela viraria várias linhas).

## Teste

Chrome de automação a 360×780 com toque. A paleta abre com o foco no campo e deixa o resto `inert`; o Esc fecha e
devolve o foco à busca. O detalhe de módulo da Loja abre num portal no `body`, com o foco no Fechar; o Esc fecha,
devolve o foco ao nome do módulo e solta a rolagem.
