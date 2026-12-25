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
| `fatura.upsert` | **id**, **cliente_id**, **vencimento**, valor/valor_centavos, assinatura_id, competencia (AAAA-MM), descricao, status (`pendente`/`paga`/`cancelada`/`estornada`/`dispensada`), pago_em, forma_pagamento |
| `fatura.paga` | **id**, **pago_em** (AAAA-MM-DD), forma_pagamento |
| `despesa.upsert` | **id**, **descricao**, **vencimento**, valor/valor_centavos, categoria, fornecedor, competencia, status (`a_pagar`/`paga`/`cancelada`/`estornada`/`dispensada`), pago_em |
| `despesa.paga` | **id**, **pago_em** (AAAA-MM-DD) |

Regras de status, competência e datas (desde a migração 023):
- **Status fora da lista ou ausente = "sem informação".** Registro novo entra como pendente (ou a pagar). O que já existe **fica como está na Central**: uma baixa manual ou da conciliação não é desfeita. O resumo da sincronização mostra quantos vieram sem informação.
- `estornada` e `dispensada` saem da cobrança e da fila de notas, como `cancelada`. O status de origem fica guardado em `status_origem`.
- **Pagamento nunca é deduzido.** Não vale "o mês já passou", nem o vencimento, nem a data de hoje. `pago_em` só vale com status `paga`. Paga sem data fica sem data. `fatura.paga` e `despesa.paga` sem `pago_em` são recusados.
- `competencia` precisa ser `AAAA-MM` (aceita `AAAA-MM-DD`). Qualquer outro formato recusa o registro e entra no log; ausente, vale o mês do vencimento. Datas fora de `AAAA-MM-DD` também são recusadas.

Resposta `200` com o resultado de cada evento; `401` assinatura inválida; `422` todos falharam.
Reenviar o mesmo evento é seguro (upsert). Tudo fica no **log de eventos** da tela Integrações.

Se a Central já gerou a fatura da assinatura naquele mês e o Portal envia `fatura.upsert` com o mesmo `assinatura_id` e `competencia`, a Central **vincula** as duas (não duplica).

### Exemplo PHP
```php
$corpo = json_encode(['evento' => 'fatura.paga', 'dados' => ['id' => $fatura->id, 'pago_em' => date('Y-m-d', strtotime($fatura->pago_em)), 'forma_pagamento' => 'pix']]);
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

Só do Portal, a Central lê também as visitas do site (totais por dia; páginas, origens e botões são os 20 primeiros do período pedido):

```
GET {url_base}/central/visitas?de=AAAA-MM-DD&ate=AAAA-MM-DD      (até 400 dias; 404 = arquivo do site antigo)
{ "data": { "de", "ate", "desde": "AAAA-MM-DD" ou null,
  "por_dia":  [{ "dia", "views", "entradas", "whatsapp", "telefone", "contratar", "calculadora" }],
  "paginas":  [{ "pagina", ...mesmas contas }], "origens": [{ "origem", "n" }], "botoes": [{ "botao", "pagina", "n" }] } }
```

Dia sem movimento não vem na lista: depois de `desde` ele vale zero; antes, é "sem dados". Falha aqui não afeta os outros recursos.

Se a URL base tiver `{recurso}`, a Central troca pelo nome do recurso em vez de acrescentar `/central/...`. Exemplo (site em PHP, sem regras de reescrita): `https://contabilizadodigital.com/api/central.php?sistema=portal&recurso={recurso}`. Da mesma forma, o login unificado aceita um endereço com `{acao}` (`sso` ou `sso-logout`) no lugar do padrão `{app_url}/api/auth/{acao}`.
Com `SYNC_INTERVAL_MIN` no `.env` da Central, isso roda sozinho a cada N minutos para todos os sistemas com URL configurada.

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

Para o Portal, basta implementar as mesmas duas rotas e marcar **Login unificado** em Sistemas.

---

## 5. Cz Sistemas (contábil): andamento do fechamento

Só o sistema **contábil** (`slug: contabil`) pode mandar estes eventos. Ele os manda pelo webhook da seção 1 (`POST /api/webhooks/contabil`, assinado). Outro sistema recebe o erro "só é aceito do sistema contábil".
A Central **só registra o que o Cz avisou**. Ela não transmite nada e não manda nada ao cliente. A marcação manual na Central continua valendo.

**Cliente:** mande `documento` (CPF/CNPJ, com ou sem máscara; é o preferido) **ou** `cliente_id`, que é o id do cliente no Cz e exige um `cliente.upsert` enviado antes.
**Obrigação:**
- `obrigacao` é a **sigla do catálogo da Central** (Obrigações › Tipos e prazos, ex.: `PGDAS-D`, `DCTFWeb`, `EFD-Contrib`, `FGTS`). Maiúsculas e minúsculas tanto faz.
- `competencia` vem como `AAAA-MM`, `AAAA-Tn` (trimestral) ou `AAAA` (anual).
- A tarefa precisa existir na Central: ela é gerada em Obrigações › Lista. Se não existir, o evento volta com erro e nada é criado.
**Datas:** `AAAA-MM-DD`. Se a data faltar, vale o dia em que o evento chegou.
**PDFs:** vão em `{ "nome": "arquivo.pdf", "base64": "..." }`, com no máximo 3 MB cada e 12 MB por chamada. A Central confere o cabeçalho `%PDF-`. O base64 **não** vai para o log de eventos.

| Evento | Campos de `dados` (obrigatórios em **negrito**) | O que a Central faz |
|---|---|---|
| `obrigacao.pronta` | **documento/cliente_id**, **obrigacao**, **competencia**, arquivo (nome do arquivo gerado: SPED, DCTFWeb etc.), em | Situação "Pronta para transmitir". A tarefa passa de "A fazer" para "Em andamento". Se a obrigação já foi entregue, não volta atrás. |
| `obrigacao.entregue` | **documento/cliente_id**, **obrigacao**, **competencia**, **recibo** (número do recibo/protocolo), entregue_em, arquivo, recibo_pdf `{nome, base64}` | Situação "Entregue". A tarefa fica concluída por "Cz Sistemas (recibo)" na data da entrega, com o recibo anexado. Uma tarefa dispensada continua dispensada. |
| `guia.gerada` | **documento/cliente_id**, **pdf** `{nome, base64}`, tipo (`DAS`, `DAS-MEI`, `DARF`, `FGTS`, `DAE`, `DAM`, `GPS`, `outra`), competencia (`AAAA-MM`), valor/valor_centavos, vencimento, linha_digitavel, pix, obrigacao | A guia entra em Obrigações › Guias **para conferir**, igual ao upload. A linha digitável e o Pix são conferidos; se não conferirem, ficam de fora e viram aviso. O mesmo PDF reenviado não duplica. |
| `fechamento.etapa` | **documento/cliente_id**, **competencia** (`AAAA-MM`), **etapa** (`lancado` ou `apurado`), em | Marca a etapa no Obrigações › Fechamento. |
| `resumo.mes` | **documento/cliente_id**, **competencia** (`AAAA-MM`), faturamento_centavos, impostos_centavos, lucro_centavos (pelo menos um) | Guarda o resumo do mês. Ele aparece no Portal do cliente com a comparação com o mês anterior. Reenviar atualiza. |

Exemplo:
```json
{ "eventos": [
  { "evento": "fechamento.etapa", "dados": { "documento": "11.444.777/0001-61", "competencia": "2026-11", "etapa": "apurado", "em": "2026-12-12" } },
  { "evento": "obrigacao.entregue", "dados": { "documento": "11444777000161", "obrigacao": "PGDAS-D", "competencia": "2026-11",
    "recibo": "07.20.26334.1234567-8", "entregue_em": "2026-12-15", "recibo_pdf": { "nome": "recibo.pdf", "base64": "JVBERi0..." } } }
] }
```

**Leitura pela Central:** em vez do webhook (ou junto com ele), o Cz pode responder `GET {url_base}/central/andamento` com `{ "data": [ { "evento": "...", "dados": { ... } } ] }`, nos mesmos formatos da tabela. A Central lê isso no **Sincronizar agora** (e na sincronização automática). Se responder 404, o passo é ignorado. Reaplicar um item é seguro: tudo é atualização, e guia repetida não duplica.

**Etapas do Fechamento** (uma linha por cliente, competência = mês anterior ao do prazo):

| Etapa | De onde vem |
|---|---|
| documentos recebidos | Lista de documentos do mês, em Documentos |
| lançado | `fechamento.etapa` = `lancado`, ou marcado à mão |
| apurado | `fechamento.etapa` = `apurado`, ou marcado à mão |
| guias geradas | Uma guia confirmada para cada obrigação que tem guia (PGDAS-D, DAS-MEI, FGTS, DCTFWeb, PIS/COFINS, IRPJ/CSLL) |
| guias enviadas | Cada guia confirmada foi enviada: o envio pelo WhatsApp da Central é registrado sozinho, ou você clica em "Marcar como enviada" |
| concluído | Todas as tarefas do mês concluídas ou dispensadas |

---

## 6. Arquivos dos clientes (WhatsApp, Portal) e o Cz

**WhatsApp da Central:** os documentos e fotos ficam na conversa (até 5 MB cada). Em Documentos › Arquivos recebidos › **Buscar no WhatsApp** eles entram na fila para conferir.

**Portal (empurrando):**
- O evento é `arquivo.recebido`, mandado pelo webhook da seção 1. Só o `portal` pode mandá-lo.
- **Obrigatórios:** `nome` e `base64`.
- **Opcionais:** `id`, `mime`, `documento` (CPF/CNPJ do cliente), `telefone`, `legenda` e `recebido_em`.
- O base64 não vai para o log. O mesmo arquivo reenviado não duplica.

**Na Central:**
- O arquivo entra **para conferir**. A Central sugere o cliente (pelo CPF/CNPJ ou pelos 8 últimos dígitos do telefone), o tipo (nota, extrato, folha, guia, outro) e o item do checklist do mês.
- A pessoa confirma em lote. Então:
  - o item do checklist fica "recebido";
  - uma guia em PDF vai para Obrigações › Guias, para conferir;
  - um extrato fica disponível para o Cz.

**Cz (conciliação):**
- Usa a chave da API do Portal (`Authorization: Bearer`, seção 3).
- `GET /api/v1/cz/pendentes` → `{ extratos: [{ id, cliente_documento, cliente, nome, mime, base64, recebido_em, mes }] }`. Vem no máximo 50 por vez.
- O mesmo `GET` traz também `notas`: NF-e baixadas da SEFAZ **em produção**, no formato `[{ id, cliente_documento, cliente, tipo (resumo|completa|evento), direcao (emitida|recebida), chave, emitida_em, valor_centavos, situacao, schema_xml, xml }]`. O XML vem como a SEFAZ entregou.
- `POST /api/v1/cz/recebidos` com `{ extratos: [ids], notas: [ids] }` → o que foi confirmado não volta mais.

## 7. NF-e dos clientes (SEFAZ, Distribuição DF-e)

- **Regras:** NT 2014.002 v1.40 (docs/fontes). Usa SOAP 1.1 com `nfeDistDFeInteresse`/`nfeDadosMsg`, `distDFeInt` versão 1.01 e `distNSU/ultNSU`.
- **Endereços (Portal Nacional da NF-e › Relação de Serviços Web, Ambiente Nacional):**
  - Produção: `https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx`
  - Homologação: `https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx`
- **Ambiente:** começa em homologação. A troca é só manual, em Configurações › Fiscal › NF-e dos clientes, com confirmação.
- **Certificado:** conexão mTLS com o A1 do próprio cliente. Ele fica guardado criptografado (AES-256-GCM, mesma chave do certificado do escritório) e é recusado se for de outro CPF/CNPJ.
- **Quando consulta:** só no clique, pela ficha do cliente ou por Documentos › Arquivos recebidos (em lote, com confirmação).
- **Espera:** continua do último `ultNSU` até o `maxNSU` (no máximo 20 páginas). Com 137, 656 ou `ultNSU = maxNSU`, espera 1 hora.
- **Checklist:** marca como recebido o item de notas do mês de emissão: "compra" para as recebidas, "venda/serviço" para as emitidas.
- **Opcional:** `NFE_CA` (arquivo PEM ou texto) para confiar numa cadeia extra no TLS do servidor da SEFAZ. `NFE_DIST_URL` só para testes.
- **A conferir na homologação:**
  - o cabeçalho `SOAPAction` (`http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse`), que a NT não mostra;
  - se o Node aceita a cadeia TLS do servidor.
- **Não faz:** manifestação do destinatário (ciência da operação), que é o que libera o XML completo das notas recebidas. Por isso, para as recebidas, vem o resumo (`resNFe`).
- **NFS-e (ADN):** aguardando a documentação da API. O Swagger exige certificado e o manual não traz os campos.


## 8. Portal do cliente (pelo site)

- **Mesma solução dos links públicos (A2).** A Central publica no site uma página por cliente (`{site}/api/link.php?t=TOKEN`). O token tem 32 caracteres aleatórios. Só a Central publica, sempre no clique:
  - ficha do cliente › Portal do cliente › **Publicar Portal**;
  - Obrigações › Guias › **Publicar marcadas no Portal** (ou ⋯ › Publicar no Portal).
- **O que o cliente vê:**
  - O que fazer: as guias a pagar e os documentos do mês que faltam.
  - Guias publicadas: Pix copia e cola, código de barras, PDF e situação (a pagar, vence hoje, vencida, paga).
  - Andamento do mês: até 5 etapas tiradas do Fechamento.
  - Enviar documentos.
  - Documentos da empresa: contrato social, cartão CNPJ, alvará e as certidões salvas em Vencimentos.
  - Resumo do mês, com os dados do Cz (`resumo.mes`).
  - A página não traz CPF/CNPJ nem dados internos.
- **Arquivos da página:**
  - `links-publicar` aceita `tipo: "portal"` e `arquivos: [{ chave, nome, mime, base64 }]`.
  - A lista substitui todos os arquivos daquele token (tabela `central_arquivos`).
  - `links-remover` também apaga os arquivos.
- **Envio do cliente:**
  - Tipos aceitos: PDF, XML, OFX, CSV, TXT, planilha ou foto, até 5 MB. O conteúdo é conferido, não só a extensão.
  - Vira uma resposta `tipo: "arquivo"` (`dados: { nome, mime, item }` + `arquivo` em base64).
  - A Central busca em Documentos › Arquivos recebidos › **Buscar no Portal** (ou na sincronização). O arquivo entra na fila para conferir, já com o cliente do link.
- **Paga e avisos:**
  - "Marcar como paga" é feito na Central (⋯ da guia) e atualiza o Portal.
  - Os avisos de vencimento (guias que vencem em até 3 dias) são preparados em Obrigações › Guias e enviados pelo WhatsApp só depois da confirmação.
- **Arquivos do site para atualizar:** `api/central-links.php`, `api/central-links-api.php` e `api/link.php`. O `ping` responde `versao: 2`.

## 9. Autoatendimento no WhatsApp (modo sugestão)

- **De onde vem.** Das conversas do WhatsApp da Central: mensagens recebidas que parecem um pedido padrão (2ª via do boleto, guia, documentos que faltam, certidão, informe de rendimentos) e que você ainda não respondeu. O histórico antigo não conta.
- **A Central sugere.** Relacionamento › Pedidos do WhatsApp  › **Buscar no WhatsApp**.
  - O cliente é identificado pelo CPF/CNPJ ou pelos 8 últimos dígitos do telefone. Sem identificação, dá para escolher no ⋯.
  - A resposta é montada com o que a Central já tem, sempre atual:
    - boleto: faturas em aberto, com o Pix e o código de barras do Inter quando houver;
    - guia: guias confirmadas e não pagas, com o Pix ou o código de barras;
    - documentos: o que falta no checklist do mês;
    - certidão: as certidões válidas salvas em Vencimentos;
    - informe: só confirma o recebimento.
  - Com o Portal publicado, a resposta traz o link.
- **Você envia.** O texto pode ser editado. Enviar resposta → janela de confirmação → a mensagem sai pelo WhatsApp da Central. Também dá para Descartar. Nada é respondido sozinho, e nada é emitido nem gerado.
