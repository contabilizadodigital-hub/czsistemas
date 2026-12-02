# Rastreamento e aquisição

Fonte: `server/tracking.mjs`, UI `TrackingModule.tsx`, campos `contacts.origin_*`.

## Como o lead entra (fluxo real)

1. Cria-se `tracking_links` (slug, UTM source/medium/campaign/content/term, investment, message).
2. Visitante abre `/r/:slug`.
3. Sistema cria `tracking_clicks` com `ref` tipo `ZFxxxxx`, grava UTMs, gclid/fbclid, referrer, UA.
4. Redirect para `wa.me/<número>?text=... (cód. ZFxxxxx)`.
5. Cliente manda primeira mensagem no WhatsApp contendo o código.
6. `attributeFromText` (chamado no inbound AI) liga click→contact e preenche origin_* **first-touch** se vazio.

## Origem identificada

| Campo contato | Origem |
|---|---|
| origin_source/medium/campaign/content/term | UTM do click |
| origin_gclid | gclid ou fbclid resumido no campo |
| origin_ref | código ZF |
| origin_at | created_at do click |

`channelOf()` classifica google_ads, meta_ads, organics, etc. para overview.

## Campanhas / anúncios

- “Campanha” = string `campaign` no link/click + `origin_campaign` no contato.
- Não há tabela `ads` / sync Meta Ads API / Google Ads API de leitura.
- Export CSV offline Google Ads existe no módulo tracking.

## Conversão

- Overview agrega cliques, leads atribuídos, wins (`stage=fechado` ou orders), receita.
- Relação campanha→lead→pedido: via `orders.contact_id` + origin do contact (Consulta `topCampaigns`).

## O que existe vs não

| Existe | Não encontrado |
|---|---|
| Links + clicks + first-touch WA | Pixel JS avançado multi-evento completo além do snippet básico |
| UTM + gclid/fbclid capture | API oficial de anúncios puxando spend automaticamente (só campo investment manual no link) |
| Atribuição no inbound | Multi-touch attribution |
| Overview / CSV | Server-side GTM enterprise |

## Config

`tracking_config` em settings: `publicBaseUrl`, `waNumber`, `defaultMessage`.
