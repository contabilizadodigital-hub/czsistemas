# Consulta 2.0 — Reasoning Engine

## Resultado

A Consulta deixa de ser só roteador de intents: interpreta, planeja, executa tools em rodadas, preenche lacunas, cruza evidências e responde com camadas (encontrado / calculado / inferido / indisponível).

## Arquitetura

```
pergunta → interpret → plan (LLM opcional | local)
        → execute tools (budget/timeout/dedupe)
        → analyze gaps → replan (máx 3 rounds)
        → synthesize + evidenceLayers + investigation timeline
```

Pipeline em `server/consult.mjs`: orquestrador 360 → reasoner multi-hop → CRM regex → rotas públicas → reasoner fallback → soft refuse.

## Arquivos

| Ação | Path |
|---|---|
| Novo | `server/intel/crm360.mjs` |
| Novo | `scripts/test-consult-reasoner.mjs` |
| Novo | `docs/CONSULTA-2.0.md` |
| Evoluído | `server/intel/reasoner.mjs` |
| Evoluído | `server/intel/tool-registry.mjs` |
| Evoluído | `server/intel/search.mjs` |
| Evoluído | `server/intel/orchestrator.mjs` |
| Evoluído | `server/consult.mjs` |
| Evoluído | `src/components/ConsultChat.tsx` |
| Evoluído | `src/styles.css` |

## Tools integradas (registry)

CRM: search_contacts, get_client_context, ops_snapshot, stale_leads, campaign_stats, top_buyers, search_messages  
CRM 360: crm_origin_funnel, proposals_no_reply, objection_stats, response_vs_conversion, open_opportunities, operation_diagnosis  
Search/mem/graph/API: hybrid_retrieve, list_learnings, conversation_learnings, graph_neighbors, list_public_apis, call_public_api  
Ação (confirmação): propose_crm_action, save_learning  

Cada tool: id, descrição, categoria, schemas, permissions, risk, timeout, available.

## Melhorias

- **Raciocínio:** ciclo multi-etapas com orçamento (14 calls), timeout ~28s, anti-loop por assinatura tool+args, gap-fill.
- **Busca:** FTS + hash local + neural (só com chave); `embedKind` / `sourcesUsed` explícitos — hash ≠ neural.
- **Memória:** aprendizado pós-investigação só com ≥2 achados e confiança ≥0,55; objeções via `objection_stats`.
- **UI:** trilha de investigação (details), tools, camadas de evidência, rodadas — sem dashboard genérico.
- **Segurança:** leitura livre; escrita/ação sensível só com confirmação (`propose_crm_action`).

## Testes

```bash
node scripts/test-consult-reasoner.mjs   # 13/13
node scripts/test-consult-nl.mjs         # 9/9
```

Snapshot DB na rodada: 14 contatos · 9 mensagens.

## Limitações restantes

- Plano LLM só com BYOK/Ollama; sem chave o plano é heurístico local.
- Embeddings neurais opcionais; default é hash local + FTS.
- `agents.tools_json` do WhatsApp ainda não executa (fora do escopo Consulta).
- Amostra de tempo×conversão fica frágil com poucas mensagens.
- API REST do app continua sem auth multi-tenant (não ampliada nesta entrega).
