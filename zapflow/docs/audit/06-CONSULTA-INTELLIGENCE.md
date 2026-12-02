# Consulta — auditoria especial

Módulo alvo de evolução. UI: `ConsultChat.tsx` (+ `LeadOpsMap`, `ConsultMindMap`, `ZapFlowLogo`). API: `/api/consult*`. Core: `server/consult.mjs` + `server/intel/*`.

## Arquitetura atual (camadas)

| Camada | Arquivos | Tipo dominante |
|---|---|---|
| UI chat | `ConsultChat.tsx` | Client |
| Board ops | `LeadOpsMap.tsx` | Client |
| Grafo visual | `ConsultMindMap.tsx` | Client |
| Pipeline | `consult.mjs` | Determinístico + HTTP |
| Intel CRM | `intel/context.mjs` | SQL + regex |
| Reasoner | `intel/reasoner.mjs` | Tools + LLM opcional (plano) |
| Tools | `intel/tool-registry.mjs`, `catalog-runtime.mjs` | SQL/HTTP |
| Search | `intel/search.mjs`, `embeddings-local.mjs` | FTS + hash local (+ embed API se BYOK) |
| Memory | `intel/memory.mjs`, `learning-auto.mjs` | SQL |
| Graph | `intel/graph.mjs` | SQL |
| Orchestrator | `intel/orchestrator.mjs` | Tools fixos |
| Method/knowledge | `consult-method.mjs` | SQL |
| History | `consult-history.mjs` | SQL |
| Brain/focus | `consult-brain.mjs` | Regex |
| Utterances | `consult-utterances.mjs` | Índice NL |
| Humanize | `humanize.mjs` | Pós-processamento texto |

## Componentes de interface

- Sidebar: histórico (10), marcas (`consult_knowledge`), aprendizados (`consult_learnings`).
- Hero vazio + logo interativo.
- Thread + composer dock fixo (após correção de layout).
- Botões: Mapa vivo, Auto-aprender, Método, Salvar histórico.
- Confirmação de ação sensível (`pendingAction`).
- Fontes / confiança / agentes na bolha.

## Fluxo técnico ponta a ponta

1. Usuário envia texto → `ask()` adiciona turn user.
2. `POST /api/consult` com `{ question, context }` (focus aberto).
3. `consultQuery`:
   - `fixTypos`
   - save learning NL (se comando)
   - `orchestrate` (só diagnóstico/visão 360…)
   - `answerCrmIntel` (intents SQL regex)
   - site-of-X / ops commands / ops context / open ficha
   - mindmap textual
   - help
   - **`reason()`** se sem rota dura ou pergunta CRM-ish
   - `refuseIfNonsense` (não CRM)
   - `detectRoute` / corpus / keyword → `executeRoute` / `hitCatalog`
   - senão softRefuse **ou** crm_miss
4. `packOut` = method meta + `humanizeConsultPayload`
5. UI: board se `isFreshBoardIntent`; senão texto; persist `consult_chats`.

## Modelo de IA / provedores

- **Não há model fixo da Consulta.**
- Reasoner tenta `callBYOK` (`server/ai.mjs`) com `ai_config` (provider/model/key/baseUrl).
- Sem chave/Ollama: plano **local** (heurística + rank embed hash).
- WhatsApp agents usam o mesmo BYOK — separado do chat Consulta.

## System prompts

- Consulta reasoner: prompt curto pedindo JSON `{"steps":[...]}` (em `reasoner.mjs`).
- Não há system prompt livre estilo ChatGPT para a resposta final da Consulta (síntese concatenada).

## Parser e intents

- Corpus: `consult-utterances.mjs` + `data/consult-corpus.jsonl` (geração).
- Rotas hardcoded `ROUTES` em `consult.mjs` (CEP, CNPJ, câmbio, …).
- CRM intents em `answerCrmIntel`.
- Ops NL em `parseOpsCommand`.
- Soft refuse / nonsense em `consult-intel.mjs`.

## Context Engine

`intel/context.mjs`: `buildClientContext`, snapshot, stale leads, campanhas, buyers, format dossier. Usado por CRM intel, tools, reasoner.

## Reasoning Engine

`intel/reasoner.mjs`: plan → `runTool` loop → synthesize → `maybeAutoLearnFromInvestigation`.

## Tool Registry

Defs + executor em `tool-registry.mjs`: search_contacts, get_client_context, ops_snapshot, stale_leads, campaign_stats, top_buyers, search_messages, hybrid_retrieve, list_learnings, graph_neighbors, list_public_apis, call_public_api, propose_crm_action (sensitive), save_learning.

## Orquestrador / agentes Consulta

Ver `05-AGENTES-IA.md` (analistas). Keyword-gated.

## Memory

| Store | Tabela | Uso |
|---|---|---|
| Marcas | `consult_knowledge` | “Salvar conhecimento” de ficha/marca |
| Aprendizados | `consult_learnings` | Manual + auto (objeções/stale) |
| Chats | `consult_chats` | Turns JSON |
| Prompt freq | localStorage | UX only |

## Busca

- **FTS5** `consult_fts` (se disponível no SQLite build).
- **Local embeddings** hashing 384-d (`embeddings-local.mjs`) — **não** depende de BYOK.
- **API embeddings** opcional se chave OpenAI-compatible.
- Hybrid merge em `hybridSearch`.

## Knowledge Graph / mapa

- Tabelas `kg_nodes` / `kg_edges`; rebuild a partir do CRM.
- API `GET /api/consult/mindmap`.
- UI SVG `ConsultMindMap`.

## Histórico

`consult-history.mjs`: list/pin/prune/save.

## Soft refuse

Evita dump das 116 APIs; pede gancho CNPJ/domínio **exceto** caminho CRM (`isCrmish` / reasoner / crm_miss).

## O que é LLM vs regra vs SQL vs API

| Mecanismo | Classificação |
|---|---|
| Rotas CEP/CNPJ/… | Determinístico + API externa |
| answerCrmIntel / brain / orchestrator findings | Determinístico + SQL |
| Reasoner plan com chave | LLM |
| Reasoner plan sem chave | Determinístico |
| Reasoner synthesize | Determinístico |
| hitCatalog / dossiers | API externa |
| FTS/SQL/graph/memory | SQL |
| Humanize | Determinístico |

## Limitações atuais (honestas)

- Ainda há muitos atalhos regex; reasoner não cobre 100% do tráfego (atalhos e orch passam antes).
- Síntese não é prosa analítica rica — junta evidências de tools.
- Embed local ≠ semântica de modelo neural.
- Sem auth/tenant na Consulta.
- `hitCatalog` duplicado (consult + catalog-runtime).
- Suite NL: `scripts/test-consult-nl.mjs` (9 casos) — não é CI obrigatório.

## Endpoints Consulta

Ver inventário em `index.mjs`: suggestions, mindmap, method, chats, knowledge, learnings, intel/reindex, intel/auto-learn, tools, POST `/`, POST `/action`.
