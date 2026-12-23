import type { AnyMessageContent, WAMessage } from "@whiskeysockets/baileys";
import type { Fabrica } from "./motor.ts";
import { lerLids, lerMensagem } from "./mensagens.ts";
import { estadoDaSessao } from "./sessao.ts";

/**
 * Ligação com o WhatsApp pelo Baileys (biblioteca aberta, sem custo). NÃO é a API oficial da Meta:
 * o WhatsApp pode bloquear o número. Aqui só se recebe e se envia o que a pessoa mandou; nada responde sozinho,
 * não marca como lida e não aparece "online" por causa da Central.
 */
export const motorBaileys: Fabrica = async (db, ev) => {
  const b = await import("@whiskeysockets/baileys");
  const pino = (await import("pino")).default;
  const log = pino({ level: "silent" }); // o log do Baileys leva chaves da sessão: fica desligado
  const { state, salvar } = estadoDaSessao(db, b as never);
  const versao = await b.fetchLatestBaileysVersion({ timeout: 8000 }).then((v) => v.version).catch(() => undefined);
  const fora = (jid: string) => !(jid.endsWith("@s.whatsapp.net") || jid.endsWith("@lid"));
  const sock = b.makeWASocket({
    ...(versao ? { version: versao } : {}),
    auth: { creds: state.creds, keys: b.makeCacheableSignalKeyStore(state.keys, log) },
    logger: log,
    browser: ["Central do Escritorio", "Chrome", "1.0.0"],
    syncFullHistory: false,
    markOnlineOnConnect: false,
    generateHighQualityLinkPreview: false,
    shouldIgnoreJid: (jid) => fora(jid),
    // o aparelho de quem recebe pode pedir a mesma mensagem de novo (falha de chave): devolve o texto que já foi enviado
    getMessage: async (key) => {
      const r = db.prepare(`SELECT texto FROM wa_mensagens WHERE wa_id = ? AND de = 'escritorio' AND tipo = 'texto'`).get(key.id ?? "") as { texto: string } | undefined;
      return r ? { conversation: r.texto } : undefined;
    },
  });
  // depois de fechada, esta ligação não grava mais nada: quem vale é a nova
  let vivo = true;
  sock.ev.on("creds.update", () => { if (vivo) salvar(); });
  sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
    if (!vivo) return;
    if (qr) ev.qr(qr);
    if (connection === "open") ev.aberto(String(sock.user?.id ?? "").replace(/[:@].*$/, ""), sock.user?.name ?? null);
    if (connection === "close") ev.fechado((lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode ?? null);
  });
  /**
   * O WhatsApp manda, junto com o histórico, a lista de qual telefone é de qual "@lid". Esta versão do Baileys lê a lista e não
   * a repassa em "messaging-history.set": por isso o mesmo pacote é lido aqui, só para pegar a lista.
   */
  const mapaDoHistorico = async (m: unknown) => {
    const corpo = (m as WAMessage).message;
    const aviso = corpo ? b.getHistoryMsg(corpo) : null;
    if (!aviso) return;
    for (let i = 0; i < 3 && vivo; i++) try {
      const h = await b.downloadHistory(aviso, {});
      if (vivo) ev.lids(lerLids(h));
      return;
    } catch { await new Promise((r) => setTimeout(r, 2000 * (i + 1))); }
  };
  sock.ev.on("messaging-history.set", ({ messages, contacts, chats }) => {
    if (!vivo) return;
    ev.lids(lerLids({ conversations: chats }));
    ev.historico(messages.map(lerMensagem).filter((x) => x !== null));
    ev.nomes(contacts.map((c) => ({ jid: c.id, nome: c.name || c.notify || c.verifiedName || "" })).filter((c) => c.nome));
  });
  // "notify" = agora; "append" = chegaram com a Central fechada, ou você mandou pelo celular
  sock.ev.on("messages.upsert", async ({ messages }) => {
    for (const m of messages) {
      if (!vivo) return;
      void mapaDoHistorico(m);
      const lida = lerMensagem(m);
      if (!lida) continue;
      await ev.mensagem(lida, () => b.downloadMediaMessage(m as WAMessage, "buffer", {}, { logger: log, reuploadRequest: sock.updateMediaMessage }) as Promise<Buffer>);
    }
  });
  const SITUACAO: Record<number, "enviada" | "entregue" | "lida" | "falhou"> = { 0: "falhou", 2: "enviada", 3: "entregue", 4: "lida", 5: "lida" };
  sock.ev.on("messages.update", (us) => {
    if (!vivo) return;
    for (const { key, update } of us) {
      const s = typeof update.status === "number" ? SITUACAO[update.status] : undefined;
      if (s && key.id && key.fromMe) ev.situacao(key.id, s);
    }
  });
  return {
    novoId: () => b.generateMessageIDV2(sock.user?.id),
    endereco: async (telefone) => (await sock.onWhatsApp(telefone))?.find((x) => x.exists)?.jid ?? null,
    enviar: async (jid, m) => {
      const c: AnyMessageContent = !m.arquivo ? { text: m.texto }
        : /^image\/(jpeg|png)$/.test(m.arquivo.mime) ? { image: m.arquivo.conteudo, mimetype: m.arquivo.mime, caption: m.texto || undefined }
          : { document: m.arquivo.conteudo, mimetype: m.arquivo.mime, fileName: m.arquivo.nome, caption: m.texto || undefined };
      await sock.sendMessage(jid, c, { messageId: m.id });
    },
    sair: () => sock.logout(),
    fechar: () => { vivo = false; sock.end(undefined); },
  };
};
