# Agentes de inteligência artificial

## Dois mundos distintos

| Mundo | Onde | Runtime |
|---|---|---|
| **Agentes WhatsApp** | tabela `agents` + `server/ai.mjs` | 1 prompt BYOK por mensagem inbound |
| **Analistas Consulta** | `server/intel/orchestrator.mjs` + reasoner | Tools SQL/HTTP; LLM opcional só no planner |

Não compartilham orquestrador.

---

## Agentes WhatsApp (seed em `server/db.mjs`)

Estado observado no SQLite local (ativos):

### Clara · Triagem & SDR (`ag_sdr`)

- **Role / niche:** `sdr` / `geral`
- **Finalidade:** primeiro atendimento empático; descobrir dor.
- **Modelo:** o de `ai_config` (ex. `gpt-4o-mini`) via `callBYOK` — **não** há modelo por agente.
- **tools_json (metadado):** `update_dossier`, `match_product`, `schedule_meet` — **não executados** como function calling.
- **Contexto:** histórico 12 msgs, catálogo produtos, `dossier_json`, insights DataJud/site se heurística disparar.
- **Memória:** dossier no contato; sem vector store do agente.
- **Envio:** sim, reply WA se autoReply.
- **Gatilho:** mensagem inbound (default se não cair em closer/advogado).

### Marcos · Oferta & Proposta (`ag_closer`)

- **Role:** `closer`
- **tools_json:** `match_product`, `create_proposal`, `check_stock` (labels).
- **Gatilho heurístico:** texto com preço/orçamento/proposta.
- **Proposta:** função separada `generateProposalForContact` (BYOK) + rotas de proposta — não é tool-call automático do Marcos.

### Lia · Follow-up & Marketing (`ag_followup`)

- **Role:** `followup`
- **tools_json:** `read_dossier`, `send_campaign` (labels).
- **Limitação:** não há scheduler de follow-up automático ligado a este agente no inbound.

### Dr. IA · Triagem & DataJud (`ag_adv`)

- **Role/niche:** `niche` / `advogado`
- **tools_json:** `datajud_lookup`, `update_dossier`
- **Gatilho:** regex número CNJ na mensagem → `queryDataJudProcess` (`packs.mjs`) **antes** do LLM; agente escolhido por niche.

### CRUD

- `POST/DELETE /api/agents` — UI subtab Agentes.
- Novos agentes: mesmo pipeline (escolha heurística limitada a roles/niche conhecidos).

---

## Fluxo de execução WhatsApp

```
mensagem → attributeFromText → escolher agente (regex)
→ opcional packInsight (DataJud/site)
→ callBYOK(system=agent.prompt + catálogo + dossier)
→ fallback texto se sem chave
→ UPDATE dossier/product → INSERT message ai → sendWhatsAppText
```

**Orquestração multiagente WA:** inexistente (um agente por mensagem).

---

## Analistas da Consulta (não são linhas da tabela `agents`)

Em `orchestrator.mjs`, sob pedidos tipo “diagnóstico / visão 360”:

| ID | Label | Tools típicas |
|---|---|---|
| comercial | Agente Comercial | ops_snapshot, stale_leads, top_buyers |
| marketing | Marketing | campaign_stats, ops_snapshot |
| relacionamento | Relacionamento | search_messages, list_learnings, stale_leads |
| inteligencia | Inteligência | hybrid_retrieve, graph_neighbors, list_learnings |
| estrategico | Estratégico | stale_leads, campaign_stats, top_buyers |

São **planos fixos de tools**, não LLMs com personalidade. Consolidação = concatenação de findings.

Reasoner (`reasoner.mjs`) pode usar `callBYOK` só para **planejar JSON de steps**; síntese é determinística.

---

## Limitações globais

- Sem memória episódica longa por agente além do dossier/histórico curto.
- Sem permissões por ferramenta no WA.
- `custom_tools` / 116 APIs **não** entram no loop do WhatsApp agent.
- Sem avaliação automática de qualidade das respostas WA.
