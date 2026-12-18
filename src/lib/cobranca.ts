import type { DatabaseSync } from "node:sqlite";
import { naArea } from "./financeiro.ts";
import { brl, dataBR } from "./util.ts";
import { normalizarDocumento } from "./formatos.ts";
export { MODELOS_PADRAO, type ModelosCobranca } from "./config.ts";

/**
 * Cobrança manual. Nada aqui envia mensagem, gera cobrança em banco ou dá baixa sozinho:
 * a Central só monta a lista do que cobrar, o texto e o código Pix. Quem decide e envia é a pessoa,
 * e o contato só fica registrado quando ela clica em "Registrar contato".
 */

type DB = DatabaseSync;

export type DadosPix = { chave: string; nome: string; cidade: string };


/* ------------------------------------------------------------------ */
/* Pix copia e cola (BR Code estático, padrão do Banco Central)         */
/* ------------------------------------------------------------------ */

const campo = (id: string, valor: string) => `${id}${String(valor.length).padStart(2, "0")}${valor}`;

/** CRC16-CCITT (polinômio 0x1021, início 0xFFFF), exigido no fim do BR Code. */
export function crc16(texto: string): string {
  let crc = 0xffff;
  for (const byte of Buffer.from(texto, "utf8")) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Remove acentos e caracteres que alguns bancos recusam no nome e na cidade. */
const limpar = (s: string, max: number) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 .,-]/g, "").trim().slice(0, max);

/**
 * Código "Pix copia e cola" com valor fixo. É só um texto: não registra nada em banco nem
 * avisa quando é pago. A baixa continua manual, conferindo o extrato.
 */
export function pixCopiaECola(p: DadosPix & { valorCentavos?: number; txid?: string }): string {
  const chave = p.chave.trim();
  if (!chave) throw new Error("Chave Pix não configurada.");
  const conta = campo("00", "br.gov.bcb.pix") + campo("01", chave);
  const txid = (p.txid ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***";
  let s = campo("00", "01") + campo("26", conta) + campo("52", "0000") + campo("53", "986");
  if (p.valorCentavos && p.valorCentavos > 0) s += campo("54", (p.valorCentavos / 100).toFixed(2));
  s += campo("58", "BR") + campo("59", limpar(p.nome, 25) || "RECEBEDOR") + campo("60", limpar(p.cidade, 15) || "BRASIL");
  s += campo("62", campo("05", txid)) + "6304";
  return s + crc16(s);
}

/* ------------------------------------------------------------------ */
/* WhatsApp                                                             */
/* ------------------------------------------------------------------ */

/** Telefone em formato internacional (só dígitos). Números brasileiros sem DDI ganham o 55. */
export function telefoneWhatsApp(tel: string | null | undefined): string | null {
  const d = String(tel ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10 || d.length === 11) return "55" + d;
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) return d;
  return d.length >= 12 && d.length <= 15 ? d : null; // outro país, já com DDI
}

/** Abre o WhatsApp (web ou app) com o texto já escrito. O envio é feito pela pessoa. */
export function linkWhatsApp(tel: string | null | undefined, texto: string): string | null {
  const n = telefoneWhatsApp(tel);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(texto)}` : null;
}

/* ------------------------------------------------------------------ */
/* Lista do que cobrar                                                  */
/* ------------------------------------------------------------------ */

export type Situacao = "atraso" | "hoje" | "lembrete";

export type ItemCobranca = {
  id: number; cliente_id: number; cliente: string; documento: string | null; telefone: string | null; email: string | null;
  sistema: string; cor: string; descricao: string; competencia: string; valor_centavos: number; vencimento: string;
  situacao: Situacao; dias: number; contatos: number; ultimo_contato: string | null; ultimo_por: string | null;
};

function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(ate + "T00:00:00Z") - Date.parse(de + "T00:00:00Z")) / 86400000);
}

export function somarDias(iso: string, n: number): string {
  return new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
}

/**
 * Faturas pendentes do escritório que já venceram, vencem hoje ou vencem nos próximos `diasAntes` dias,
 * com o último contato registrado. Atrasadas primeiro (as mais antigas no topo).
 */
export function listaParaCobrar(db: DB, hojeISO: string, diasAntes: number): ItemCobranca[] {
  const ate = somarDias(hojeISO, Math.max(0, diasAntes));
  const linhas = db.prepare(`
    SELECT f.id, f.cliente_id, c.nome AS cliente, c.documento, c.telefone, c.email, s.nome AS sistema, s.cor,
           f.descricao, f.competencia, f.valor_centavos, f.vencimento,
           (SELECT COUNT(*) FROM cobranca_contatos k WHERE k.fatura_id = f.id) AS contatos,
           (SELECT MAX(k.criado_em) FROM cobranca_contatos k WHERE k.fatura_id = f.id) AS ultimo_contato,
           (SELECT k.usuario_nome FROM cobranca_contatos k WHERE k.fatura_id = f.id ORDER BY k.criado_em DESC, k.id DESC LIMIT 1) AS ultimo_por
    FROM faturas f JOIN clientes c ON c.id = f.cliente_id JOIN sistemas s ON s.id = f.sistema_id
    WHERE f.status = 'pendente' AND f.vencimento <= ? AND ${naArea("escritorio", "f.sistema_id")}
    ORDER BY f.vencimento, c.nome`).all(ate) as Omit<ItemCobranca, "situacao" | "dias">[];
  return linhas.map((l) => {
    const d = diasEntre(l.vencimento, hojeISO);
    return { ...l, dias: d, situacao: d > 0 ? "atraso" : d === 0 ? "hoje" : "lembrete" };
  });
}

/** Texto da mensagem a partir do modelo. Marcadores: {nome} (primeiro nome se for CPF; nome completo se for empresa) {descricao} {valor} {vencimento} {dias} {competencia} {pix} */
export function montarMensagem(modelo: string, item: ItemCobranca, pix: string | null): string {
  // pessoa física: primeiro nome ("Olá, Ana!"); empresa ou sem documento: nome completo
  const cpf = normalizarDocumento(item.documento).length === 11;
  const primeiroNome = cpf ? item.cliente.trim().split(/\s+/)[0] : item.cliente.trim();
  const troca: Record<string, string> = {
    nome: primeiroNome, cliente: item.cliente, descricao: item.descricao, valor: brl(item.valor_centavos),
    vencimento: dataBR(item.vencimento), dias: String(Math.max(0, item.dias)), competencia: item.competencia,
    pix: pix ? `\n\nPix copia e cola:\n${pix}` : "",
  };
  return modelo.replace(/\{(\w+)\}/g, (m, k: string) => (k in troca ? troca[k] : m));
}

export function registrarContato(db: DB, faturaId: number, u: { id: number; nome: string } | null, canal: string, observacao: string | null) {
  db.prepare(`INSERT INTO cobranca_contatos (fatura_id, usuario_id, usuario_nome, canal, observacao) VALUES (?, ?, ?, ?, ?)`)
    .run(faturaId, u?.id ?? null, u?.nome ?? null, canal, observacao);
}

export function historicoContatos(db: DB, faturaId: number) {
  return db.prepare(`SELECT usuario_nome, canal, observacao, criado_em FROM cobranca_contatos WHERE fatura_id = ? ORDER BY criado_em DESC, id DESC`)
    .all(faturaId) as { usuario_nome: string | null; canal: string; observacao: string | null; criado_em: string }[];
}
