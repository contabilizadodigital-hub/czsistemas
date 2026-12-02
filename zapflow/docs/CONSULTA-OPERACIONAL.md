# Consulta — Inteligência operacional

Entrega sobre a base 2.0/2.1/3.0: comercial + comportamento de agentes no mesmo reasoner.

## Funcionando

- Comparativo de agentes com janela temporal e `investigationFocus` (sobrevive a follow-ups)
- Intenção de compra / não-compra a partir de mensagens (sem tratar “não quero” como oportunidade)
- Cruzamento campanha × agente × pedido (SQL; órfãos fora do filtro de agente)
- Jornada 360° do contato (eventos + stall)
- Investigação autônoma / diagnóstico operacional
- Análise local de agentes; semântica só com BYOK/Ollama e IDs validados
- Recomendações + `pendingAction` (confirmação humana; follow-up só prepara rascunho)
- Memória: recall filtra auto-lixo; save sensível não grava sem fluxo de aprovação

## Arquivos

- `server/intel/ops-intel.mjs`
- `server/intel/reasoner.mjs`
- `server/intel/tool-registry.mjs`
- `server/intel/periods.mjs`
- `server/intel/memory.mjs`
- `server/intel/crm360.mjs` / `context.mjs` / `session-context.mjs`
- `src/components/ConsultChat.tsx`
- `scripts/test-consult-operational.mjs` (+ regressões 2.1 / 3.0 / NL / reasoner)

## Testes

- operacional `8/8`
- 2.1 `12/12` · 3.0 `14/14` · NL `9/9` · reasoner `13/13`

## Limites (dados reais atuais)

- Base fina: poucos msgs/agentes com histórico; propostas/meetings/clicks vazios → “indisponível”, não inventado
- Nome de agente inexistente → pergunta o cadastro (não inventa)
- Semântica avançada depende de LLM configurado
- Pedido pode envolver vários agentes; atribuição não é causalidade
