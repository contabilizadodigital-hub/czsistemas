import { cnpjValido, cpfValido, normalizarDocumento } from "./formatos.ts";

/**
 * Pix copia e cola (BR Code), conforme os manuais oficiais do Banco Central:
 *  - Manual do BR Code (estrutura EMV: ID + tamanho + valor, CRC16-CCITT-FFFF no ID 63);
 *  - Manual de Padrões para Iniciação do Pix v2.10.0 (GUI br.gov.bcb.pix em 26..51, chave no formato do DICT,
 *    txid do estático com até 25 letras e números ou "***", URL sem "https://" no dinâmico).
 * O mesmo gerador e leitor existe em PHP para o Portal: site/api/pix-br.php (teste compara os dois).
 * Gerar é só montar um texto: não registra cobrança em banco nem avisa quando é pago.
 */

const GUI = "br.gov.bcb.pix";
const campo = (id: string, valor: string) => `${id}${String(valor.length).padStart(2, "0")}${valor}`;

/** CRC16-CCITT (polinômio 0x1021, início 0xFFFF) sobre os bytes do texto, incluindo o "6304". */
export function crc16(texto: string): string {
  let crc = 0xffff;
  for (const byte of Buffer.from(texto, "utf8")) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/* ------------------------------ chave ------------------------------ */

export type TipoChave = "cpf" | "cnpj" | "email" | "telefone" | "aleatoria";
export const NOME_TIPO_CHAVE: Record<TipoChave, string> = { cpf: "CPF", cnpj: "CNPJ", email: "e-mail", telefone: "celular", aleatoria: "chave aleatória" };

const EVP = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Chave no formato do DICT (Manual de Padrões, 2.5.1): e-mail como está; CPF e CNPJ só com números (CNPJ também
 * letras, em maiúsculas); celular "+55DDDNÚMERO"; aleatória com os hífens, em minúsculas.
 * Celular sem "+55": aceito com DDD quando não é um CPF válido (um CPF válido de 11 números vira CPF; aí digite +55).
 */
export function normalizarChavePix(entrada: string): { tipo: TipoChave; chave: string } {
  const s = String(entrada ?? "").trim();
  if (!s) throw new Error("Informe a chave Pix.");
  if (s.length > 77) throw new Error("Chave Pix grande demais (máximo 77 caracteres).");
  if (s.includes("@")) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new Error("E-mail da chave Pix incompleto.");
    return { tipo: "email", chave: s };
  }
  if (EVP.test(s)) return { tipo: "aleatoria", chave: s.toLowerCase() };
  if (s.startsWith("+")) {
    const d = s.replace(/\D/g, "");
    if (!/^55\d{10,11}$/.test(d)) throw new Error("Celular da chave Pix: use +55, o DDD e o número (ex.: +5527999990000).");
    return { tipo: "telefone", chave: `+${d}` };
  }
  const doc = normalizarDocumento(s);
  if (/[A-Z]/.test(doc) || doc.length === 14) {
    if (!cnpjValido(doc)) throw new Error("CNPJ da chave Pix não confere. Confira o número.");
    return { tipo: "cnpj", chave: doc };
  }
  const d = s.replace(/\D/g, "");
  if (d.length === 11 && cpfValido(d) && !/[()\s]/.test(s)) return { tipo: "cpf", chave: d };
  if (/^[\d\s().-]+$/.test(s) && (d.length === 10 || d.length === 11)) return { tipo: "telefone", chave: `+55${d}` };
  if (d.length === 11) throw new Error("CPF da chave Pix não confere. Se for celular, digite com +55.");
  throw new Error("Chave Pix não reconhecida: use CPF, CNPJ, e-mail, celular (+55...) ou a chave aleatória.");
}

/* ------------------------------ gerar (QR estático) ------------------------------ */

/** Tira acentos e o que alguns bancos recusam (o manual aceita acentos desde a v2.0.0 do BR Code; sem eles é mais seguro). */
const limpar = (s: string, max: number) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 .,-]/g, "").replace(/\s+/g, " ").trim().slice(0, max);

export type DadosPix = { chave: string; nome: string; cidade: string };

/**
 * Pix copia e cola estático. valorCentavos vazio = a pessoa digita o valor no app.
 * txid: até 25 letras e números (o resto é descartado); vazio vira "***".
 */
export function gerarPix(p: DadosPix & { valorCentavos?: number; txid?: string; infoAdicional?: string }): string {
  const { chave } = normalizarChavePix(p.chave);
  let conta = campo("00", GUI) + campo("01", chave);
  const info = limpar(p.infoAdicional ?? "", 72);
  if (info) conta += campo("02", info);
  if (conta.length > 99) throw new Error("Chave e descrição do Pix passam do limite do código (99 caracteres).");
  const txid = (p.txid ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***";
  let s = campo("00", "01") + campo("26", conta) + campo("52", "0000") + campo("53", "986");
  if (p.valorCentavos !== undefined && p.valorCentavos !== null && p.valorCentavos > 0) {
    if (!Number.isInteger(p.valorCentavos)) throw new Error("Valor do Pix inválido.");
    const v = (p.valorCentavos / 100).toFixed(2);
    if (v.length > 13) throw new Error("Valor do Pix grande demais.");
    s += campo("54", v);
  }
  s += campo("58", "BR") + campo("59", limpar(p.nome, 25) || "RECEBEDOR") + campo("60", limpar(p.cidade, 15) || "BRASIL");
  s += campo("62", campo("05", txid)) + "6304";
  return s + crc16(s);
}

/* ------------------------------ ler e conferir ------------------------------ */

export type PixLido = {
  ok: boolean; problemas: string[];
  tipo: "estatico" | "dinamico" | null;
  chave: string | null; url: string | null; infoAdicional: string | null;
  valorCentavos: number | null; nome: string | null; cidade: string | null; txid: string | null; usoUnico: boolean;
};

function tlv(s: string): { id: string; valor: string }[] | null {
  const out: { id: string; valor: string }[] = [];
  let i = 0;
  while (i < s.length) {
    const id = s.slice(i, i + 2), tam = s.slice(i + 2, i + 4);
    if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(tam)) return null;
    const n = Number(tam);
    const valor = s.slice(i + 4, i + 4 + n);
    if (valor.length !== n) return null;
    out.push({ id, valor });
    i += 4 + n;
  }
  return out;
}

/**
 * Lê um Pix copia e cola e confere: estrutura (ID + tamanho), CRC, moeda, país, valor, nome, cidade e o campo Pix.
 * Serve para o código que o banco (Inter) devolve e para os de guias. Não acessa a internet (no dinâmico, só mostra a URL).
 */
export function lerPix(codigo: string): PixLido {
  const r: PixLido = { ok: false, problemas: [], tipo: null, chave: null, url: null, infoAdicional: null, valorCentavos: null,
    nome: null, cidade: null, txid: null, usoUnico: false };
  const s = String(codigo ?? "").replace(/[\r\n]+/g, "").trim();
  const p = (m: string) => r.problemas.push(m);
  if (!s) { p("código vazio"); return r; }
  const campos = tlv(s);
  if (!campos) { p("código não confere: estrutura quebrada (algum tamanho de campo está errado)"); return r; }
  const ultimo = campos.at(-1)!;
  if (ultimo.id !== "63" || ultimo.valor.length !== 4) p("código não confere: falta o CRC no final");
  else if (crc16(s.slice(0, -4)) !== ultimo.valor.toUpperCase()) p("código não confere: o CRC não bate (código alterado ou copiado pela metade)");
  if (campos[0].id !== "00" || campos[0].valor !== "01") p("não começa com 000201 (não é um BR Code)");
  const pega = (id: string) => campos.find((c) => c.id === id)?.valor ?? null;
  r.usoUnico = pega("01") === "12";
  // campo Pix: qualquer ID de 26 a 51 com o GUI br.gov.bcb.pix (sem diferença de maiúsculas)
  const pix = campos.filter((c) => Number(c.id) >= 26 && Number(c.id) <= 51).map((c) => tlv(c.valor))
    .find((sub) => sub?.find((x) => x.id === "00")?.valor.toLowerCase() === GUI);
  if (!pix) p("não tem o campo Pix (br.gov.bcb.pix)");
  else {
    r.chave = pix.find((x) => x.id === "01")?.valor ?? null;
    r.infoAdicional = pix.find((x) => x.id === "02")?.valor ?? null;
    r.url = pix.find((x) => x.id === "25")?.valor ?? null;
    r.tipo = r.url ? "dinamico" : r.chave ? "estatico" : null;
    if (!r.tipo) p("o campo Pix não tem chave nem URL");
    if (r.url && /^https?:\/\//i.test(r.url)) p("URL do Pix não deve ter https://");
  }
  if (pega("52") === null) p("falta o código de categoria (52)");
  if (pega("53") !== "986") p("moeda não é real (53 = 986)");
  if (pega("58") !== "BR") p("país não é BR (58)");
  const v = pega("54");
  if (v !== null) {
    if (!/^\d+(\.\d{1,2})?$/.test(v) || v.length > 13) p(`valor em formato errado (${v}): use ponto e até 2 casas`);
    else { const [i, d = ""] = v.split("."); r.valorCentavos = Number(i) * 100 + Number(d.padEnd(2, "0")); }
  }
  r.nome = pega("59"); r.cidade = pega("60");
  if (!r.nome || r.nome.length > 25) p("nome do recebedor ausente ou com mais de 25 caracteres");
  if (!r.cidade || r.cidade.length > 15) p("cidade ausente ou com mais de 15 caracteres");
  const adic = pega("62");
  const sub = adic !== null ? tlv(adic) : null;
  r.txid = sub?.find((x) => x.id === "05")?.valor ?? null;
  if (!r.txid) p("falta o identificador da transação (62-05)");
  else if (r.tipo === "estatico" && r.txid !== "***" && !/^[A-Za-z0-9]{1,25}$/.test(r.txid)) p("txid do Pix estático só pode ter letras e números (até 25)");
  r.ok = r.problemas.length === 0;
  return r;
}
