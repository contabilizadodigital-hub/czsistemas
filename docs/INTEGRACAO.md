# Contrato de integração — Central CZ

A Central conversa com cada sistema (Portal, Contábil, Minhas Finanças) de três formas.
Todos os valores monetários podem ser enviados como `valor_centavos` (inteiro, preferido) **ou** `valor` em reais (`189`, `"189,00"`, `"1.234,56"`).
IDs (`id`, `cliente_id`, `assinatura_id`) são os IDs **do sistema de origem**. A Central guarda como `externo_id`.

---

## 1. PUSH: o sistema avisa a Central (webhook) — recomendado

```
POST https://<central>/api/webhooks/{slug}      slug: portal | contabil | minhas-financas
Content-Type: application/json
X-Central-Assinatura: sha256=<HMAC-SHA256 do corpo bruto, em hex, com o segredo do sistema>
```

O segredo é gerado em **Integrações → Gerar segredo**.

Corpo — um evento:
```json
{ "evento": "fatura.paga", "dados": { "id": "F900", "pago_em": "2026-11-09", "forma_pagamento": "pix" } }
```
ou vários (aplicados em ordem):
```json
{ "eventos": [ { "evento": "cliente.upsert", "dados": { ... } }, { "evento": "assinatura.upsert", "dados": { ... } } ] }
```

| Evento | Campos de `dados` (obrigatórios em **negrito**) |
|---|---|
| `cliente.upsert` | **id**, **nome**, documento (CPF/CNPJ, com ou sem máscara), email, telefone, ativo |
| `assinatura.upsert` | **id**, **cliente_id**, **plano**, **inicio** (AAAA-MM-DD), valor/valor_centavos, ciclo (`mensal`/`trimestral`/`anual`), dia_vencimento, fim, status (`ativa`/`suspensa`/`cancelada`) |
| `assinatura.cancelada` | **id**, fim |
| `fatura.upsert` | **id**, **cliente_id**, **vencimento**, valor/valor_centavos, assinatura_id, competencia (AAAA-MM), descricao, status (`pendente`/`paga`/`cancelada`), pago_em, forma_pagamento |
| `fatura.paga` | **id**, pago_em, forma_pagamento |
| `despesa.upsert` | **id**, **descricao**, **vencimento**, valor/valor_centavos, categoria, fornecedor, competencia, status (`a_pagar`/`paga`/`cancelada`), pago_em |
| `despesa.paga` | **id**, pago_em |

Resposta `200` com o resultado de cada evento; `401` assinatura inválida; `422` todos falharam.
Reenviar o mesmo evento é seguro (upsert). Tudo fica no **log de eventos** da tela Integrações.

Se a Central já gerou a fatura da assinatura naquele mês e o Portal envia `fatura.upsert` com o mesmo `assinatura_id` e `competencia`, a Central **vincula** as duas (não duplica).

### Exemplo PHP
```php
$corpo = json_encode(['evento' => 'fatura.paga', 'dados' => ['id' => $fatura->id, 'forma_pagamento' => 'pix']]);
$assinatura = 'sha256=' . hash_hmac('sha256', $corpo, getenv('CENTRAL_WEBHOOK_SECRET'));
$ch = curl_init('https://central.seudominio.com.br/api/webhooks/portal');
curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $corpo, CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ['Content-Type: application/json', "X-Central-Assinatura: $assinatura"]]);
curl_exec($ch);
```

### Exemplo Node
```js
const corpo = JSON.stringify({ evento: "cliente.upsert", dados: { id: "101", nome: "Loja" } });
const sig = "sha256=" + crypto.createHmac("sha256", process.env.CENTRAL_WEBHOOK_SECRET).update(corpo).digest("hex");
await fetch(`${CENTRAL}/api/webhooks/portal`, { method: "POST", body: corpo,
  headers: { "content-type": "application/json", "x-central-assinatura": sig } });
```

---

## 2. PULL: a Central busca no sistema

Configure em **Integrações** a *URL base* e o *token*. Ao clicar em **Sincronizar agora**, a Central chama:

```
GET {url_base}/central/clientes
GET {url_base}/central/assinaturas
GET {url_base}/central/faturas
GET {url_base}/central/despesas      (opcional: se responder 404, é ignorado)
Authorization: Bearer {token}
```

Cada um responde `{ "data": [ ... ] }` (ou só o array) com os mesmos campos da tabela acima.

Se a URL base tiver `{recurso}`, a Central troca pelo nome do recurso em vez de acrescentar `/central/...`. Exemplo (site em PHP, sem regras de reescrita): `https://contabilizadodigital.com/api/central.php?sistema=portal&recurso={recurso}`. Da mesma forma, o login unificado aceita um endereço com `{acao}` (`sso` ou `sso-logout`) no lugar do padrão `{app_url}/api/auth/{acao}`.
Com `SYNC_INTERVAL_MIN` no `.env` da Central, isso roda sozinho a cada N minutos para todos os sistemas com URL configurada.

O **ZapFlow** já implementa essas rotas (`zapflow/server/central-bridge.mjs`): contatos, contratos de cliente, contas a receber e contas a pagar. Veja o README.

O ZapFlow também responde `GET {url_base}/central/fechados`: os leads na etapa **Fechado** do funil comercial (`id`, `nome`, `telefone`, `email`, `documento`, `cidade`, `observacao`, `valor_centavos` da proposta aceita ou do negócio, `proposta`, `fechado_em`). A Central só lê essa lista na tela **Fechados no ZapFlow**; o cadastro do cliente e da assinatura é feito à mão, no clique. Essa rota não entra na sincronização.

E `GET {url_base}/central/origens?de=AAAA-MM-DD`: `{ data: { leads: [...], gastos: [...] } }`, com a origem de cada lead criado a partir da data (`canal`, `fonte`, `meio`, `campanha`, `etapa`, `criado_em`, `fechado_em`, `valor_centavos`) e o gasto com anúncios por canal (das métricas de campanha do Rastreamento). A Central usa na tela **Origem dos clientes**. Também só leitura, fora da sincronização.

E `GET {url_base}/central/contato?id=&doc=&tel=`: `{ data: { id, nome, telefone, etapa, etapa_nome, canal, campanha, criado_em, ultima_mensagem_em, mensagens, recebidas, ultima_mensagem, agenda, propostas } }` (404 se não achar). Procura pelo id do contato (lead que originou o cliente), depois pelo CPF/CNPJ e por fim pelos 8 últimos dígitos do telefone. A Central usa na **ficha do cliente**. Só leitura.

E `GET {url_base}/central/atividade`: `{ data: [{ id, documento, telefone, ultima_recebida_em, ultima_enviada_em, sem_resposta }] }`, um item por contato com mensagens: quando o cliente escreveu pela última vez, quando o escritório escreveu e quantas mensagens do escritório estão sem resposta. A Central usa em **Clientes em risco** (casa pelo lead, CPF/CNPJ ou 8 últimos dígitos do telefone). Só leitura.

E `POST {url_base}/central/enviar` (uma das duas rotas que escrevem): corpo `{ telefone, documento, texto, chave }`. Envia **uma** mensagem de texto pelo WhatsApp conectado ao ZapFlow e a registra na conversa do contato (procurado pelo CPF/CNPJ ou pelos 8 últimos dígitos do telefone) como enviada por "Central do Escritório". A Central só chama depois que a pessoa clica em **Enviar pelo ZapFlow** e confirma o texto na janela. `chave` é única por janela: a mesma chave em até 10 minutos responde `409` e não envia de novo. Respostas: `200 { ok, contato, provider }`, `400` (texto vazio, maior que 4096 caracteres ou telefone inválido), `409` (já enviada), `502` (o WhatsApp não confirmou o envio). Não existe envio em lote nem agendado.

E `POST {url_base}/central/enviar-arquivo`: corpo `{ telefone, documento, texto, chave, arquivo: { nome, tipo: "application/pdf", base64 } }`. Envia **um** PDF (até 5 MB, conferido pelo cabeçalho `%PDF-`) com `texto` como legenda (até 1024 caracteres), com as mesmas regras de chave e registro na conversa. Usada para o boleto com Pix do Inter (Cobrança) e o DANFSe (menu da nota), sempre buscados pela Central no servidor e enviados só depois do **Enviar com PDF** na janela de confirmação, onde a pessoa pode desmarcar o anexo. Por enquanto só funciona com o WhatsApp conectado por QR Code no ZapFlow (Baileys: `document`, `mimetype`, `fileName`, `caption`); com outro provedor responde `502` com essa explicação. Uma versão do ZapFlow sem esta rota responde `404`, e a Central avisa que nada foi enviado.

Para testar sem o Portal real: `npm run portal-mock` e use `http://localhost:4010` / token `teste`.

---

## 3. API da Central para o Portal (área do cliente e admin)

Autenticação: `Authorization: Bearer <CENTRAL_API_KEY>` (definida no `.env` da Central).
**Chame sempre do servidor do Portal**, nunca do navegador do cliente.

| Método | Rota | Uso |
|---|---|---|
| GET | `/api/v1/clientes/{cpf_cnpj}/financeiro` | Área do cliente: assinaturas, faturas, total em aberto e em atraso. Use `?por=externo&sistema=portal` para buscar pelo ID do cliente no Portal. |
| GET | `/api/v1/resumo?competencia=AAAA-MM` | Admin: MRR, faturado, recebido, atraso, despesas, resultado, MRR por sistema. |
| GET | `/api/v1/inadimplentes` | Admin: clientes com faturas vencidas (para bloqueio/cobrança). |
| POST | `/api/v1/faturas/{id}/baixa` | Admin: confirma pagamento. Corpo opcional `{ "pago_em": "AAAA-MM-DD", "forma_pagamento": "pix" }`. |
| GET | `/api/v1/saude` | Monitoramento (sem autenticação). |

Valores retornados sempre em **centavos**.

---

## 4. Login unificado (a Central como porta de entrada)

Com `SSO_SECRET` igual na Central e no sistema, o usuário entra uma vez na Central e abre os sistemas já logado.

**Entrar:** o menu da Central aponta para `/sso/{slug}`, que redireciona para
```
GET {app_url}/api/auth/sso?token=<passe>&next=/
```
O passe é `base64url(JSON).base64url(HMAC-SHA256(SSO_SECRET, parte1))` com
`{ "aud": "{slug}", "acao": "entrar", "email", "nome", "papel", "exp": <agora+60s>, "nonce" }`.
`papel` é o papel da pessoa na Central (`admin`, `financeiro`, `atendimento`, `leitura`). Só recebe passe quem tem o sistema liberado em **Usuários e acessos**.
O sistema deve conferir assinatura, `aud`, `exp` e **recusar nonce repetido**; depois cria/encontra o usuário pelo e-mail, abre a sessão e redireciona para `next` (só caminhos relativos).

**Sair (Central → sistemas):** ao sair, a Central chama `POST {app_url}/api/auth/sso-logout` com `{ "token": <passe com acao "sair"> }`; o sistema encerra as sessões desse usuário.

**Sair (sistema → Central):** o sistema manda o navegador para `GET {central}/sair`, que encerra a Central e avisa os demais sistemas.

O ZapFlow já implementa isso em `zapflow/server/central-sso.mjs`. Para o Portal, basta implementar as mesmas duas rotas e marcar **Login unificado** em Sistemas.
