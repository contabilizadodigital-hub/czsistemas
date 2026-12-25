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
| `api/central-escritorio.php` | É onde vive a API com token (`CENTRAL_TOKEN`) da sincronização e o login unificado. Há uma versão corrigida, enviada à parte (veja abaixo). |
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

## central-escritorio.php corrigido

`site/api/central-escritorio.php` é a cópia do arquivo que está no ar, com quatro correções na parte da sincronização e o recurso `visitas`
(o login unificado não mudou). Ele **não** entra no `subir-no-site.zip`: é enviado à parte, trocando o que está no ar.

- Despesa só vai como paga com registro de pagamento (antes ia com a data inventada do dia 1º). Sem registro, a Central
  considera paga, sem data, porque o escritório só lança no Portal o que já pagou.
- Honorário cancelado, estornado ou dispensado vai com o status certo (antes ia como pendente).
- Honorário pago sem data registrada vai sem data (antes ia com o vencimento).
- Espaço a mais no `central-config.php` não causa mais 401.
- `recurso=visitas`: totais do contador do site (`site_visitas`) para a Central, com as mesmas contas do admin. Sem ele, a Central mostra "Falta atualizar o arquivo do site".

## Validação de CPF/CNPJ para o Portal (opcional)

`api/documentos-br.php` tem as mesmas regras e mensagens da Central (aceita o CNPJ com letras). No Portal:
`require_once __DIR__ . '/documentos-br.php';` e use `doc_aviso($valor)` (null = ok), `doc_normalizar()` para guardar e `doc_formatar()` para mostrar.
Não substitui nenhum arquivo e não acessa a internet.

## Pix copia e cola para o Portal (opcional)

`api/pix-br.php` (precisa do `documentos-br.php` na mesma pasta) gera e confere o Pix igual à Central:
`pix_gerar($chave, $nome, $cidade, $valorCentavos, $txid)` monta o código estático;
`pix_ler($codigo)` confere um código recebido (estrutura, CRC, moeda, valor) e devolve `ok` e `problemas`.
Não acessa a internet e não registra nada em banco: só monta e lê o texto.

## Arquivos que não são mais usados

Desde a Central 0.5.0 o WhatsApp é conectado direto na Central, por QR Code. Se você chegou a enviar para o site
`api/whatsapp-webhook.php`, `api/zapflow-config.php` e a pasta `whatsapp-cadastro/`, eles não fazem mais nada e podem ser apagados do site.

## Painel de crescimento (`painel/`) — fora deste pacote

O `painel/` é um produto separado (métricas de redes, Google, Meta Ads, cliques no WhatsApp). Não é preciso para a Central.
- Na Central ele vem desligado. Depois de instalar, ligue em **Integrações › Ligar outra integração › Painel de marketing**.
- Usa o **Windsor.ai** para buscar as métricas. O Windsor é **pago** depois do período de teste. Por isso o painel não entra neste pacote.
- Cria só tabelas com prefixo `pc_`: `pc_kv`, `pc_metricas`, `pc_posts`, `pc_sync_log`, `pc_wa_cliques`, `pc_clientes`, `pc_lancamentos`, `pc_tendencias`, `pc_regras`.
- Se quiser colocá-lo no ar, peça o pacote do painel, que traz o `config.example.php` e o trecho da aba para o admin.
