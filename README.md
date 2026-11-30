# Central CZ Sistemas

Painel único para gerir os produtos da CZ Sistemas:

- **Portal** (área do cliente + admin)
- **Sistema Contábil** (em homologação)
- **Minhas Finanças**

## O que tem

| Módulo | O que faz |
|---|---|
| **Visão geral** | MRR, faturado × recebido, despesas, resultado, atraso, saldo projetado, receita por sistema (6 meses), faturas em atraso, contas a pagar. |
| **Faturamento** | Faturas de todos os sistemas por mês; gera as cobranças das assinaturas (mensal/trimestral/anual) sem duplicar; fatura avulsa; baixa, cancelamento e filtro por sistema/status. |
| **Despesas** | Lançamentos por sistema ou da empresa, por categoria; despesas recorrentes (servidor, licenças, pró-labore…) lançadas mês a mês. |
| **Projeção** | Fluxo de caixa de 1 a 36 meses com cenários pessimista/base/otimista (crescimento, churn, inadimplência, reajuste) e alerta de caixa negativo. |
| **Clientes e assinaturas** | Base unificada dos clientes de todos os sistemas, MRR por cliente, histórico de faturas. |
| **Sistemas** | Status de cada produto, MRR, receita, custo direto e margem. |
| **Integrações** | Webhook assinado (sistemas → Central), sincronização por API (Central → sistemas), API para a área do cliente/admin do Portal e log de eventos. Ver [`docs/INTEGRACAO.md`](docs/INTEGRACAO.md). |

## Rodando

Requer **Node 22.13+** (usa o SQLite nativo do Node, sem dependências nativas).

```bash
npm install
cp .env.example .env      # defina ADMIN_PASSWORD, SESSION_SECRET e CENTRAL_API_KEY
npm run seed              # opcional: dados de demonstração
npm run dev               # http://localhost:3000
```

Em desenvolvimento, sem `ADMIN_PASSWORD`, a senha é `admin`. Em produção (`npm run build && npm start`), `ADMIN_PASSWORD` e `SESSION_SECRET` são obrigatórios.

Testes: `npm test`.

## Estrutura

```
src/lib/db.ts            schema SQLite (valores em centavos) e conexão
src/lib/financeiro.ts    geração de faturas/despesas, indicadores e projeção
src/lib/integracoes.ts   webhook HMAC, sincronização PULL, aplicação de eventos
src/lib/auth.ts          login do painel e chave da API
src/app/(painel)/*       telas
src/app/api/webhooks/*   entrada de eventos dos sistemas
src/app/api/v1/*         API para o Portal
scripts/seed-demo.ts     dados de demonstração
scripts/portal-mock.mjs  Portal falso para testar a sincronização
```

## Próximos passos sugeridos

- Implementar no Portal os webhooks `cliente.upsert`, `assinatura.upsert` e `fatura.paga` (ou as rotas `/central/*`).
- Consumir `/api/v1/clientes/{cpf_cnpj}/financeiro` na área do cliente.
- Quando o Contábil sair de homologação, mudar o status em **Sistemas** e ligar a integração dele.
- Para produção com mais de um servidor, portar `SCHEMA` de `src/lib/db.ts` para Postgres.
