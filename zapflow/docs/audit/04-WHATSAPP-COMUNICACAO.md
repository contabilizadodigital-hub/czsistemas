# WhatsApp e comunicação

Fonte principal: `server/baileys.mjs`, rotas em `server/index.mjs`, TTS `server/voice.mjs`.

## Conexão

- Biblioteca: `@whiskeysockets/baileys`.
- Auth multifile: `data/baileys-auth/`.
- Fluxo: `connectWhatsApp()` → QR (`qrDataUrl`) → status `disconnected|connecting|qr|connected`.
- HTTP: `GET/POST /api/whatsapp/status|connect|disconnect`.

**Limitação:** ao desconectar, há flag de reconnect, mas **não** há loop automático comprovado chamando `connectWhatsApp()` de novo após queda.

## Recepção

- Evento `messages.upsert` tipo `notify`.
- Ignora: `fromMe`, grupos `@g.us`, `status@broadcast`.
- Corpo: conversation / extendedText / caption de imagem.
- **Mídia/áudio sem caption:** body vazio → mensagem ignorada (sem STT inbound).

## Armazenamento

1. Resolve/cria `contacts` por telefone normalizado.
2. Insert `messages` (`sender='client'`, `meta_json.waId`).
3. Atualiza `last_message_at`.
4. Se `ai_config.autoReply !== false` → `processIncomingMessage` → envia texto.

## Envio

- `sendWhatsAppText(phone, text)` → JID `{phone}@s.whatsapp.net`.
- `sendWhatsAppAudio` para áudio gerado.
- Usado por Inbox, MCP, Pix, propostas.

## Identificação de clientes

- Chave: `contacts.phone` UNIQUE.
- Atribuição de campanha: código `ZFxxxxx` no texto → `attributeFromText` (`tracking.mjs`).

## Templates

- Não há motor de templates WhatsApp Business Cloud.
- “Templates” de produto/pitch existem no catálogo/propostas, não como HSM Meta.

## Webhooks

- **Não** há webhook HTTP inbound do WhatsApp Cloud.
- Canal = socket Baileys persistente.

## Áudio

| Direção | Comportamento |
|---|---|
| Outbound TTS | `voice.mjs`: builtin MsEdgeTTS, elevenlabs, openai, voicestudio |
| Inbound | Sem transcrição automática |
| `autoVoiceReply` | Setting existe; **não** usado no inbound WA |

Arquivos em `data/audio/`, servidos em `/api/audio` (sem auth).

## Histórico

- Tabela `messages` por `contact_id`.
- Inbox carrega via bootstrap/APIs de contato.
- Consulta Context Engine lê últimas msgs (limite).

## Provedor

- Baileys (não-oficial) — risco de ban/quebra de sessão inerente ao modelo.
- Número efetivo depende da sessão autenticada.

## Limitações (confirmadas no código)

- Sem multi-device enterprise / filas de atendimento humanas avançadas.
- Sem labels/broadcast API Meta.
- Sem reconstrução de mídia rica no CRM.
- Grupo ignorado.
