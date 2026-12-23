/**
 * Lê uma mensagem do WhatsApp (formato do Baileys: proto.IWebMessageInfo) e devolve só o que a Central guarda.
 * Sem dependência do Baileys: testado com objetos simples. Grupos, status, canais e avisos internos são ignorados.
 */
export const LIMITE_MIDIA = 5 * 1024 * 1024;

export type TipoMensagem = "texto" | "imagem" | "audio" | "arquivo" | "outro";
export type MensagemLida = {
  waId: string; jid: string; lid: string | null; telefone: string | null; minha: boolean; nome: string | null;
  tipo: TipoMensagem; texto: string; em: string; link: string | null;
  midia: { nome: string; mime: string; tamanho: number; segundos: number | null } | null;
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" ? (v as Obj) : null);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => Number(v ?? 0) || 0; // números grandes chegam como Long

/** Tira os "envelopes" (mensagem temporária, ver uma vez, documento com legenda). */
function abrir(m: Obj | null): Obj | null {
  for (let i = 0; m && i < 4; i++) {
    const dentro = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "documentWithCaptionMessage"].map((k) => obj(obj(m![k])?.message)).find(Boolean);
    if (!dentro) return m;
    m = dentro;
  }
  return m;
}

/**
 * Telefone de cada número oculto, do pacote de histórico do WhatsApp: na lista própria (pnJid/lidJid) ou em cada conversa.
 */
export function lerLids(historico: unknown): { lid: string; telefone: string }[] {
  const h = obj(historico), out = new Map<string, string>();
  const por = (a: string, c: string) => {
    const lid = [a, c].find((x) => x.endsWith("@lid")), pn = [a, c].find((x) => x.endsWith("@s.whatsapp.net"));
    if (lid && pn) out.set(lid, numeroDoJid(pn));
  };
  for (const x of (h?.phoneNumberToLidMappings as unknown[] | undefined) ?? []) { const o = obj(x); if (o) por(str(o.pnJid), str(o.lidJid)); }
  for (const x of (h?.conversations as unknown[] | undefined) ?? []) { const o = obj(x); if (o) { por(str(o.id), str(o.lidJid)); por(str(o.id), str(o.pnJid)); } }
  return [...out].map(([lid, telefone]) => ({ lid, telefone }));
}

const numeroDoJid = (jid: string) => jid.replace(/[:@].*$/, "");
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a" };

export function lerMensagem(bruta: unknown): MensagemLida | null {
  const b = obj(bruta), key = obj(b?.key), m = abrir(obj(b?.message));
  const jid = str(key?.remoteJid), waId = str(key?.id);
  if (!b || !key || !m || !jid || !waId) return null;
  const ehLid = jid.endsWith("@lid");
  if (!ehLid && !jid.endsWith("@s.whatsapp.net")) return null; // grupos, status, canais
  const minha = key.fromMe === true;
  // contas novas chegam como @lid; o número real vem em senderPn (só vale quando quem mandou foi a pessoa)
  const pn = ehLid ? (minha ? "" : str(key.senderPn)) : jid;
  const base = {
    waId, jid, lid: ehLid ? jid : str(key.senderLid) || null, telefone: pn ? numeroDoJid(pn) : null, minha,
    nome: minha ? null : str(b.pushName).trim().slice(0, 80) || null,
    em: new Date((num(b.messageTimestamp) || Date.now() / 1000) * 1000).toISOString(),
  };
  const alvo = obj(m.extendedTextMessage) ?? obj(m.imageMessage) ?? null;
  const link = str(obj(obj(alvo?.contextInfo)?.externalAdReply)?.sourceUrl) || null;
  const r = (tipo: TipoMensagem, texto: string, midia: MensagemLida["midia"] = null): MensagemLida => ({ ...base, tipo, texto: texto.slice(0, 10_000), link, midia });
  const arq = (x: Obj, nome: string, seg = false) => {
    const mime = str(x.mimetype).split(";")[0].trim() || "application/octet-stream";
    return { nome: (str(x.fileName) || `${nome}.${EXT[mime] ?? "bin"}`).slice(0, 120), mime, tamanho: num(x.fileLength), segundos: seg ? num(x.seconds) : null };
  };

  const texto = str(m.conversation) || str(obj(m.extendedTextMessage)?.text);
  if (texto) return r("texto", texto);
  let x: Obj | null;
  if ((x = obj(m.imageMessage))) return r("imagem", str(x.caption), arq(x, "foto"));
  if ((x = obj(m.documentMessage))) return r("arquivo", str(x.caption), arq(x, "arquivo"));
  if ((x = obj(m.audioMessage))) return r("audio", "", arq(x, "audio", true));
  if ((x = obj(m.videoMessage))) return r("outro", ["Vídeo (veja no celular)", str(x.caption)].filter(Boolean).join(": "));
  if (obj(m.stickerMessage)) return r("outro", "Figurinha");
  if (obj(m.locationMessage)) return r("outro", "Localização (veja no celular)");
  if ((x = obj(m.contactMessage))) return r("outro", `Contato: ${str(x.displayName)}`);
  return null; // reações, avisos do protocolo, enquetes…
}
