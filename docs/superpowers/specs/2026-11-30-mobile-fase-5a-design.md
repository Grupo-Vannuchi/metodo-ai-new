# Versão mobile — Fase 5a: Propostas, Campanhas, Fechadas, Metas, Mural e Meus itens

Data: 30/11/2026. Primeira parte da Fase 5 ("o resto") do plano de 6 fases aprovado pelo Eduardo, dividida a
pedido do auditor em PRs de até 25–30 arquivos. Parte da main, já com as Fases 1 a 4 (#304 a #307).

## Como estava (360×780, Chrome de automação, usuário de teste local)

- **Listas em tabela que rola de lado:** propostas, modelos de proposta, campanhas e oportunidades fechadas. No
  celular, a situação, o total e as ações (usar modelo, excluir, reabrir) ficavam fora da tela.
- **Propostas, modelos e fechadas abriam só pelo clique na linha** (`OpenRow`), sem link: no teclado não abriam.
- **Topo de Campanhas:** título e botões numa linha sem quebra; o "Nova campanha" saía da tela (439 px).
- **Toque:** excluir (genérico) com 24 px, reabrir com 24 px, excluir modelo com 32 px, usar modelo com 28 px;
  setas do mês das Metas com 28 px e o seletor de mês com 20 px; setas e "Hoje" do calendário de Meus itens com
  24 px e o "Revisar" com 20 px; categorias do Mural com 26 px e os botões do compositor com 36 px.

## O que muda

1. **Cartões no celular** (`md:hidden`), com a tabela de antes no computador (`max-md:hidden`): propostas (o cartão
   inteiro é link), modelos de proposta (nome como link, usar e excluir), campanhas (nome como link, situação,
   canal, destinatários e excluir) e fechadas (título como link, valor, data, reabrir e excluir).
2. **Links nas tabelas:** título da proposta, nome do modelo e título da oportunidade fechada (o clique na linha
   continua).
3. **Modelos de campanha:** no celular, o canal vai para baixo do nome em vez de ocupar uma coluna.
4. **Topo de Campanhas e dos modelos de campanha** quebram linha.
5. **44 px no celular:** excluir genérico (`DeleteButton`), reabrir, usar e excluir modelo, setas e seletor de mês
   das Metas, setas e "Hoje" do calendário, "Revisar", categorias e botões do Mural.
6. **Notas do auditor no #307:** as tabelas que rolam de lado (fluxo de caixa e itens da folha) viram uma região
   focável com nome (`tabIndex={0} role="region" aria-label`), para rolar com as setas; o `actions(r)` das férias
   é calculado uma vez por cartão.

## O que fica para a Fase 5b

Suprimentos, Configurações, Conexões, Prospecção, Baixador, Loja, E-mail (assinaturas e SMTP), Conversas
(Oficial), os títulos de grupo do menu, as janelas que ainda não usam `useModal` e a barra do editor de texto
(botões de 32 px).

## Teste

Chrome de automação a 360×780 com toque e a 1280×800 sem toque. O usuário de teste ganha 4 propostas, 3 campanhas
e 3 envios de e-mail, e todos os módulos.
