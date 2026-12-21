import type { DatabaseSync } from "node:sqlite";
import { cnpjValido, normalizarDocumento, soDigitos } from "../formatos.ts";
import { naArea } from "../financeiro.ts";
import { registrarEvento } from "../integracoes.ts";
import { brl, mesAtual, nomeMes } from "../util.ts";
import { assinarXml } from "./assinatura.ts";
import { certificadoGuardado } from "./certificado.ts";
import { conferirDados, dataHoraBrasilia, idDps, montarDps } from "./dps.ts";
import { montarPedidoCancelamento, MOTIVOS_CANCELAMENTO } from "./evento.ts";
import { SefinNacionalProvider } from "./sefin.ts";
import { FISCAL_PADRAO, leiauteDo, NOME_AMBIENTE, type Ambiente, type ConfigFiscal, type DadosDps, type ErroSefin, type Leiaute, type ProvedorNfse, type Tomador } from "./tipos.ts";
import { validarXsd } from "./xsd.ts";

/**
 * Orquestra a NFS-e com o banco: numeração da DPS, trava contra envio duplicado, emissão, consulta,
 * cancelamento e DANFSe. Nada aqui roda sozinho: toda função é chamada por um clique do usuário.
 *
 * Idempotência:
 *  - índice único uq_nfse_fatura_viva: uma nota "viva" por fatura e ambiente;
 *  - a passagem para "emitindo" é atômica (UPDATE ... WHERE status IN (...)); um segundo clique não passa;
 *  - o número da DPS só é reservado depois de os dados estarem conferidos e é reaproveitado se a DPS for
 *    rejeitada (a Sefin não registra DPS rejeitada), então a numeração não pula nem repete;
 *  - se o envio terminar sem resposta (tempo esgotado, queda de rede), a nota fica "erro" e a próxima
 *    tentativa consulta a DPS na Sefin antes de reenviar.
 */

type DB = DatabaseSync;
export const VER_APLIC = "CZCentral1.0";
const CHAVE_CONFIG = "fiscal";

export type StatusNota = "preparada" | "emitindo" | "emitida" | "rejeitada" | "erro" | "cancelando" | "cancelada";
export type Nota = {
  id: number; fatura_id: number; cliente_id: number | null; ambiente: Ambiente; serie: string; numero_dps: number; id_dps: string;
  chave_acesso: string | null; numero_nfse: string | null; emitida_em: string | null; valor_centavos: number; iss_centavos: number | null;
  status: StatusNota; erros: string | null; motivo_cancelamento: string | null; criado_por: string | null; criado_em: string; atualizado_em: string;
  tem_pdf?: number; tem_xml?: number;
};

export const NOME_STATUS: Record<StatusNota, string> = {
  preparada: "Preparada", emitindo: "Enviando…", emitida: "Emitida", rejeitada: "Rejeitada",
  erro: "Sem resposta", cancelando: "Cancelando…", cancelada: "Cancelada",
};

/* ----------------------------- configuração ----------------------------- */

export function lerFiscal(db: DB): ConfigFiscal {
  const r = db.prepare(`SELECT valor FROM configuracoes WHERE chave = ?`).get(CHAVE_CONFIG) as { valor: string } | undefined;
  if (!r) return { ...FISCAL_PADRAO };
  try { return { ...FISCAL_PADRAO, ...(JSON.parse(r.valor) as Partial<ConfigFiscal>) }; } catch { return { ...FISCAL_PADRAO }; }
}

/** Grava a configuração fiscal. O ambiente só muda aqui, por ação do usuário na tela. */
export function gravarFiscal(db: DB, c: ConfigFiscal) {
  db.prepare(`INSERT INTO configuracoes (chave, valor, atualizado_em) VALUES (?, ?, datetime('now'))
              ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em`)
    .run(CHAVE_CONFIG, JSON.stringify(c));
}

export { leiauteDo };

/** O que falta no cadastro fiscal do escritório (sem olhar cliente). */
export function faltasFiscais(db: DB): string[] {
  const c = lerFiscal(db), f: string[] = [];
  if (!cnpjValido(c.cnpj)) f.push("CNPJ");
  if (!c.razao_social.trim()) f.push("razão social");
  if (!/^\d{7}$/.test(soDigitos(c.municipio_ibge))) f.push("município (código IBGE)");
  if (!/^\d{6}$/.test(soDigitos(c.c_trib_nac))) f.push("código de tributação nacional");
  if (c.op_simples === "3" && !c.p_tot_trib_sn.trim()) f.push("% aproximado dos tributos do Simples");
  if (leiauteDo(c.ambiente) === "rtc") {
    if (!/^\d{3}$/.test(c.ibscbs_cst) || !/^\d{6}$/.test(c.ibscbs_cclass)) f.push("CST e cClassTrib do IBS/CBS");
    // Anexo I v1.02: E0959 (cClassTrib começa pelo CST) e E0322 (com o grupo IBS/CBS, o código NBS é obrigatório)
    else if (!c.ibscbs_cclass.startsWith(c.ibscbs_cst)) f.push("cClassTrib que comece pelo CST (os 3 primeiros dígitos)");
    if (!soDigitos(c.c_nbs)) f.push("código NBS (obrigatório com IBS/CBS)");
  }
  if (!certificadoGuardado(db)) f.push("certificado A1");
  return f;
}

export function provedorPadrao(db: DB, amb: Ambiente): SefinNacionalProvider {
  const cert = certificadoGuardado(db);
  if (!cert) throw new Error("Envie o certificado A1 em Configurações › Fiscal.");
  return new SefinNacionalProvider({ ambiente: amb, chavePem: cert.chavePem, certPem: cert.certPem });
}

/* ------------------------------- montagem ------------------------------- */

type FaturaNota = {
  id: number; cliente_id: number; assinatura_id: number | null; descricao: string; competencia: string; valor_centavos: number;
  status: string; cliente_nome: string; documento: string | null; email: string | null; telefone: string | null;
  cep: string | null; logradouro: string | null; numero: string | null; complemento: string | null; bairro: string | null;
  municipio_ibge: string | null; desc_cliente: string | null; desc_assinatura: string | null;
};

function fatura(db: DB, faturaId: number): FaturaNota | null {
  return (db.prepare(`SELECT f.id, f.cliente_id, f.assinatura_id, f.descricao, f.competencia, f.valor_centavos, f.status,
      c.nome AS cliente_nome, c.documento, c.email, c.telefone, c.cep, c.logradouro, c.numero, c.complemento, c.bairro, c.municipio_ibge,
      c.descricao_nota AS desc_cliente, a.descricao_nota AS desc_assinatura
    FROM faturas f JOIN clientes c ON c.id = f.cliente_id LEFT JOIN assinaturas a ON a.id = f.assinatura_id
    WHERE f.id = ? AND ${naArea("escritorio", "f.sistema_id")}`).get(faturaId) as FaturaNota | undefined) ?? null;
}

/** Descrição do serviço: a da assinatura, senão a do cliente, senão a padrão da Config. › Fiscal. */
export function descricaoDaNota(f: Pick<FaturaNota, "desc_assinatura" | "desc_cliente" | "competencia" | "cliente_nome" | "descricao">, padrao: string): string {
  const modelo = (f.desc_assinatura?.trim() || f.desc_cliente?.trim() || padrao || FISCAL_PADRAO.descricao_servico);
  return modelo.replaceAll("{competencia}", nomeMesLongo(f.competencia)).replaceAll("{cliente}", f.cliente_nome).replaceAll("{fatura}", f.descricao).slice(0, 2000);
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
function nomeMesLongo(comp: string) {
  const [a, m] = comp.split("-");
  return `${MESES[Number(m) - 1] ?? m}/${a}`;
}

/**
 * Data de competência (dCompet): no mês corrente, a data de emissão; em mês passado, o último dia daquele mês.
 * Competência futura é mantida e barrada por conferirDados.
 */
export function dataCompetencia(competencia: string, emissao: Date): string {
  const hojeBr = dataHoraBrasilia(emissao).slice(0, 10);
  if (competencia >= hojeBr.slice(0, 7)) return competencia === hojeBr.slice(0, 7) ? hojeBr : `${competencia}-01`;
  const [a, m] = competencia.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${competencia}-${String(ultimo).padStart(2, "0")}`;
}

function tomadorDe(f: FaturaNota): Tomador {
  return {
    documento: f.documento ?? "", nome: f.cliente_nome, email: f.email, telefone: f.telefone, cep: f.cep, logradouro: f.logradouro,
    numero: f.numero, complemento: f.complemento, bairro: f.bairro, municipio_ibge: f.municipio_ibge,
  };
}

function dados(cfg: ConfigFiscal, f: FaturaNota, numero: number, emissao: Date): DadosDps {
  return {
    ambiente: cfg.ambiente, leiaute: leiauteDo(cfg.ambiente), emissao, competencia: dataCompetencia(f.competencia, emissao),
    serie: soDigitos(cfg.serie) || "1", numero, prestador: cfg, tomador: tomadorDe(f),
    descricao: descricaoDaNota(f, cfg.descricao_servico), valorCentavos: f.valor_centavos, verAplic: VER_APLIC,
  };
}

/** Próximo número sem reservar (só para mostrar na prévia). */
function proximoNumero(db: DB, amb: Ambiente, serie: string): number {
  const r = db.prepare(`SELECT proximo FROM nfse_sequencia WHERE ambiente = ? AND serie = ?`).get(amb, serie) as { proximo: number } | undefined;
  return r?.proximo ?? 1;
}

/** Reserva o número (dentro de uma transação já aberta). */
function reservarNumero(db: DB, amb: Ambiente, serie: string): number {
  db.prepare(`INSERT INTO nfse_sequencia (ambiente, serie, proximo) VALUES (?, ?, 1) ON CONFLICT(ambiente, serie) DO NOTHING`).run(amb, serie);
  const { proximo } = db.prepare(`SELECT proximo FROM nfse_sequencia WHERE ambiente = ? AND serie = ?`).get(amb, serie) as { proximo: number };
  db.prepare(`UPDATE nfse_sequencia SET proximo = proximo + 1 WHERE ambiente = ? AND serie = ?`).run(amb, serie);
  return proximo;
}

export function notaViva(db: DB, faturaId: number, amb: Ambiente): Nota | null {
  return (db.prepare(`SELECT * FROM nfse_notas WHERE fatura_id = ? AND ambiente = ? AND status <> 'cancelada' ORDER BY id DESC LIMIT 1`)
    .get(faturaId, amb) as Nota | undefined) ?? null;
}

export type Previa = {
  faturaId: number; problemas: string[]; ambiente: Ambiente; nomeAmbiente: string; testes: boolean;
  tomador: Tomador; descricao: string; valorCentavos: number; competencia: string; serie: string; numero: number;
  issCentavos: number | null; notaExistente: Pick<Nota, "id" | "status"> | null; xsdErros: string[];
};

/** Prévia do que vai na nota (modal "Confirmar emissão"). Não reserva número nem envia nada. */
export async function previaNota(db: DB, faturaId: number, agora = new Date()): Promise<Previa | null> {
  const f = fatura(db, faturaId);
  if (!f) return null;
  const cfg = lerFiscal(db);
  const viva = notaViva(db, faturaId, cfg.ambiente);
  const serie = soDigitos(cfg.serie) || "1";
  const numero = viva && ["rejeitada", "erro"].includes(viva.status) ? viva.numero_dps : proximoNumero(db, cfg.ambiente, serie);
  const d = dados(cfg, f, numero, agora);
  const problemas = conferirDados(d);
  if (f.status === "cancelada") problemas.unshift("a fatura está cancelada");
  if (!certificadoGuardado(db)) problemas.push("certificado A1 (Configurações › Fiscal)");
  if (viva && ["emitida", "emitindo", "cancelando"].includes(viva.status)) problemas.unshift(`esta fatura já tem nota (${NOME_STATUS[viva.status].toLowerCase()})`);
  let xsdErros: string[] = [];
  if (!problemas.length) xsdErros = (await validarXsd(montarDps(d).xml, cfg.ambiente)).erros;
  return {
    faturaId, problemas, ambiente: cfg.ambiente, nomeAmbiente: NOME_AMBIENTE[cfg.ambiente], testes: cfg.ambiente === "2",
    tomador: d.tomador, descricao: d.descricao, valorCentavos: f.valor_centavos, competencia: d.competencia, serie, numero,
    issCentavos: issDe(cfg, f.valor_centavos), notaExistente: viva ? { id: viva.id, status: viva.status } : null, xsdErros,
  };
}

function issDe(cfg: ConfigFiscal, valor: number): number | null {
  const a = Number(cfg.aliquota_iss.replace(",", "."));
  return cfg.op_simples === "2" || !cfg.aliquota_iss.trim() || !Number.isFinite(a) ? null : Math.round((valor * a) / 100);
}

/* -------------------------------- emissão -------------------------------- */

export type ResultadoEmissao =
  | { ok: true; notaId: number; chave: string; numero: string | null; recuperada?: boolean }
  | { ok: false; notaId: number | null; erros: ErroSefin[]; tipo: "dados" | "rejeitada" | "sem_resposta" | "bloqueada" };

const errosLocais = (msgs: string[]): ErroSefin[] => msgs.map((m) => ({ codigo: "", descricao: m }));

/**
 * Emite a NFS-e de uma fatura (chamada pelo botão "Confirmar emissão").
 * `provedor` é injetável para testes; na tela usa o SefinNacionalProvider com o certificado guardado.
 */
export async function emitirNota(db: DB, faturaId: number, usuario: string, provedor?: ProvedorNfse, agora = new Date()): Promise<ResultadoEmissao> {
  const f = fatura(db, faturaId);
  if (!f) return { ok: false, notaId: null, erros: errosLocais(["Fatura não encontrada."]), tipo: "dados" };
  if (f.status === "cancelada") return { ok: false, notaId: null, erros: errosLocais(["A fatura está cancelada."]), tipo: "dados" };
  const cfg = lerFiscal(db);
  const amb = cfg.ambiente, serie = soDigitos(cfg.serie) || "1";
  const cert = certificadoGuardado(db);
  if (!cert) return { ok: false, notaId: null, erros: errosLocais(["Envie o certificado A1 em Configurações › Fiscal."]), tipo: "dados" };

  // 1) conferir os dados antes de reservar número
  const rascunho = dados(cfg, f, 1, agora);
  const problemas = conferirDados(rascunho);
  if (problemas.length) return { ok: false, notaId: null, erros: errosLocais(problemas.map((p) => `Falta: ${p}`)), tipo: "dados" };
  const xsd = await validarXsd(montarDps(rascunho).xml, amb);
  if (!xsd.valido) return { ok: false, notaId: null, erros: errosLocais(xsd.erros), tipo: "dados" };

  // 2) trava atômica: cria a nota "emitindo" ou passa uma rejeitada/sem resposta para "emitindo"
  let nota: Nota;
  let consultarAntes = false;
  db.exec("BEGIN IMMEDIATE");
  try {
    const viva = notaViva(db, faturaId, amb);
    if (viva && !["rejeitada", "erro", "preparada"].includes(viva.status)) {
      db.exec("ROLLBACK");
      const msg = viva.status === "emitida" ? "Esta fatura já tem nota emitida." : "Esta nota já está sendo enviada ou cancelada. Aguarde.";
      return { ok: false, notaId: viva.id, erros: errosLocais([msg]), tipo: "bloqueada" };
    }
    if (viva) {
      const r = db.prepare(`UPDATE nfse_notas SET status = 'emitindo', atualizado_em = datetime('now') WHERE id = ? AND status IN ('rejeitada','erro','preparada')`).run(viva.id);
      if (r.changes !== 1) throw new Error("trava");
      consultarAntes = viva.status === "erro";
      nota = { ...viva, status: "emitindo" };
    } else {
      const numero = reservarNumero(db, amb, serie);
      const id = idDps(cfg.municipio_ibge, cfg.cnpj, serie, numero);
      const r = db.prepare(`INSERT INTO nfse_notas (fatura_id, cliente_id, ambiente, serie, numero_dps, id_dps, valor_centavos, iss_centavos, status, criado_por)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'emitindo', ?)`).run(faturaId, f.cliente_id, amb, serie, numero, id, f.valor_centavos, issDe(cfg, f.valor_centavos), usuario);
      nota = db.prepare(`SELECT * FROM nfse_notas WHERE id = ?`).get(Number(r.lastInsertRowid)) as Nota;
    }
    db.exec("COMMIT");
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch { /* já desfeita */ }
    if ((e as Error).message.includes("UNIQUE") || (e as Error).message === "trava")
      return { ok: false, notaId: null, erros: errosLocais(["Esta fatura já está sendo emitida. Aguarde."]), tipo: "bloqueada" };
    throw e;
  }

  const prov = provedor ?? provedorPadrao(db, amb);
  const log = (status: "ok" | "erro", msg: string, extra?: Record<string, unknown>) =>
    registrarEvento(db, null, "saida", "nfse.emitir", status, msg, { nota: nota.id, fatura: faturaId, ambiente: amb, dps: nota.id_dps, ...extra });

  // 3) se a tentativa anterior ficou sem resposta, consulta antes de reenviar
  if (consultarAntes) {
    const recuperada = await recuperarSeJaEmitida(db, prov, nota, log);
    if (recuperada) return recuperada;
  }

  // 4) monta com o número reservado, assina e envia
  let xml: string;
  try {
    const d = dados(cfg, f, nota.numero_dps, agora);
    xml = assinarXml(montarDps(d).xml, "infDPS", cert.chavePem, cert.certPem);
  } catch (e) {
    marcar(db, nota.id, "rejeitada", errosLocais([`Não foi possível assinar a DPS: ${(e as Error).message}`]));
    log("erro", "Falha ao assinar a DPS");
    return { ok: false, notaId: nota.id, erros: errosLocais(["Não foi possível assinar a DPS com o certificado guardado."]), tipo: "dados" };
  }
  db.prepare(`UPDATE nfse_notas SET xml_enviado = ?, atualizado_em = datetime('now') WHERE id = ?`).run(xml, nota.id);

  let resp;
  try {
    resp = await prov.emitir(xml);
  } catch (e) {
    const erros = errosLocais([`Sem resposta da Sefin Nacional (${(e as Error).message}). Antes de tentar de novo, a Central vai consultar se a nota foi gerada.`]);
    marcar(db, nota.id, "erro", erros);
    log("erro", "Envio sem resposta", { motivo: (e as Error).message });
    return { ok: false, notaId: nota.id, erros, tipo: "sem_resposta" };
  }

  if (resp.ok) {
    gravarEmitida(db, nota.id, resp.chaveAcesso, resp.numeroNfse, resp.xmlNfse, agora);
    log("ok", `NFS-e ${resp.numeroNfse ?? ""} emitida`.replace("  ", " "), { http: 201, chave: resp.chaveAcesso, alertas: resp.alertas });
    return { ok: true, notaId: nota.id, chave: resp.chaveAcesso, numero: resp.numeroNfse };
  }

  // DPS com esta série/número já virou nota (E0014): busca a nota em vez de duplicar
  if (resp.erros.some((e) => e.codigo === "E0014")) {
    const r = await recuperarSeJaEmitida(db, prov, nota, log);
    if (r) return r;
  }
  if (resp.status >= 500 || resp.status === 0) {
    marcar(db, nota.id, "erro", resp.erros);
    log("erro", `Sefin Nacional respondeu HTTP ${resp.status}`, { http: resp.status, erros: resp.erros });
    return { ok: false, notaId: nota.id, erros: resp.erros, tipo: "sem_resposta" };
  }
  marcar(db, nota.id, "rejeitada", resp.erros);
  log("erro", "DPS rejeitada", { http: resp.status, erros: resp.erros });
  return { ok: false, notaId: nota.id, erros: resp.erros, tipo: "rejeitada" };
}

/** Pergunta à Sefin se a DPS desta nota já gerou NFS-e; se gerou, grava como emitida sem reenviar. */
async function recuperarSeJaEmitida(
  db: DB, prov: ProvedorNfse, nota: Nota, log: (s: "ok" | "erro", m: string, x?: Record<string, unknown>) => void,
): Promise<ResultadoEmissao | null> {
  let c;
  try { c = await prov.consultarDps(nota.id_dps); } catch { return null; }
  if (!c.ok || !c.chaveAcesso) return null;
  let xml: string | undefined, numero: string | null = null;
  try {
    const n = await prov.consultar(c.chaveAcesso);
    xml = n.xmlNfse;
    numero = xml ? (/<nNFSe>(\d+)<\/nNFSe>/.exec(xml)?.[1] ?? null) : null;
  } catch { /* fica sem o XML; dá para consultar de novo depois */ }
  gravarEmitida(db, nota.id, c.chaveAcesso, numero, xml ?? null, new Date());
  log("ok", "Nota já existia na Sefin; recuperada pela consulta da DPS (sem reenviar)", { chave: c.chaveAcesso });
  return { ok: true, notaId: nota.id, chave: c.chaveAcesso, numero, recuperada: true };
}

function gravarEmitida(db: DB, id: number, chave: string, numero: string | null, xml: string | null, quando: Date) {
  db.prepare(`UPDATE nfse_notas SET status = 'emitida', chave_acesso = ?, numero_nfse = ?, xml_autorizado = COALESCE(?, xml_autorizado),
      emitida_em = ?, erros = NULL, atualizado_em = datetime('now') WHERE id = ?`).run(chave, numero, xml, quando.toISOString(), id);
}

function marcar(db: DB, id: number, status: StatusNota, erros: ErroSefin[] | null) {
  db.prepare(`UPDATE nfse_notas SET status = ?, erros = ?, atualizado_em = datetime('now') WHERE id = ?`)
    .run(status, erros ? JSON.stringify(erros) : null, id);
}

/** Notas presas em "emitindo" (servidor caiu no meio do envio) viram "sem resposta" para poder consultar. */
export function destravarNotas(db: DB, minutos = 5) {
  db.prepare(`UPDATE nfse_notas SET status = 'erro', erros = ?, atualizado_em = datetime('now')
    WHERE status = 'emitindo' AND atualizado_em < datetime('now', ?)`)
    .run(JSON.stringify(errosLocais(["O envio foi interrompido. A Central vai consultar a Sefin antes de reenviar."])), `-${minutos} minutes`);
  db.prepare(`UPDATE nfse_notas SET status = 'emitida', atualizado_em = datetime('now')
    WHERE status = 'cancelando' AND atualizado_em < datetime('now', ?)`).run(`-${minutos} minutes`);
}

export function errosDaNota(n: Pick<Nota, "erros">): ErroSefin[] {
  try { return n.erros ? (JSON.parse(n.erros) as ErroSefin[]) : []; } catch { return []; }
}

/* ------------------------------ cancelamento ----------------------------- */

export type ResultadoCancelamento = { ok: boolean; erros: ErroSefin[]; semResposta?: boolean };

export async function cancelarNota(
  db: DB, notaId: number, motivo: "1" | "2" | "9", descricao: string, usuario: string, provedor?: ProvedorNfse, agora = new Date(),
): Promise<ResultadoCancelamento> {
  if (!(motivo in MOTIVOS_CANCELAMENTO)) return { ok: false, erros: errosLocais(["Escolha o motivo do cancelamento."]) };
  const texto = descricao.trim();
  if (texto.length < 15 || texto.length > 255) return { ok: false, erros: errosLocais(["Explique o motivo com 15 a 255 caracteres."]) };
  const nota = db.prepare(`SELECT * FROM nfse_notas WHERE id = ?`).get(notaId) as Nota | undefined;
  if (!nota || !nota.chave_acesso) return { ok: false, erros: errosLocais(["Nota não encontrada."]) };
  const cert = certificadoGuardado(db);
  if (!cert) return { ok: false, erros: errosLocais(["Envie o certificado A1 em Configurações › Fiscal."]) };
  const cfg = lerFiscal(db);

  const trava = db.prepare(`UPDATE nfse_notas SET status = 'cancelando', atualizado_em = datetime('now') WHERE id = ? AND status = 'emitida'`).run(notaId);
  if (trava.changes !== 1) return { ok: false, erros: errosLocais(["Esta nota não está emitida (ou já está sendo cancelada)."]) };

  const prov = provedor ?? provedorPadrao(db, nota.ambiente);
  const log = (status: "ok" | "erro", msg: string, extra?: Record<string, unknown>) =>
    registrarEvento(db, null, "saida", "nfse.cancelar", status, msg, { nota: notaId, ambiente: nota.ambiente, chave: nota.chave_acesso, motivo, por: usuario, ...extra });
  const voltar = (erros: ErroSefin[]) =>
    db.prepare(`UPDATE nfse_notas SET status = 'emitida', erros = ?, atualizado_em = datetime('now') WHERE id = ?`).run(JSON.stringify(erros), notaId);

  let xml: string;
  try {
    const p = montarPedidoCancelamento({ ambiente: nota.ambiente, chaveAcesso: nota.chave_acesso, cnpjAutor: cfg.cnpj, motivo, descricao: texto, quando: agora, verAplic: VER_APLIC });
    const v = await validarXsd(p.xml, nota.ambiente, "pedRegEvento");
    if (!v.valido) { voltar(errosLocais(v.erros)); return { ok: false, erros: errosLocais(v.erros) }; }
    xml = assinarXml(p.xml, "infPedReg", cert.chavePem, cert.certPem);
  } catch (e) {
    const erros = errosLocais([`Não foi possível montar o pedido: ${(e as Error).message}`]);
    voltar(erros);
    return { ok: false, erros };
  }

  let r;
  try {
    r = await prov.cancelar(nota.chave_acesso, xml);
  } catch (e) {
    // não sabemos se foi registrado: confere antes de liberar
    const conf = await prov.consultarCancelamento(nota.chave_acesso).catch(() => null);
    if (conf?.ok) return concluirCancelamento(db, notaId, motivo, texto, conf.xmlEvento ?? null, log);
    const erros = errosLocais([`Sem resposta da Sefin Nacional (${(e as Error).message}). Confira e tente de novo.`]);
    voltar(erros);
    log("erro", "Cancelamento sem resposta");
    return { ok: false, erros, semResposta: true };
  }
  if (r.ok) return concluirCancelamento(db, notaId, motivo, texto, r.xmlEvento ?? null, log);
  voltar(r.erros);
  log("erro", "Cancelamento recusado", { http: r.status, erros: r.erros });
  return { ok: false, erros: r.erros };
}

function concluirCancelamento(db: DB, id: number, motivo: string, texto: string, xml: string | null, log: (s: "ok" | "erro", m: string) => void): ResultadoCancelamento {
  db.prepare(`UPDATE nfse_notas SET status = 'cancelada', xml_cancelamento = ?, motivo_cancelamento = ?, erros = NULL, atualizado_em = datetime('now') WHERE id = ?`)
    .run(xml, `${MOTIVOS_CANCELAMENTO[motivo as "1"]}: ${texto}`, id);
  log("ok", "NFS-e cancelada");
  return { ok: true, erros: [] };
}

/* ------------------------------ DANFSe e XML ----------------------------- */

export async function danfse(db: DB, notaId: number, provedor?: ProvedorNfse): Promise<{ ok: true; pdf: Buffer } | { ok: false; erro: string }> {
  const n = db.prepare(`SELECT id, ambiente, chave_acesso, pdf, status FROM nfse_notas WHERE id = ?`).get(notaId) as
    { id: number; ambiente: Ambiente; chave_acesso: string | null; pdf: Uint8Array | null; status: string } | undefined;
  if (!n?.chave_acesso) return { ok: false, erro: "Nota sem chave de acesso." };
  if (n.pdf && n.status !== "cancelada") return { ok: true, pdf: Buffer.from(n.pdf) };
  const prov = provedor ?? provedorPadrao(db, n.ambiente);
  try {
    const r = await prov.baixarDanfse(n.chave_acesso);
    registrarEvento(db, null, "saida", "nfse.danfse", r.ok ? "ok" : "erro", r.ok ? "DANFSe baixado" : `DANFSe: HTTP ${r.status}`, { nota: notaId, erros: r.erros });
    if (!r.ok || !r.pdf) return { ok: false, erro: r.erros[0]?.descricao || `A Sefin não devolveu o PDF (HTTP ${r.status}).` };
    db.prepare(`UPDATE nfse_notas SET pdf = ? WHERE id = ?`).run(r.pdf, notaId);
    return { ok: true, pdf: r.pdf };
  } catch (e) {
    return { ok: false, erro: `Sem resposta do ADN: ${(e as Error).message}` };
  }
}

export function xmlDaNota(db: DB, notaId: number): { xml: string; nome: string } | null {
  const n = db.prepare(`SELECT chave_acesso, numero_dps, xml_autorizado, xml_cancelamento, status FROM nfse_notas WHERE id = ?`).get(notaId) as
    { chave_acesso: string | null; numero_dps: number; xml_autorizado: string | null; xml_cancelamento: string | null; status: string } | undefined;
  if (!n?.xml_autorizado) return null;
  return { xml: n.xml_autorizado, nome: `NFSe-${n.chave_acesso ?? n.numero_dps}.xml` };
}

/* ------------------------------- listagens ------------------------------- */

const COLS = `n.id, n.fatura_id, n.cliente_id, n.ambiente, n.serie, n.numero_dps, n.id_dps, n.chave_acesso, n.numero_nfse, n.emitida_em,
  n.valor_centavos, n.iss_centavos, n.status, n.erros, n.motivo_cancelamento, n.criado_por, n.criado_em, n.atualizado_em,
  (n.pdf IS NOT NULL) AS tem_pdf, (n.xml_autorizado IS NOT NULL) AS tem_xml`;

/** Nota mais recente de cada fatura no ambiente atual (para a coluna "Nota" do Faturamento). */
export function notasPorFatura(db: DB, faturaIds: number[]): Map<number, Nota> {
  const out = new Map<number, Nota>();
  if (!faturaIds.length) return out;
  const amb = lerFiscal(db).ambiente;
  const rows = db.prepare(`SELECT ${COLS} FROM nfse_notas n WHERE n.ambiente = ? AND n.fatura_id IN (${faturaIds.map(() => "?").join(",")}) ORDER BY n.id`)
    .all(amb, ...faturaIds) as unknown as Nota[];
  for (const r of rows) out.set(r.fatura_id, r);
  return out;
}

export function notasDoCliente(db: DB, clienteId: number): (Nota & { competencia: string; fatura: string })[] {
  return db.prepare(`SELECT ${COLS}, f.competencia, f.descricao AS fatura FROM nfse_notas n JOIN faturas f ON f.id = n.fatura_id
    WHERE n.cliente_id = ? ORDER BY n.id DESC LIMIT 100`).all(clienteId) as unknown as (Nota & { competencia: string; fatura: string })[];
}

export function nota(db: DB, id: number): (Nota & { cliente_nome: string; telefone: string | null; email: string | null; competencia: string }) | null {
  return (db.prepare(`SELECT ${COLS}, c.nome AS cliente_nome, c.telefone, c.email, f.competencia FROM nfse_notas n
    JOIN faturas f ON f.id = n.fatura_id JOIN clientes c ON c.id = f.cliente_id WHERE n.id = ?`).get(id) as never) ?? null;
}

/**
 * Fila "Notas para emitir": faturas a partir de `fila_desde` sem nota viva no ambiente atual.
 * "ao_baixar": só as pagas; "ao_gerar": todas as não canceladas. "nao": fila vazia (emissão só pelo botão da fatura).
 * A fila só sugere; quem emite é o usuário, confirmando em lote.
 */
export function filaParaEmitir(db: DB): { id: number; cliente_id: number; cliente: string; descricao: string; competencia: string; valor_centavos: number; status: string }[] {
  const cfg = lerFiscal(db);
  if (cfg.emissao_auto === "nao") return [];
  const desde = cfg.fila_desde || mesAtual();
  return db.prepare(`SELECT f.id, f.cliente_id, c.nome AS cliente, f.descricao, f.competencia, f.valor_centavos, f.status
    FROM faturas f JOIN clientes c ON c.id = f.cliente_id
    WHERE ${naArea("escritorio", "f.sistema_id")} AND f.competencia >= ? AND f.status ${cfg.emissao_auto === "ao_baixar" ? "= 'paga'" : "<> 'cancelada'"}
      AND NOT EXISTS (SELECT 1 FROM nfse_notas n WHERE n.fatura_id = f.id AND n.ambiente = ? AND n.status <> 'cancelada')
    ORDER BY f.competencia, c.nome`).all(desde, cfg.ambiente) as never;
}

/** Números para o Dashboard. Só aparece quando a NFS-e está configurada. */
export function resumoNotas(db: DB): {
  configurada: boolean; pagasSemNota: number; rejeitadas: number; semResposta: number; ambiente: Ambiente;
  /** soma (centavos) das faturas pagas sem nota e das notas rejeitadas/sem resposta, para ordenar os alertas por valor */
  valorSemNota: number; valorProblema: number;
} {
  const cfg = lerFiscal(db);
  const configurada = cnpjValido(cfg.cnpj) && !!certificadoGuardado(db);
  if (!configurada) return { configurada, pagasSemNota: 0, rejeitadas: 0, semResposta: 0, ambiente: cfg.ambiente, valorSemNota: 0, valorProblema: 0 };
  const desde = cfg.fila_desde || mesAtual();
  const pagas = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(f.valor_centavos), 0) AS v FROM faturas f WHERE ${naArea("escritorio", "f.sistema_id")} AND f.status = 'paga' AND f.competencia >= ?
    AND NOT EXISTS (SELECT 1 FROM nfse_notas n WHERE n.fatura_id = f.id AND n.ambiente = ? AND n.status <> 'cancelada')`).get(desde, cfg.ambiente) as { n: number; v: number };
  const st = db.prepare(`SELECT status, COUNT(*) AS n, COALESCE(SUM(valor_centavos), 0) AS v FROM nfse_notas WHERE ambiente = ? AND status IN ('rejeitada','erro') GROUP BY status`).all(cfg.ambiente) as { status: string; n: number; v: number }[];
  return {
    configurada, ambiente: cfg.ambiente, pagasSemNota: pagas.n, valorSemNota: pagas.v, valorProblema: st.reduce((t, x) => t + x.v, 0),
    rejeitadas: st.find((s) => s.status === "rejeitada")?.n ?? 0, semResposta: st.find((s) => s.status === "erro")?.n ?? 0,
  };
}

/* ------------------------------- mensagens ------------------------------- */

export function mensagemEnvio(modelo: string, n: { cliente_nome: string; numero_nfse: string | null; numero_dps: number; competencia: string; valor_centavos: number; chave_acesso: string | null }): string {
  return (modelo || FISCAL_PADRAO.modelo_envio)
    .replaceAll("{nome}", n.cliente_nome.split(" ")[0])
    .replaceAll("{numero}", n.numero_nfse ?? String(n.numero_dps))
    .replaceAll("{competencia}", nomeMes(n.competencia.slice(0, 7)))
    .replaceAll("{valor}", brl(n.valor_centavos))
    .replaceAll("{chave}", n.chave_acesso ?? "");
}

/**
 * Explicação do prazo de cancelamento. O prazo é definido por cada município no convênio (regra E0822);
 * depois dele, o caminho é a "Solicitação de Análise Fiscal para Cancelamento" (evento 101103), feita no portal.
 */
export const TEXTO_PRAZO_CANCELAMENTO =
  "O prazo para cancelar é definido pelo seu município. Se a Sefin recusar por prazo vencido, o cancelamento passa a ser um pedido de análise fiscal, feito no Emissor Nacional (nfse.gov.br).";

/** Traduz mensagens de rejeição conhecidas para um texto curto com o lugar onde corrigir. */
export function ondeCorrigir(e: ErroSefin): { texto: string; link: string | null } {
  const d = `${e.codigo ? e.codigo + " – " : ""}${e.descricao}${e.complemento ? ` (${e.complemento})` : ""}`;
  const t = `${e.descricao} ${e.complemento ?? ""}`.toLowerCase();
  if (/tomador|toma\b|cpf|cnpj do tomador|endere/.test(t) && !/prestador/.test(t)) return { texto: d, link: "cliente" };
  if (/prestador|emitente|aliquota|alíquota|tributa|regime|simples|ibs|cbs|cclass|munic/.test(t)) return { texto: d, link: "/configuracoes?aba=fiscal" };
  if (/certificado|assinatura/.test(t)) return { texto: d, link: "/configuracoes?aba=fiscal" };
  return { texto: d, link: null };
}

/* ------------------------------ tela Notas fiscais ------------------------------ */

/**
 * Estados visíveis da nota (§5.3). "Autorizada" só para status "emitida", que a Central só grava
 * com a chave de acesso devolvida pela Sefin (ou confirmada na consulta). Nada aparece como autorizado antes disso.
 */
export type TomEstado = "ok" | "warn" | "bad" | "info" | "inativo";
export const ESTADO_NOTA: Record<StatusNota, { rotulo: string; tom: TomEstado }> = {
  preparada: { rotulo: "Pronta", tom: "info" },
  emitindo: { rotulo: "Processando", tom: "info" },
  emitida: { rotulo: "Autorizada", tom: "ok" },
  rejeitada: { rotulo: "Rejeitada", tom: "bad" },
  erro: { rotulo: "Sem resposta", tom: "warn" },
  cancelando: { rotulo: "Cancelando", tom: "info" },
  cancelada: { rotulo: "Cancelada", tom: "inativo" },
};

export type FiltroNotas = "atencao" | "autorizadas" | "canceladas" | "todas";
const ATENCAO: StatusNota[] = ["preparada", "emitindo", "rejeitada", "erro", "cancelando"];
export type LinhaNota = Nota & { cliente: string; competencia: string; fatura: string };

/** Notas do ambiente atual (o da Configuração Fiscal), mais novas primeiro. */
export function listarNotas(db: DB, filtro: FiltroNotas, limite = 200): LinhaNota[] {
  const amb = lerFiscal(db).ambiente;
  const st = filtro === "atencao" ? ATENCAO : filtro === "autorizadas" ? ["emitida"] : filtro === "canceladas" ? ["cancelada"] : null;
  return db.prepare(`SELECT ${COLS}, c.nome AS cliente, f.competencia, f.descricao AS fatura FROM nfse_notas n
      JOIN faturas f ON f.id = n.fatura_id JOIN clientes c ON c.id = f.cliente_id
      WHERE n.ambiente = ? ${st ? `AND n.status IN (${st.map(() => "?").join(",")})` : ""} ORDER BY n.id DESC LIMIT ?`)
    .all(amb, ...(st ?? []), limite) as unknown as LinhaNota[];
}

export function contarNotas(db: DB): Record<FiltroNotas, number> {
  const amb = lerFiscal(db).ambiente;
  const rs = db.prepare(`SELECT status, COUNT(*) AS n FROM nfse_notas WHERE ambiente = ? GROUP BY status`).all(amb) as { status: StatusNota; n: number }[];
  const soma = (f: (s: StatusNota) => boolean) => rs.filter((r) => f(r.status)).reduce((t, r) => t + r.n, 0);
  return { atencao: soma((s) => ATENCAO.includes(s)), autorizadas: soma((s) => s === "emitida"), canceladas: soma((s) => s === "cancelada"), todas: soma(() => true) };
}
