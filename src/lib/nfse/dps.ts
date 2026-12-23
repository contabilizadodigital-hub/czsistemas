import { normalizarDocumento, soDigitos, tipoDocumento } from "../formatos.ts";
import { VERSAO_LEIAUTE, type DadosDps } from "./tipos.ts";

/**
 * Montagem do XML da DPS (Declaração de Prestação de Serviço), conforme o Anexo I e os esquemas XSD oficiais.
 * Emitente = prestador (tpEmit = 1): o escritório emitindo a nota dos próprios honorários.
 * A ordem dos elementos segue o XSD (sequence). A assinatura é feita depois, em assinatura.ts.
 */

export const NS = "http://www.sped.fazenda.gov.br/nfse";

export const esc = (s: unknown) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** Valor em centavos no formato decimal do leiaute (TSDec15V2): 450.00 */
export const dec = (centavos: number) => (centavos / 100).toFixed(2);

/** Percentual "2,5" ou "2.5" → "2.50"; vazio → null. */
export function pct(v: string | null | undefined): string | null {
  const s = String(v ?? "").trim().replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n.toFixed(2) : null;
}

/** O relógio deste computador pode estar um pouco adiantado em relação ao da Sefin, que recusa emissão "no futuro" (E0008). */
export const MARGEM_RELOGIO_MS = 2 * 60_000;

/**
 * Data e hora no fuso de Brasília (-03:00), como pede o TSDateTimeUTC: AAAA-MM-DDThh:mm:ss-03:00.
 * Sai 2 minutos antes da hora do computador. A competência (dCompet) usa esta mesma hora, então nunca passa da emissão,
 * nem na virada do dia ou do mês.
 */
export function dataHoraBrasilia(d: Date): string {
  return new Date(d.getTime() - 3 * 3600_000 - MARGEM_RELOGIO_MS).toISOString().slice(0, 19) + "-03:00";
}

/** Identificador da DPS: "DPS" + cMun(7) + tipo de inscrição(1: CPF, 2: CNPJ) + inscrição(14) + série(5) + nDPS(15). */
export function idDps(municipio: string, cnpjOuCpf: string, serie: string, numero: number): string {
  const doc = normalizarDocumento(cnpjOuCpf);
  const tipo = doc.length === 11 ? "1" : "2";
  return `DPS${soDigitos(municipio).padStart(7, "0")}${tipo}${doc.padStart(14, "0")}${soDigitos(serie).padStart(5, "0")}${String(numero).padStart(15, "0")}`;
}

function tag(nome: string, valor: string | number | null | undefined): string {
  if (valor === null || valor === undefined || valor === "") return "";
  return `<${nome}>${esc(valor)}</${nome}>`;
}

/** Problemas que impedem montar uma DPS válida (para mostrar antes de qualquer envio). */
export function conferirDados(d: DadosDps): string[] {
  const p = d.prestador, t = d.tomador, e: string[] = [];
  if (tipoDocumento(p.cnpj) !== "cnpj") e.push("CNPJ do escritório (Configurações › Fiscal)");
  if (!/^\d{7}$/.test(soDigitos(p.municipio_ibge))) e.push("código IBGE do município do escritório (Configurações › Fiscal)");
  if (!/^\d{6}$/.test(soDigitos(p.c_trib_nac))) e.push("código de tributação nacional do serviço (Configurações › Fiscal)");
  if (d.leiaute === "rtc") {
    if (!/^\d{3}$/.test(p.ibscbs_cst) || !/^\d{6}$/.test(p.ibscbs_cclass)) e.push("CST e cClassTrib do IBS/CBS (Configurações › Fiscal)");
    else if (!p.ibscbs_cclass.startsWith(p.ibscbs_cst)) e.push("cClassTrib que comece pelo CST (Configurações › Fiscal)"); // E0959
    if (!soDigitos(p.c_nbs)) e.push("código NBS do serviço, obrigatório com IBS/CBS (Configurações › Fiscal)"); // E0322
  }
  if (p.op_simples === "3" && pct(p.p_tot_trib_sn) === null) e.push("percentual aproximado dos tributos do Simples (Configurações › Fiscal)");
  if (!tipoDocumento(t.documento)) e.push("CPF/CNPJ válido do cliente");
  if (tipoDocumento(t.documento) === "cnpj" && (!t.cep || !t.logradouro || !t.numero || !t.bairro || !t.municipio_ibge))
    e.push("endereço completo do cliente (obrigatório quando o tomador tem CNPJ)");
  if (!d.descricao.trim()) e.push("descrição do serviço");
  if (d.valorCentavos <= 0) e.push("valor da fatura");
  if (d.competencia > dataHoraBrasilia(d.emissao).slice(0, 10)) {
    // nos 2 primeiros minutos do mês a emissão ainda sai com a data do mês anterior
    const virou = d.competencia <= dataHoraBrasilia(new Date(d.emissao.getTime() + MARGEM_RELOGIO_MS)).slice(0, 10);
    e.push(virou ? "esperar 2 minutos: o mês acabou de virar" : "competência no futuro (a data de competência não pode ser depois da emissão)");
  }
  return e;
}

export function montarDps(d: DadosDps): { xml: string; id: string } {
  const p = d.prestador, t = d.tomador;
  const cnpj = normalizarDocumento(p.cnpj);
  const id = idDps(p.municipio_ibge, cnpj, d.serie, d.numero);
  const rtc = d.leiaute === "rtc";
  const docToma = normalizarDocumento(t.documento);
  const tipoToma = tipoDocumento(docToma);
  const temEndereco = !!(t.cep && t.logradouro && t.numero && t.bairro && t.municipio_ibge);
  const fone = soDigitos(t.telefone);

  const prest = `<prest>${tag("CNPJ", cnpj)}${tag("IM", p.im.trim())}` +
    `<regTrib>${tag("opSimpNac", p.op_simples)}${p.op_simples === "3" ? tag("regApTribSN", p.reg_ap_trib_sn || "1") : ""}${tag("regEspTrib", p.reg_esp_trib || "0")}</regTrib></prest>`;

  const toma = `<toma>${tipoToma === "cpf" ? tag("CPF", docToma) : tag("CNPJ", docToma)}${tag("xNome", t.nome.slice(0, 300))}` +
    (temEndereco ? `<end><endNac>${tag("cMun", soDigitos(t.municipio_ibge))}${tag("CEP", soDigitos(t.cep))}</endNac>` +
      `${tag("xLgr", t.logradouro!.slice(0, 255))}${tag("nro", t.numero!.slice(0, 60))}${tag("xCpl", t.complemento?.slice(0, 156))}${tag("xBairro", t.bairro!.slice(0, 60))}</end>` : "") +
    `${fone.length >= 6 && fone.length <= 20 ? tag("fone", fone) : ""}${tag("email", t.email?.slice(0, 80))}</toma>`;

  const desc = d.descricao.trim().slice(0, 2000);
  const serv = `<serv><locPrest>${tag("cLocPrestacao", soDigitos(p.municipio_ibge))}</locPrest>` +
    // ordem do XSD: no 1.01 o cNBS vem depois da descrição; no 1.02 (NT 009), antes
    `<cServ>${tag("cTribNac", soDigitos(p.c_trib_nac))}${tag("cTribMun", soDigitos(p.c_trib_mun))}` +
    (rtc ? `${tag("cNBS", soDigitos(p.c_nbs))}${tag("xDescServ", desc)}` : `${tag("xDescServ", desc)}${tag("cNBS", soDigitos(p.c_nbs))}`) + `</cServ></serv>`;

  const aliq = pct(p.aliquota_iss);
  const totSN = p.op_simples === "3" ? pct(p.p_tot_trib_sn) : null;
  // totTrib é obrigatório: ME/EPP informa o % aproximado do Simples (pTotTribSN); os demais, o indicador 0 (não informar)
  const totTrib = totSN !== null ? `<totTrib>${tag("pTotTribSN", totSN)}</totTrib>`
    : p.op_simples === "1" ? `<totTrib><pTotTrib><pTotTribFed>0.00</pTotTribFed><pTotTribEst>0.00</pTotTribEst><pTotTribMun>0.00</pTotTribMun></pTotTrib></totTrib>`
    : `<totTrib><indTotTrib>0</indTotTrib></totTrib>`;
  const valores = `<valores><vServPrest>${tag("vServ", dec(d.valorCentavos))}</vServPrest>` +
    `<trib><tribMun>${tag("tribISSQN", "1")}${tag("tpRetISSQN", p.tp_ret_issqn || "1")}${p.op_simples === "2" ? "" : tag("pAliq", aliq)}</tribMun>${totTrib}</trib></valores>`;

  const ibscbs = rtc ? `<IBSCBS>${tag("indFinal", p.ibscbs_indfinal)}${tag("cIndOp", soDigitos(p.ibscbs_cindop))}` +
    `<valores><trib>${tag("CST", p.ibscbs_cst)}${tag("cClassTrib", p.ibscbs_cclass)}</trib></valores></IBSCBS>` : "";

  const xml = `<?xml version="1.0" encoding="UTF-8"?>` +
    `<DPS xmlns="${NS}" versao="${VERSAO_LEIAUTE[d.leiaute]}"><infDPS Id="${id}">` +
    tag("tpAmb", d.ambiente) + tag("dhEmi", dataHoraBrasilia(d.emissao)) + tag("verAplic", d.verAplic.slice(0, 20)) +
    tag("serie", soDigitos(d.serie).replace(/^0+(?=\d)/, "")) + tag("nDPS", String(d.numero)) + tag("dCompet", d.competencia) +
    tag("tpEmit", "1") + (rtc ? tag("finNFSe", "0") : "") + tag("cLocEmi", soDigitos(p.municipio_ibge)) +
    prest + toma + (rtc ? tag("indDest", "0") : "") + serv + valores + ibscbs +
    `</infDPS></DPS>`;
  return { xml, id };
}
