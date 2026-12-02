# Central do Escritório — CZ Sistemas

Painel único do escritório para gerir os sistemas da CZ:

- **Portal** (área do cliente + admin)
- **Sistema Contábil** (em homologação)
- **Minhas Finanças**
- **ZapFlow** (WhatsApp, CRM, funil, agenda e financeiro operacional) — código em [`zapflow/`](zapflow/)

## O que tem

| Módulo | O que faz |
|---|---|
| **Visão geral** | MRR, faturado × recebido, despesas, resultado, atraso, saldo projetado, receita por sistema (6 meses), faturas em atraso, contas a pagar. |
| **Faturamento** | Faturas de todos os sistemas por mês; gera as cobranças das assinaturas (mensal/trimestral/anual) sem duplicar; fatura avulsa; baixa, cancelamento e filtro por sistema/status. |
| **Despesas** | Lançamentos por sistema ou da empresa, por categoria; despesas recorrentes (servidor, licenças, pró-labore…) lançadas mês a mês. |
| **Projeção** | Fluxo de caixa de 1 a 36 meses com cenários pessimista/base/otimista (crescimento, churn, inadimplência, reajuste) e alerta de caixa negativo. |
| **Clientes e assinaturas** | Base unificada dos clientes de todos os sistemas, MRR por cliente, histórico de faturas. |
| **Sistemas** | Status de cada produto, MRR, receita, custo direto e margem; endereço de cada sistema para abrir direto pelo menu. |
| **Integrações** | Webhook assinado (sistemas → Central), sincronização por API (manual ou automática), API para a área do cliente/admin do Portal e log de eventos. Ver [`docs/INTEGRACAO.md`](docs/INTEGRACAO.md). |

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

## ZapFlow (atendimento e CRM)

O ZapFlow fica em `zapflow/` e roda como um serviço separado (porta 4180). Ele envia o financeiro dele para a Central.

```bash
npm run zapflow:install
npm run zapflow:build
CENTRAL_TOKEN=um-token-forte npm run zapflow:start      # http://127.0.0.1:4180
```

Na Central:
1. **Integrações → ZapFlow**: URL base `http://127.0.0.1:4180/api` e token igual ao `CENTRAL_TOKEN`. Clique em **Sincronizar agora** (ou defina `SYNC_INTERVAL_MIN`).
2. **Sistemas → ZapFlow → Editar**: em "Endereço para abrir o sistema", coloque `http://127.0.0.1:4180`. Ele aparece no menu em **Abrir sistemas**.

O que vem do ZapFlow:

| ZapFlow | Central |
|---|---|
| Contatos com contrato ou recebimento | Clientes |
| Contratos de cliente recorrentes | Assinaturas (entram no MRR e na projeção) |
| Contas a receber | Faturas (vendas sem contato vão para "Vendas avulsas (ZapFlow)") |
| Contas a pagar | Despesas do sistema ZapFlow |

### Login unificado

Um login só para o escritório: entre na Central e abra o ZapFlow pelo menu já logado. Quem abrir o ZapFlow direto é levado ao login da Central e volta para dentro dele. Sair de qualquer um encerra os dois.

```bash
# .env da Central
SSO_SECRET=<openssl rand -hex 32>
CENTRAL_ADMIN_NOME=Seu nome
CENTRAL_ADMIN_EMAIL=voce@escritorio.com.br

# ao iniciar o ZapFlow
SSO_SECRET=<mesmo valor> CENTRAL_URL=http://127.0.0.1:3000 CENTRAL_TOKEN=... npm run zapflow:start
```

No primeiro acesso, o ZapFlow cria a conta com o nome e e-mail acima. Se a Central estiver fora do ar, o login próprio do ZapFlow continua em `http://127.0.0.1:4180/?local=1`. O passe vale 60 segundos e só pode ser usado uma vez.

O token `CENTRAL_TOKEN` só dá acesso de leitura às rotas `/api/central/*` do ZapFlow. O ZapFlow é open source (licença MIT, em `zapflow/LICENSE`).

## Estrutura

```
src/lib/db.ts            schema SQLite (valores em centavos) e conexão
src/lib/financeiro.ts    geração de faturas/despesas, indicadores e projeção
src/lib/integracoes.ts   webhook HMAC, sincronização PULL, aplicação de eventos
src/lib/auth.ts          login do painel e chave da API
src/lib/sync-automatico.ts  sincronização periódica (SYNC_INTERVAL_MIN)
src/lib/sso.ts           login unificado (passes assinados, saída única)
src/app/(painel)/*       telas
src/app/api/webhooks/*   entrada de eventos dos sistemas
src/app/api/v1/*         API para o Portal
scripts/seed-demo.ts     dados de demonstração
scripts/portal-mock.mjs  Portal falso para testar a sincronização
zapflow/                 ZapFlow (servidor Express + React); ponte em zapflow/server/central-bridge.mjs, login em central-sso.mjs
```

## Próximos passos sugeridos

- Implementar no Portal os webhooks `cliente.upsert`, `assinatura.upsert` e `fatura.paga` (ou as rotas `/central/*`).
- Consumir `/api/v1/clientes/{cpf_cnpj}/financeiro` na área do cliente.
- Quando o Contábil sair de homologação, mudar o status em **Sistemas** e ligar a integração dele.
- Para produção com mais de um servidor, portar `SCHEMA` de `src/lib/db.ts` para Postgres.
