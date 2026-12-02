# Auditoria de inteligência — Consulta 2.0

**Modo:** somente leitura (nenhuma alteração de código da aplicação).  
**Base controlada (SQLite no momento do teste):**

| Entidade | Qtd | Nota |
|---|---:|---|
| Contatos | 14 | 13 sem `origin_*`; 1 com origem `consulta` |
| Mensagens | 9 | quase todas em Mariana |
| Pedidos | 2 | 1 sem `contact_id` |
| Propostas | **0** | |
| Reuniões / agenda | **0** | |
| Tracking clicks | **0** | |
| Learnings | 29 | muitos auto-gravados de investigações |
| Instagram / Google Ads na origem | **0** | |
| Fernanda Alves | stage `proposta`, deal R$ 3150, origem vazia | |
| Lia em mensagens | 1 msg com Mariana | |

Distinção usada neste relatório:

- **Resposta técnica OK** = não crashou, não caiu em soft_refuse, não pediu CNPJ à toa em pergunta CRM.
- **Resposta correta** = alinhada ao ground truth SQL / intenção real da pergunta.
- **Ausência de dados** ≠ burra, se a Consulta admite o buraco.
- **Burra** = inventa, roteia errado, ignora contexto, ou responde outra pergunta.

Artefato bruto: `docs/audit/stress-consulta-raw.json` (cópia no workspace do agente). Suite: 35 perguntas + 3 follow-ups/complexos = **38**.

---

## 1. Compreensão

| Tipo | Resultado |
|---|---|
| Informal (`eae, como ta a fernanda?`) | Entendeu → ficha / reasoner CRM |
| Typos (`fnil`, `ledsss paradss`, `objecoes`) | Em geral entendeu funil/parados/objeções |
| Typos de “análise completa” (`analiza a opracao`) | **Falhou** o gatilho do orchestrator |
| Multi-condição Instagram×Lia×proposta×sem compra | Entendeu goals; resposta honesta (0) |
| Follow-up (`e a origem dela?` com foco Fernanda) | **Não ancorou** no contato do contexto |
| Follow-up (`e o deal value?`) | **Regrediu** para “não achei deal value” + pediu CNPJ |
| Agenda | **Roteou para APIs** (feriados / clima) |

**Taxa de compreensão (não pediu CNPJ / não recusou CRM):** ~**95%+** nas 38 (1 CNPJ trap no follow-up de deal; 2 rotas de catálogo fora de CRM).  
**Compreensão semântica profunda (fez o que foi pedido):** mais baixa — ver taxa correta abaixo.

---

## 2. Raciocínio

### O que funciona

- Plano local monta várias tools de uma vez (`crm_origin_funnel`, `proposals_no_reply`, `objection_stats`, etc.).
- Investigações multi-condição **não inventam** Instagram/Google quando a base está vazia.
- Tempo×conversão costuma carregar nota de correlação / amostra.
- Orquestrador multi-agente responde bem a “diagnóstico / visão geral”.

### O que não funciona (burro)

1. **Multi-round quase nunca acontece**  
   Em todos os casos medidos: `rounds = 1`. O “gap-fill” não dispara porque o 1º plano já lista as tools dos goals — não há 2ª rodada real de raciocínio.  
   Timeline mostra interpret→plan→execute→analyze→synthesize numa passagem só.

2. **Plano gordo ≠ investigação dirigida**  
   Perguntas específicas (`UTM da Fernanda`, `tracking click`, `Lia×Mariana`, `agenda da Mariana`) caem no **mesmo dump de funil** (`ops_snapshot` + `stale_leads`).

3. **Regex CRM corta o reasoner**  
   `cruza campanhas, mensagens da Lia e pedidos` → `crm_intel` só de campanhas; **não** busca mensagens da Lia nem pedidos.

4. **Sem ferramenta de período**  
   `compara última semana com a anterior` → snapshot único. Não há bucket por `created_at` / janelas.

5. **Entity linking frágil**  
   `o que a Lia já falou com a Mariana?` → `search_contacts` 0; `get_client_context` falha; responde funil geral.

### Rodadas / tools (suite)

| Métrica | Valor |
|---|---:|
| Média de tools / caso (reasoner) | ~**3,6** |
| Média de rodadas quando há `investigation` | **1,0** |
| Casos com timeline de investigação | maioria reasoner |
| Investigações “completas” (tools≥2 ou orch) no critério frouxo | ~10/13 |
| Investigações **completas de verdade** (respondeu o cruzamento pedido) | menor — ver falhas |

---

## 3. Conhecimento (grafo de relações)

| Relação pedida | Recuperável hoje? | Observação |
|---|---|---|
| Contato ↔ estágio / deal | Sim | Ficha OK (crm_intel / get_client_context) |
| Contato ↔ mensagens | Parcial | Só se achar o contato; msgs concentradas em 1 lead |
| Contato ↔ agente (Lia) | Frágil | Depende de extrair nome + filtrar `agent_name` |
| Contato ↔ UTM / origem | Quase vazio na base | 13/14 sem origem — ausência de dado |
| Contato ↔ proposta | Schema existe, **0 rows** | Tool responde 0 (honesto) |
| Contato ↔ pedido | Parcial | 1 pedido órfão (`contact_id` null) |
| Contato ↔ agenda | Schema existe, **0 rows** | Mas NL “agenda” **não consulta meetings** |
| Contato ↔ tracking clicks | **0 rows** | Reasoner nem menciona a tabela |
| Aprendizados | Sim | Porém poluídos por auto-learn de toda investigação |
| Campanha × receita pedidos | Confuso | `crm_intel` pode mostrar R$ de **deal fechado**, não só `orders` |

**Relações ausentes / não navegáveis pelo reasoner:** meetings, tracking_clicks, filtro de mensagem por agente+contato na mesma tool, comparação temporal, “ontem”, deal do foco em follow-up.

---

## 4. Confiabilidade

### Inventou dados?

**Não** nos cruzamentos Instagram/Google/propostas (0 = 0). Bom sinal.

### Contagens

| Claim | GT | Veredito |
|---|---|---|
| 14 contatos / funil | 14 | Correto |
| 2 pedidos · R$ 8449 | 994+7455 | Correto |
| Fechados 2 → 14,3% | 2/14 | Correto |
| Propostas 0 | 0 | Correto |
| Instagram 0 | 0 | Correto |
| “(sem campanha) … R$ 13000” | soma `deal_value` dos fechados | **Rótulo enganoso** (parece receita de pedido; pedidos sem campanha = R$ 0 no outro formato) |
| 0 leads parados 5–7d | `last_message_at` recente em demos | Correto p/ a regra atual (pode ser “otimista” demais p/ ops) |

### Inferência como fato

Em tempo×conversão, costuma haver disclaimer. Em “raio-x emocional / churn / brief”, devolve métricas sem deixar claro que **não** há sinal emocional real → **tom de certeza indevido**.

### Isolamento / follow-up

- Contexto de Fernanda **não trava** a próxima pergunta na ficha dela.
- Pronomes (`dela`) disparam `crm_origin_funnel` amplo (14 leads).
- `deal value` com foco aberto casa com parser de “nome” → caminho CNPJ.

### Ferramentas incompletas

- `crm_origin_funnel` sem `source` lista **todos** os contatos como “Origem: N lead(s)” — leitura falsa de “origem preenchida”.
- `objection_stats` com 0 ainda imprime “mais frequente: preço/valor (0)”.
- Auto-catálogo (`auto_cat_*`) furando pergunta de CRM/agenda.

### Duplicidade

- Learnings auto “Investigação: …” repetem perguntas e aparecem como “Memória relacionada”, poluindo respostas `crm_intel`.

---

## 5. Linguagem natural (amostra ≥30)

Suite: informais, typos, multi-condição, abertas, follow-up.  
**38/38** com resposta técnica; **29/38 corretas** após recusa manual dos dumps/rotas erradas; **9/38** só “responderam sem erro” (erradas ou superficiais).

Falhas gritantes de NL:

1. Agenda → feriados / forecast  
2. Follow-up de origem / deal  
3. Nome composto agente+contato  
4. Pedidos de UTM/tracking específicos → funil genérico  
5. “Cruzar X, Y e Z” capturado por intent raso de campanha  

---

## 6. Relatório final (métricas)

| Métrica | Valor | Leitura |
|---|---:|---|
| Taxa de compreensão (técnica / CRM não-refuse) | **~97%** (37/38 sem CNPJ trap) | Alta na superfície |
| Taxa de respostas **corretas** | **76%** (29/38) | Após validação SQL + intenção |
| Taxa só respondidas (sem erro técnico) | **100%** (38/38) | Não use como inteligência |
| Taxa de investigações completas (critério frouxo) | ~**77%** (10/13) | Tools ≥2 |
| Taxa de investigações completas (critério duro) | **~55–65%** | Respondeu o cruzamento pedido |
| Tools médias / pergunta reasoner | **~3,6** | |
| Rodadas médias | **1,0** | Multi-round teórico, não observado |
| Inventadas detectadas | **0** | Forte |
| Falhas de recuperação graves | **≥6** | Agenda, UTM foco, Lia×Mariana, períodos, tracking, follow-up |

### Onde ainda é burra (próxima versão)

1. **Roteamento catálogo vs CRM** — “agenda/reunião” não pode ir para feriados/clima.  
2. **Follow-up / pronomes** — obrigar `contactId` do foco antes de tools largas.  
3. **Não responder pergunta diferente** — se pediu UTM/tracking/mensagem de agente, proibir fallback `ops_snapshot` silencioso.  
4. **Entity resolve** — “Lia” (agente) ≠ contato; “Mariana” + agente na mesma query.  
5. **Períodos** — tools com `since/until`; senão declarar indisponível.  
6. **Multi-round real** — plano mínimo + gaps, ou segunda passagem só com o que faltou; hoje rounds=1 sempre.  
7. **Meetings + tracking** no registry.  
8. **Labels de receita** — separar `orderRevenue` vs `dealSum`.  
9. **Auto-learning** — não gravar toda pergunta; exige validação humana / limiar maior.  
10. **Orch tipado** — “analiza a opracao” deveria cair no orchestrator.  
11. **crm_origin_funnel sem filtro** — não listar a base inteira como “Origem”.  
12. **Objeção (0)** — não destacar “preço/valor (0)” como ranking.

### Limitações de dados (não culpar o motor)

- Quase sem UTM/Instagram/Ads.  
- Zero propostas, meetings, clicks.  
- Inbox mínimo (9 msgs).  
- Pedido órfão distorce “top comprador” vs receita total.

### Problemas arquiteturais

- Pipeline ainda é **cascata** (orch → reasoner multi-hop → crm_intel regex → rotas catálogo → reasoner). Regex e auto-catálogo **furam** o reasoner.  
- Reasoner planeja por keywords/goals, não por slots obrigatórios da pergunta.  
- Contexto de sessão do chat **não é first-class** no plano.  
- Evidência às vezes lista tools; a resposta em texto **omite** o achado crítico (ex.: tracking=0).

---

## Veredito

A Consulta 2.0 **já é um investigador honesto em cruzamentos vazios** (não inventa Instagram/propostas) e **acerta o funil agregado**.  
Ainda é **burra** quando a pergunta é **estreita, anafórica, temporal ou de agenda**: responde o CRM genérico ou o catálogo público errado, com **uma rodada só** e pouca amarra ao foco.

**Próxima evolução deve priorizar:** grounding de contexto → anti-fallback genérico → rotas meetings/tracking/período → entity linking agente/contato → multi-round com slots faltantes → higiene de learnings — não mais tools genéricas.
