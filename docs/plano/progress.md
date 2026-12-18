# Progresso

## 18/12/2026
- Revisão das 11 skills feita; resumo enviado ao usuário. Nada implementado ainda.
- Item 1 feito: `src/lib/formatos.ts` (normalizarDocumento, dvCnpj, avisoDocumento, avisoCep) usado em clientes, propostas,
  fechados, Fiscal, NFS-e (Id da DPS segue o XSD `2[0-9A-Z]{14}`), Inter, API v1 e ZapFlow. `site/api/documentos-br.php` para o Portal,
  com teste que compara PHP e TS. Dados de teste com DV errado corrigidos. 118 testes ok, build ok, capturas PC/celular.
- IE não foi feita: a Central não guarda IE e a regra é de cada SEFAZ (precisa da documentação oficial).
- Item 2 (B1) feito: card "Abrir [mês]" no Painel (`src/lib/abrir-mes.ts`, ação `abrirMesAcao`). Prévia exata (transação desfeita),
  confirmação, tudo numa transação, respeita o perfil, auditoria. `transacao` aninhada vira SAVEPOINT. 122 testes, build, capturas PC/celular.
- Item 3 (B2) feito: `src/lib/indices-bcb.ts` (SGS 433/188/189, últimos 12, produto das variações), botão "Atualizar pelo Banco Central"
  em Reajuste › Índice e mensagem, mantém o último valor se falhar. Testes com fetch falso; formato conferido com respostas reais.
  A API real passou a recusar o servidor na nuvem (WAF, 403/304) depois de algumas consultas: homologar no PC (roteiro §11).
- Item 4 (B3) feito: passo a passo em 4 etapas com desenhos próprios no link (Central `/p/[token]` e site `link.php`),
  texto resumido das 7 etapas oficiais em gov.br/governodigital (Assinatura Eletrônica). Botão "Tive dificuldade / prefiro assinar
  de outro jeito" → resposta `contrato_ajuda` → Meu dia › Propostas; "Já falei com o cliente". Dias sem retorno na proposta e na lista,
  lembrete pronto a partir de 2 dias. Migração 014 reversível. 129 testes (inclui o PHP de verdade), build, capturas PC/celular.
