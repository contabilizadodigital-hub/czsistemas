# Atualizar o site (contabilizadodigital.com) para a Central do Escritório

> **Este pacote só traz arquivos seguros de enviar.** Nenhum deles substitui um arquivo que você já tem
> com conteúdo diferente: ou é **novo**, ou é **idêntico** ao que já está no ar.

## O que vem no zip

| Arquivo | Situação no site | O que fazer |
|---|---|---|
| `api/central-links-api.php` | **Atualizado** (aceita o Portal e os arquivos) | Enviar para `public_html/api/` (substitui o anterior) |
| `api/central-links.php` | **Atualizado** (Portal do cliente) | Enviar para `public_html/api/` (substitui o anterior) |
| `api/link.php` | **Atualizado** (Portal do cliente) | Enviar para `public_html/api/` (substitui o anterior) |
| `api/central-config.exemplo.php` | Só exemplo | Não precisa enviar |
| `CONFERIR.txt` | — | Tamanho e SHA-256 de cada arquivo, para comparar com o que está no ar |

## O que NÃO vem (e não deve ser trocado)

| Arquivo no ar | Por quê |
|---|---|
| `api/central.php` | O do site é outro: delega `?recurso`/`?acao` para `central-escritorio.php` e serve o `action=resumo` do dashboard com `requireAdmin()`. |
| `api/central-escritorio.php` | É onde vive a API com token (`CENTRAL_TOKEN`) da sincronização e o login unificado. Continua igual. |
| `api/central-guard.php` | O do site (1.711 bytes) é mais novo. |
| `api/config.php` | Já termina com `@include_once __DIR__ . '/central-guard.php';`. |
| `admin.html` | O do site é mais novo e **já tem** o botão "Entrar pela Central do Escritório". |
| `.htaccess` | O do site já repassa o `Authorization` e protege `/api/`. |
| `painel/` | Produto separado (veja o fim deste arquivo). |

## Passo a passo

1. **central-config.php** (é o que falta e causa o 401):
   na Central, **Integrações → Site do escritório → Baixar central-config.php**, e envie para `public_html/api/central-config.php`.
   - O arquivo tem 3 linhas `define(...)` com `CENTRAL_URL`, `CENTRAL_TOKEN` e `CENTRAL_SSO_SECRET`, sem espaço sobrando.
   - **Não abra para editar.** Um espaço ou quebra de linha a mais dentro das aspas do token faz o `central-escritorio.php` responder 401.
   - Ele não pode ser gerado fora da Central: o token e o segredo são criados no computador da Central.
2. Envie `api/central-links-api.php` para `public_html/api/`.
3. Na Central, **Integrações → Sincronizar agora** (Portal e Minhas Finanças) e depois **Oportunidades → Propostas → Buscar agora**.
   Se algo faltar, a mensagem diz o quê: "Falta o central-config.php", "Falta o api/central-links-api.php" ou "O site recusou o token".

## Por que um arquivo novo para os links

Antes, a publicação dos links (`?acao=links-...`) ficava dentro do `central.php`. No seu site o `central.php` manda toda
`?acao` para o `central-escritorio.php`, que não conhece essas ações. Agora os links usam só o `central-links-api.php`,
que é independente: lê o mesmo `CENTRAL_TOKEN`, aplica `trim()` nos dois lados e cria só as tabelas `central_links` e
`central_respostas`. Nada do `central.php` nem do `central-escritorio.php` muda.

## Opcional: trim() no central-escritorio.php

Para que um espaço acidental no `central-config.php` não cause 401 também na sincronização, troque na linha 47 do
`api/central-escritorio.php`:

```php
$esperado = cc_const('CENTRAL_TOKEN');
```

por:

```php
$esperado = trim(cc_const('CENTRAL_TOKEN'));
```

O arquivo gerado pela Central já sai sem espaços, então isso é só uma proteção extra.

## Validação de CPF/CNPJ para o Portal (opcional)

`api/documentos-br.php` tem as mesmas regras e mensagens da Central (aceita o CNPJ com letras). No Portal:
`require_once __DIR__ . '/documentos-br.php';` e use `doc_aviso($valor)` (null = ok), `doc_normalizar()` para guardar e `doc_formatar()` para mostrar.
Não substitui nenhum arquivo e não acessa a internet.

## Pix copia e cola para o Portal (opcional)

`api/pix-br.php` (precisa do `documentos-br.php` na mesma pasta) gera e confere o Pix igual à Central:
`pix_gerar($chave, $nome, $cidade, $valorCentavos, $txid)` monta o código estático;
`pix_ler($codigo)` confere um código recebido (estrutura, CRC, moeda, valor) e devolve `ok` e `problemas`.
Não acessa a internet e não registra nada em banco: só monta e lê o texto.

## WhatsApp oficial (Meta) — arquivos novos, só se for usar

Nenhum deles substitui arquivo existente.

| Arquivo | O que faz |
|---|---|
| `api/whatsapp-webhook.php` | Recebe os avisos da Meta, confere o formato da assinatura e guarda numa fila. O ZapFlow busca a fila a cada 15 s e confere a assinatura com o App Secret (que **não** fica no site). |
| `api/zapflow-config.php` | **Não vem no zip.** Baixe no ZapFlow (**Conexões › WhatsApp oficial › Baixar zapflow-config.php**) e envie para `public_html/api/`. Tem só os dois códigos da fila/verificação. |
| `api/zapflow-config.exemplo.php` | Só exemplo. Não precisa enviar. |
| `whatsapp-cadastro/index.html` e `.htaccess` | Página do "Conectar WhatsApp (oficial)" (cadastro incorporado da Meta). O `.htaccess` dessa pasta libera só o SDK do Facebook nela; o `.htaccess` principal do site não muda. |

Na Meta: URL do webhook `https://SEU-SITE/api/whatsapp-webhook.php`, token de verificação = o que está no `zapflow-config.php`,
campos assinados `messages`, `smb_message_echoes`, `history`, `smb_app_state_sync`, `account_update`.

## Painel de crescimento (`painel/`) — fora deste pacote

O `painel/` é um produto separado (métricas de redes, Google, Meta Ads, cliques no WhatsApp). Não é preciso para a Central.
- Usa o **Windsor.ai** para buscar as métricas. O Windsor é **pago** depois do período de teste. Por isso o painel não entra neste pacote.
- Cria só tabelas com prefixo `pc_`: `pc_kv`, `pc_metricas`, `pc_posts`, `pc_sync_log`, `pc_wa_cliques`, `pc_clientes`, `pc_lancamentos`, `pc_tendencias`, `pc_regras`.
- Se quiser colocá-lo no ar, peça o pacote do painel, que traz o `config.example.php` e o trecho da aba para o admin.
