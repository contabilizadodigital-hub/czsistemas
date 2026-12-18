# Progresso

## 18/12/2026
- Revisão das 11 skills feita; resumo enviado ao usuário. Nada implementado ainda.
- Item 1 feito: `src/lib/formatos.ts` (normalizarDocumento, dvCnpj, avisoDocumento, avisoCep) usado em clientes, propostas,
  fechados, Fiscal, NFS-e (Id da DPS segue o XSD `2[0-9A-Z]{14}`), Inter, API v1 e ZapFlow. `site/api/documentos-br.php` para o Portal,
  com teste que compara PHP e TS. Dados de teste com DV errado corrigidos. 118 testes ok, build ok, capturas PC/celular.
- IE não foi feita: a Central não guarda IE e a regra é de cada SEFAZ (precisa da documentação oficial).
- Item 2 (B1) feito: card "Abrir [mês]" no Painel (`src/lib/abrir-mes.ts`, ação `abrirMesAcao`). Prévia exata (transação desfeita),
  confirmação, tudo numa transação, respeita o perfil, auditoria. `transacao` aninhada vira SAVEPOINT. 122 testes, build, capturas PC/celular.
