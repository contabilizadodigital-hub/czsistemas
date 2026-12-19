import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import makeWASocket, { DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion, downloadMediaMessage } from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { handleInboundMessage } from './inbound.mjs';
import { guardarArquivoRecebido, LIMITE_ARQUIVO } from './central-bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AUTH_DIR = path.resolve(process.env.ZAPFLOW_DATA_DIR || path.resolve(__dirname, '..', 'data'), 'baileys-auth');

let sock = null;
let status = 'disconnected'; // 'disconnected' | 'connecting' | 'qr' | 'connected'
let qrDataUrl = null;
let connectedUser = null;
let lastError = null;
let reconnectTries = 0;
let manualStop = false;

export function getWhatsAppStatus() {
  return {
    status,
    qrDataUrl,
    connectedUser,
    lastError,
  };
}

export async function connectWhatsApp() {
  if (status === 'connecting' || status === 'connected') {
    return getWhatsAppStatus();
  }
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  manualStop = false;
  status = 'connecting';
  qrDataUrl = null;
  lastError = null;

  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    sock = makeWASocket({
      version,
      auth: state,
      printQRInTerminal: false,
      logger: pino({ level: 'silent' }),
      browser: ['ZapFlow OS', 'Chrome', '1.0.0'],
      syncFullHistory: false,
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        status = 'qr';
        try {
          qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 1 });
        } catch (err) {
          lastError = err.message;
        }
      }
      if (connection === 'open') {
        status = 'connected';
        reconnectTries = 0;
        qrDataUrl = null;
        lastError = null;
        connectedUser = {
          id: sock?.user?.id || '',
          name: sock?.user?.name || 'WhatsApp Conectado',
        };
      }
      if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode;
        const shouldReconnect = code !== DisconnectReason.loggedOut;
        status = 'disconnected';
        qrDataUrl = null;
        connectedUser = null;
        sock = null;
        if (code === DisconnectReason.loggedOut) {
          lastError = 'Sessão desconectada no celular. Clique em Conectar para gerar novo QR.';
        } else if (shouldReconnect && !manualStop) {
          // 515 (restartRequired) é normal logo depois de ler o QR: reconecta sozinho.
          lastError = code === DisconnectReason.restartRequired ? null : `Conexão interrompida (código ${code || 'desconhecido'}). Reconectando…`;
          reconnectTries += 1;
          const wait = Math.min(30_000, 1000 * 2 ** Math.min(reconnectTries, 5));
          setTimeout(() => connectWhatsApp().catch(() => {}), code === DisconnectReason.restartRequired ? 500 : wait);
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      for (const m of messages) {
        if (!m.message || m.key.fromMe) continue;
        const remoteJid = m.key.remoteJid || '';
        if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast') continue;

        // Arquivo (documento ou foto): guarda para a Central buscar em Documentos › Arquivos recebidos. Nada é respondido por isso.
        const midia = m.message.documentMessage || m.message.documentWithCaptionMessage?.message?.documentMessage || m.message.imageMessage;
        if (midia) {
          const pn = remoteJid.endsWith('@lid') ? m.key.senderPn || remoteJid : remoteJid;
          try {
            if (Number(midia.fileLength || 0) <= LIMITE_ARQUIVO) {
              const dados = await downloadMediaMessage(m, 'buffer', {});
              const r = guardarArquivoRecebido({ phone: pn.replace(/[:@].+$/, ''), nome: midia.fileName || (m.message.imageMessage ? 'foto.jpg' : 'arquivo'),
                mime: midia.mimetype, dados, legenda: midia.caption });
              if (!r.ok) console.warn('[baileys] arquivo recebido ignorado:', r.motivo);
            } else console.warn('[baileys] arquivo recebido maior que 5 MB: ignorado');
          } catch (err) {
            console.error('[baileys] não consegui baixar o arquivo recebido:', err?.message || err);
          }
        }

        const body =
          m.message.conversation ||
          m.message.extendedTextMessage?.text ||
          m.message.imageMessage?.caption ||
          '';
        if (!body.trim()) continue;

        // Contas novas chegam como @lid: o número real vem em senderPn.
        const pnJid = remoteJid.endsWith('@lid') ? m.key.senderPn || remoteJid : remoteJid;
        const phone = pnJid.replace(/[:@].+$/, '');
        try {
          await handleInboundMessage({
            phone,
            name: m.pushName,
            text: body,
            waId: m.key.id,
            send: async (text) => {
              if (sock && status === 'connected') await sock.sendMessage(remoteJid, { text });
            },
          });
        } catch (err) {
          console.error('[baileys] erro ao processar mensagem:', err?.message || err);
        }
      }
    });
  } catch (err) {
    status = 'disconnected';
    lastError = err.message;
  }

  return getWhatsAppStatus();
}

export async function disconnectWhatsApp(wipeSession = false) {
  manualStop = true;
  try {
    if (sock) {
      await sock.logout().catch(() => {});
      sock.end(undefined);
    }
  } catch {}
  sock = null;
  status = 'disconnected';
  qrDataUrl = null;
  connectedUser = null;
  if (wipeSession && fs.existsSync(AUTH_DIR)) {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  }
  return getWhatsAppStatus();
}

export async function sendWhatsAppText(phone, text) {
  const clean = String(phone || '').replace(/\D/g, '');
  if (!sock || status !== 'connected') {
    return { sentViaWhatsApp: false, reason: 'WhatsApp não conectado (salvo na inbox local).' };
  }
  try {
    await sock.sendMessage(`${clean}@s.whatsapp.net`, { text });
    return { sentViaWhatsApp: true };
  } catch (err) {
    return { sentViaWhatsApp: false, reason: err.message };
  }
}

/** Envia um documento (ex.: PDF) com legenda. Campos conforme AnyMediaMessageContent do Baileys: document, mimetype, fileName, caption. */
export async function sendWhatsAppDocument(phone, buffer, { fileName = 'documento.pdf', mimetype = 'application/pdf', caption = '' } = {}) {
  const clean = String(phone || '').replace(/\D/g, '');
  if (!sock || status !== 'connected') {
    return { sentViaWhatsApp: false, reason: 'WhatsApp não conectado.' };
  }
  try {
    await sock.sendMessage(`${clean}@s.whatsapp.net`, { document: buffer, mimetype, fileName, caption: caption || undefined });
    return { sentViaWhatsApp: true };
  } catch (err) {
    return { sentViaWhatsApp: false, reason: err.message };
  }
}

export async function sendWhatsAppAudio(phone, filePath) {
  const clean = String(phone || '').replace(/\D/g, '');
  if (!sock || status !== 'connected') {
    return { sentViaWhatsApp: false, reason: 'WhatsApp não conectado (áudio salvo na conversa local).' };
  }
  try {
    const buf = fs.readFileSync(filePath);
    await sock.sendMessage(`${clean}@s.whatsapp.net`, {
      audio: buf,
      mimetype: 'audio/mpeg',
      ptt: true,
    });
    return { sentViaWhatsApp: true };
  } catch (err) {
    return { sentViaWhatsApp: false, reason: err.message };
  }
}
