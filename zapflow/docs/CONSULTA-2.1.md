# Consulta 2.1 — Context grounding e precisão

## Causas raiz (auditoria 13 → código)

| Falha | Causa | Onde |
|---|---|---|
| Agenda → feriados/clima | `catalogKeywordHit` / corpus casava “reunião/agenda/semana” com descrição do catálogo | `consult.mjs` `detectRoute` / `catalogKeywordHit` |
| Follow-up ignora foco | Sem `groundContext`; pronomes disparavam `crm_origin_funnel` sem `contactId` | `reasoner` + ausência de `session-context` |
| UTM/tracking → dump funil | Goals só `crm_explore` → `ops_snapshot`; `\butm\b` não casava “UTMs” | `reasoner.interpret` / `planLocal` |
| Cruzar campanhas+Lia+pedidos | `answerCrmIntel` regex de campanha retornava cedo | `context.answerCrmIntel` |
| Sem períodos | Nenhuma tool de janela temporal | novo `periods.mjs` + `compare_periods` |
| Auto-learn poluindo | Todo reasoner gravava `Investigação: pergunta…` | `reasoner` + `memory.recallLearnings` + `learning-auto` |
| Agente = contato | Sem `resolve_entity` / msgs por agente | `crm360` + tools |
| Multi-round = 1 sempre | Plano gordo na 1ª rodada; gaps vazios | `planLocal` magro + slots obrigatórios |

## Arquivos

**Novos:** `server/intel/session-context.mjs`, `server/intel/periods.mjs`, `scripts/test-consult-2.1.mjs`, `docs/CONSULTA-2.1.md`  
**Evoluídos:** `reasoner.mjs`, `tool-registry.mjs`, `crm360.mjs`, `consult.mjs`, `context.mjs`, `memory.mjs`, `learning-auto.mjs`, `orchestrator.mjs`, `ConsultChat.tsx`

## Correções

1. **Grounding** — follow-up vs topic change; herda `contactId`/filtros; deal/origem do foco.
2. **Anti-fallback** — slots obrigatórios; perguntas específicas não completam com `ops_snapshot`; agenda CRM bloqueia catálogo.
3. **Entidades** — `resolve_entity`, `agent_contact_messages`, `agent_performance`.
4. **Períodos** — `compare_periods` com intervalos + Δ% / divisão por zero.
5. **Multi-round** — 1ª rodada magra; 2ª preenche slots (ex.: Lia×Mariana → r=2).
6. **Memória** — auto-learn só evidência forte; recall penaliza `auto-investigation`.

## Testes

```bash
node scripts/test-consult-2.1.mjs   # 12/12
node scripts/test-consult-nl.mjs    # 9/9
node scripts/test-consult-reasoner.mjs  # 13/13
```

## Antes → depois (mesmos critérios duros da auditoria)

| Indicador | 2.0 (audit) | 2.1 |
|---|---:|---:|
| Agenda CRM vs feriados | FAIL | PASS |
| UTM da Fernanda | dump funil | ficha + origem |
| Tracking sem inventar | dump / omisso | “0 clicks” explícito |
| Lia × Mariana | miss | msgs / r=2 |
| Campanhas×Lia×pedidos | crm_intel raso | reasoner cross |
| Período 7d vs 7d | snapshot | compare_periods |
| Follow-up origem/deal | FAIL | PASS (3150 / origem) |
| Inventadas | 0 | 0 |

## Limitações que ainda dependem de dados

- 0 meetings / 0 tracking_clicks / quase sem UTM na base demo.
- Pedido órfão (`contact_id` null) limita campanha×pedido.
- Multi-round só quando há slot faltante de verdade (plano já completo → r=1 é correto, não maquiagem).
