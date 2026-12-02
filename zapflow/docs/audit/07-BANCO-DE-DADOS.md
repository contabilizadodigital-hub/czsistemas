# Banco de dados

Arquivo: `data/crm.sqlite` (WAL). Schema base: `server/db.mjs`; extras em `tracking.mjs`, `consult-method`, `intel/memory`, `intel/graph`, `intel/search` (FTS).

## Tabelas

### settings
- **PK:** `key`
- **Campos:** `value` (JSON/texto) — ai_config, voice_config, pix_config, mcp_token, tracking_config, …
- **Consumidores:** quase todos os serviços

### contacts
- **PK:** `id`
- **Unique:** `phone`
- **Campos:** name, stage, niche, deal_value, dossier_json, recommended_product_id, last_message_at, created_at, email, doc, city, notes, origin_*
- **FK lógicas:** products (recommended), tracking
- **Módulos:** Inbox, Kanban, Clientes, Tracking, Consulta, AI, MCP

### messages
- **PK:** `id`
- **FK:** `contact_id` → contacts CASCADE
- **Campos:** sender (`client|ai|human|system`), agent_name, body, meta_json, created_at
- **Índice:** implícito por queries; sem FTS na tabela (cópia em consult_fts)

### agents
- **PK:** `id`
- **Campos:** name, role, niche, system_prompt, tools_json, active, created_at

### workflows
- **PK:** `id`
- **Campos:** name, description, nodes_json, edges_json, active, updated_at
- **Nota:** sem executor

### products / suppliers / proposals / meetings / orders / expenses
- Catálogo, compras, agenda, caixa.
- proposals/meetings FK contact_id CASCADE
- orders.contact_id nullable

### custom_tools
- Ferramentas HTTP salvas (espelho do catálogo conectado)
- sample_input, headers_json, body_template

### tracking_links / tracking_clicks
- Ver tracking doc; índices em clicks(created_at, contact_id)

### consult_knowledge
- Marcas/fichas salvas na Consulta (key unique)

### consult_chats
- Histórico UI (turns_json, focus_json, saved)

### consult_learnings
- Aprendizados; índices subject, contact_id, updated_at

### consult_embeddings
- Vetores (local hash e/ou API); UNIQUE(scope, ref_id)

### consult_fts*
- Virtual FTS5 + tabelas shadow do SQLite

### kg_nodes / kg_edges
- Grafo; edges index src/dst

## Contagens observadas neste host (auditoria)

- contacts: 14 · messages: 9 · custom_tools: 117 · agents: 4  
  (podem mudar; não são requisitos de produto)

## Diagrama ER

Ver `12-DIAGRAMAS.md`.
