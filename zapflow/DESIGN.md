---
mundo: Caderno de operações em papel linho claro com tinta verde-musgo
fundo: "#f4f1ea"
superficie: "#fdfcf9"
rebaixo: "#eae5da"
tinta_1: "#1c1917"
tinta_2: "#57534e"
tinta_3: "#6b655e"
linha: "#ddd6c8"
linha_forte: "#c2b9a7"
acao: "#14532d"
acao_suave: "#e4efe7"
acao_texto: "#fdfcf9"
fonte_titulo: Fraunces
fonte_texto: Plus Jakarta Sans
fonte_mono: IBM Plex Mono
raio_controle: 8px
raio_card: 12px
---

# DESIGN.md — ZapFlow OS

## 1. A Ficha
- **O que é:** CRM local-first de WhatsApp com prontuário vivo do cliente, fluxograma visual de agentes, pacotes por nicho e servidor MCP.
- **Para quem:** Donos de negócio, advogados, nutricionistas, agências e lojistas que atendem pelo WhatsApp e não querem mensalidade nem cara de template genérico.
- **O que ganha em 5 segundos:** Enxerga quem mandou mensagem, a dor real resumida no prontuário e qual oferta enviar.
- **A ação que conta:** Gerar/enviar proposta, disparar follow-up ou conectar WhatsApp (Baileys QR) + chave BYOK.
- **A prova que existe:** Banco SQLite local, servidor MCP com 9 tools, auditoria ao vivo de URL e consulta DataJud CNJ.

## 2. O Mundo
- **Material:** Papel linho morno (`#f4f1ea`) com folhas em branco-osso (`#fdfcf9`) e rebaixo em pedra areia (`#eae5da`). Tema escuro opcional em ardósia seca (`#161614` / `#1e1d1a`).
- **Luz:** Borda seca de `1px` separa superfícies. Zero sombra decorativa em cards, zero vidro escuro, zero neon, zero gradiente. Sombra apenas em elemento flutuante (toast).
- **Ação:** Verde-musgo caneta-tinteiro (`#14532d`) — um único bloco cheio na cor de ação por tela. Todo o resto é neutro do papel.
- **Voz:** `Fraunces` nos títulos (com ponto final na cor de ação), `Plus Jakarta Sans` na leitura (`>= 15px`) e `IBM Plex Mono` apenas em telefones, tokens e códigos CNJ com `tabular-nums`.

## 3. Moldura e Miolo
- **Moldura (igual em todas as 7 telas):** sobrelinha em maiúsculas na cor de ação, título grande em `Fraunces` com ponto final verde-musgo, subtítulo de uma linha e controles à direita.
- **Estrutura dominante de cada tela:**
  - `Conversas`: Prontuário em 3 colunas (fios | conversa | ficha clínica sem card dentro de card).
  - `Funil`: Quadro de 5 raias com soma em `tabular-nums` no topo de cada raia.
  - `Fluxograma`: Mesa de desenho técnico em React Flow sobre papel linho.
  - `Agentes & Nichos`: Estante de pacotes + bancada de testes ao vivo em grade 3 colunas + lista de agentes 7/5.
  - `Catálogo`: Extrato 7/5 (ofertas e estoque à esquerda, pilha de propostas à direita).
  - `Agenda`: Linha do tempo 8/4 (reuniões à esquerda, agendamento Meet à direita).
  - `Conexões`: Painel de instrumentos em 3 colunas (Baileys QR | BYOK | MCP Token).

## 4. Regras inegociáveis
- Nunca usar hex solto nos componentes — apenas `var(--token)`.
- Nunca usar `transition: all`.
- Nunca colocar card dentro de card.
- Leitura mínima `15px`; rótulos `>= 12px`; alvos de toque `>= 44px`; CTA principal `48px`.
- Funciona em `360px`, `390px` e `1440px` sem rolagem horizontal, no claro e no escuro.
- Respeitar `prefers-reduced-motion: reduce` e foco visível de `2px`.
