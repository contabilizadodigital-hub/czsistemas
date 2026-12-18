import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { normalizarDocumento, soDigitos } from "../formatos.ts";
import { cifrar, decifrar } from "../nfse/certificado.ts";
import { hoje } from "../util.ts";
import { InterApi, transporteMtls, type AmbienteInter, type CobrancaInter, type EmitirCobranca, type SituacaoInter, type Transporte } from "./api.ts";

type DB = DatabaseSync;

/* ------------------------------ configuração (sem segredos) ------------------------------ */

export type ConfigInter = {
  /** Só a pessoa troca para produção, na tela. Começa no sandbox. */
  ambiente: AmbienteInter;
  /** Conta corrente (só números, com o dígito). Opcional: só quando a integração tem mais de uma conta. */
  conta_corrente: string;
  /** numDiasAgenda: dias corridos após o vencimento para o Inter baixar a cobrança no banco (0 a 60). */
  dias_agenda: number;
  /** Mensagem impressa no boleto (linha 1, até 78 caracteres). */
  mensagem: string;
};

export const INTER_PADRAO: ConfigInter = { ambiente: "sandbox", conta_corrente: "", dias_agenda: 30, mensagem: "" };
const CHAVE_CONFIG = "inter";

export function lerInter(db: DB): ConfigInter {
  const r = db.prepare(`SELECT valor FROM configuracoes WHERE chave = ?`).get(CHAVE_CONFIG) as { valor: string } | undefined;
  if (!r) return { ...INTER_PADRAO };
  try { return { ...INTER_PADRAO, ...(JSON.parse(r.valor) as Partial<ConfigInter>) }; } catch { return { ...INTER_PADRAO }; }
}

export function gravarInter(db: DB, c: ConfigInter) {
  db.prepare(`INSERT INTO configuracoes (chave, valor, atualizado_em) VALUES (?, ?, datetime('now'))
              ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em`)
    .run(CHAVE_CONFIG, JSON.stringify(c));
}

/* ------------------------------ credenciais (criptografadas) ------------------------------ */

export type InfoCredenciais = { clientId: string; titular: string | null; validoAte: string | null; enviadoEm: string; diasParaVencer: number | null };

/** Confere o certificado (.crt), a chave (.key) e se um é par do outro; guarda tudo criptografado. */
export function guardarCredenciaisInter(db: DB, d: { clientId: string; clientSecret: string; certPem: string; chavePem: string }) {
  const clientId = d.clientId.trim(), clientSecret = d.clientSecret.trim();
  if (!clientId || !clientSecret) throw new Error("Preencha o Client ID e o Client Secret da integração.");
  let x509: crypto.X509Certificate, chave: crypto.KeyObject;
  try { x509 = new crypto.X509Certificate(d.certPem); } catch { throw new Error("O arquivo do certificado (.crt) não é válido."); }
  try { chave = crypto.createPrivateKey(d.chavePem); } catch { throw new Error("O arquivo da chave (.key) não é válido."); }
  if (!x509.checkPrivateKey(chave)) throw new Error("A chave (.key) não é do mesmo certificado (.crt). Use os dois arquivos baixados da mesma integração.");
  const titular = (x509.subject.match(/CN=([^\n,]+)/)?.[1] ?? x509.subject).slice(0, 120);
  const validoAte = new Date(x509.validTo).toISOString().slice(0, 10);
  db.prepare(`INSERT INTO inter_credenciais (id, client_id, secret_cifrado, cert_cifrado, chave_cifrada, cert_titular, cert_valido_ate, enviado_em)
      VALUES (1, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET client_id = excluded.client_id, secret_cifrado = excluded.secret_cifrado, cert_cifrado = excluded.cert_cifrado,
        chave_cifrada = excluded.chave_cifrada, cert_titular = excluded.cert_titular, cert_valido_ate = excluded.cert_valido_ate, enviado_em = excluded.enviado_em`)
    .run(clientId, cifrar(Buffer.from(clientSecret)), cifrar(Buffer.from(d.certPem)), cifrar(Buffer.from(d.chavePem)), titular, validoAte);
  return { titular, validoAte };
}

export function infoCredenciaisInter(db: DB): InfoCredenciais | null {
  const r = db.prepare(`SELECT client_id, cert_titular, cert_valido_ate, enviado_em FROM inter_credenciais WHERE id = 1`).get() as Record<string, string | null> | undefined;
  if (!r) return null;
  return {
    clientId: r.client_id!, titular: r.cert_titular, validoAte: r.cert_valido_ate, enviadoEm: r.enviado_em!,
    diasParaVencer: r.cert_valido_ate ? Math.floor((Date.parse(r.cert_valido_ate) - Date.now()) / 86_400_000) : null,
  };
}

export function removerCredenciaisInter(db: DB) {
  db.prepare(`DELETE FROM inter_credenciais WHERE id = 1`).run();
}

/** Monta o cliente da API com as credenciais guardadas (só no servidor, na hora do clique). */
export function apiInter(db: DB, transporte?: Transporte): InterApi | null {
  const r = db.prepare(`SELECT client_id, secret_cifrado, cert_cifrado, chave_cifrada FROM inter_credenciais WHERE id = 1`).get() as
    { client_id: string; secret_cifrado: Uint8Array; cert_cifrado: Uint8Array; chave_cifrada: Uint8Array } | undefined;
  if (!r) return null;
  const cfg = lerInter(db);
  const t = transporte ?? transporteMtls(decifrar(Buffer.from(r.cert_cifrado)).toString("utf8"), decifrar(Buffer.from(r.chave_cifrada)).toString("utf8"));
  return new InterApi({
    ambiente: cfg.ambiente, clientId: r.client_id, clientSecret: decifrar(Buffer.from(r.secret_cifrado)).toString("utf8"),
    transporte: t, contaCorrente: cfg.conta_corrente || null, compartilharToken: !transporte,
  });
}

/* ------------------------------ cobranças ------------------------------ */

export const NOME_SITUACAO: Record<SituacaoInter, string> = {
  EM_PROCESSAMENTO: "Gerando…", A_RECEBER: "A receber", ATRASADO: "Atrasada", RECEBIDO: "Paga no banco", MARCADO_RECEBIDO: "Marcada como paga",
  CANCELADO: "Cancelada", EXPIRADO: "Expirada", FALHA_EMISSAO: "Falha ao gerar", PROTESTO: "Em protesto",
};
const FINAIS = new Set<string>(["RECEBIDO", "MARCADO_RECEBIDO", "CANCELADO", "EXPIRADO", "FALHA_EMISSAO"]);

export type CobrancaLocal = {
  id: number; fatura_id: number; ambiente: AmbienteInter; codigo_solicitacao: string; seu_numero: string; situacao: SituacaoInter;
  valor_nominal_centavos: number; valor_recebido_centavos: number | null; origem_recebimento: string | null; data_situacao: string | null;
  linha_digitavel: string | null; pix_copia_e_cola: string | null; txid: string | null; criado_em: string; atualizado_em: string;
};

/** A cobrança "viva" (ou a última) de cada fatura, no ambiente atual. */
export function cobrancasPorFatura(db: DB, faturaIds: number[]): Map<number, CobrancaLocal> {
  const m = new Map<number, CobrancaLocal>();
  if (!faturaIds.length) return m;
  const amb = lerInter(db).ambiente;
  const rs = db.prepare(`SELECT * FROM inter_cobrancas WHERE ambiente = ? AND fatura_id IN (${faturaIds.map(() => "?").join(",")}) ORDER BY id`)
    .all(amb, ...faturaIds) as unknown as CobrancaLocal[];
  for (const r of rs) {
    const atual = m.get(r.fatura_id);
    // prefere a viva; entre as encerradas, a mais nova
    if (!atual || !["CANCELADO", "EXPIRADO", "FALHA_EMISSAO"].includes(r.situacao) || ["CANCELADO", "EXPIRADO", "FALHA_EMISSAO"].includes(atual.situacao)) m.set(r.fatura_id, r);
  }
  return m;
}

const centavos = (v: string | number | undefined | null) => (v === undefined || v === null || v === "" ? null : Math.round(Number(v) * 100));

/** O que falta no cadastro do cliente para o Inter aceitar o pagador (campos obrigatórios do PagadorBase). */
export function faltasPagador(c: Record<string, any>): string[] {
  const f: string[] = [];
  const doc = normalizarDocumento(c.documento);
  if (doc.length !== 11 && doc.length !== 14) f.push("CPF/CNPJ");
  if (!String(c.nome ?? "").trim()) f.push("nome");
  if (!String(c.logradouro ?? "").trim()) f.push("endereço");
  if (!String(c.municipio ?? "").trim()) f.push("cidade");
  if (!/^[A-Z]{2}$/.test(String(c.uf ?? "").toUpperCase())) f.push("UF");
  if (soDigitos(c.cep).length !== 8) f.push("CEP");
  return f;
}

/** Monta o corpo de POST /cobrancas para uma fatura (seuNumero = número da fatura na Central). */
export function montarCobranca(db: DB, faturaId: number): EmitirCobranca {
  const f = db.prepare(`SELECT f.*, c.nome, c.documento, c.email, c.telefone, c.cep, c.logradouro, c.numero, c.complemento, c.bairro, c.municipio, c.uf
    FROM faturas f JOIN clientes c ON c.id = f.cliente_id WHERE f.id = ?`).get(faturaId) as Record<string, any> | undefined;
  if (!f) throw new Error("Fatura não encontrada.");
  if (f.status !== "pendente") throw new Error("Só dá para gerar cobrança de fatura pendente.");
  if (f.valor_centavos < 250) throw new Error("O Inter só aceita cobranças a partir de R$ 2,50.");
  const faltas = faltasPagador(f);
  if (faltas.length) throw new Error(`Complete o cadastro do cliente para o boleto: falta ${faltas.join(", ")}.`);
  const cfg = lerInter(db);
  const doc = normalizarDocumento(f.documento);
  const tel = soDigitos(f.telefone).replace(/^55(?=\d{10,11}$)/, "");
  const email = String(f.email ?? "").trim();
  return {
    seuNumero: String(f.id).slice(0, 15),
    valorNominal: f.valor_centavos / 100,
    dataVencimento: String(f.vencimento).slice(0, 10),
    numDiasAgenda: Math.min(60, Math.max(0, Math.round(cfg.dias_agenda))),
    pagador: {
      cpfCnpj: doc, tipoPessoa: doc.length === 14 ? "JURIDICA" : "FISICA", nome: String(f.nome).trim().slice(0, 100),
      endereco: String(f.logradouro).trim().slice(0, 100), numero: String(f.numero ?? "").trim().slice(0, 10) || undefined,
      complemento: String(f.complemento ?? "").trim().slice(0, 30) || undefined, bairro: String(f.bairro ?? "").trim().slice(0, 60) || undefined,
      cidade: String(f.municipio).trim().slice(0, 60), uf: String(f.uf).toUpperCase(), cep: soDigitos(f.cep),
      ...(email && email.length <= 50 ? { email } : {}),
      ...(tel.length >= 10 && tel.length <= 11 ? { ddd: tel.slice(0, 2), telefone: tel.slice(2) } : {}),
    },
    ...(cfg.mensagem.trim() ? { mensagem: { linha1: cfg.mensagem.trim().slice(0, 78) } } : {}),
  };
}

function aplicarRetorno(db: DB, codigo: string, r: CobrancaInter) {
  db.prepare(`UPDATE inter_cobrancas SET situacao = ?, data_situacao = COALESCE(?, data_situacao), valor_recebido_centavos = COALESCE(?, valor_recebido_centavos),
      origem_recebimento = COALESCE(?, origem_recebimento), linha_digitavel = COALESCE(?, linha_digitavel), pix_copia_e_cola = COALESCE(?, pix_copia_e_cola),
      txid = COALESCE(?, txid), motivo_cancelamento = COALESCE(?, motivo_cancelamento), atualizado_em = datetime('now')
    WHERE codigo_solicitacao = ?`).run(
    r.cobranca.situacao, r.cobranca.dataSituacao ?? null, centavos(r.cobranca.valorTotalRecebido), r.cobranca.origemRecebimento ?? null,
    r.boleto?.linhaDigitavel ?? null, r.pix?.pixCopiaECola ?? null, r.pix?.txid ?? null, r.cobranca.motivoCancelamento ?? null, codigo,
  );
}

/** Gera a cobrança no Inter (clique da pessoa, depois da confirmação). Não dá baixa em nada. */
export async function gerarCobrancaInter(db: DB, faturaId: number, api: InterApi, usuario: string | null): Promise<CobrancaLocal> {
  const amb = lerInter(db).ambiente;
  const viva = cobrancasPorFatura(db, [faturaId]).get(faturaId);
  if (viva && !["CANCELADO", "EXPIRADO", "FALHA_EMISSAO"].includes(viva.situacao)) throw new Error("Esta fatura já tem uma cobrança no Inter.");
  const corpo = montarCobranca(db, faturaId);
  const codigo = await api.emitir(corpo);
  db.prepare(`INSERT INTO inter_cobrancas (fatura_id, ambiente, codigo_solicitacao, seu_numero, valor_nominal_centavos, criado_por) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(faturaId, amb, codigo, corpo.seuNumero, Math.round(corpo.valorNominal * 100), usuario);
  // a emissão é assíncrona: tenta já trazer a linha digitável e o Pix (se ainda estiver gerando, vem na próxima consulta)
  try { aplicarRetorno(db, codigo, await api.recuperar(codigo)); } catch { /* fica "Gerando…" até a próxima consulta */ }
  return db.prepare(`SELECT * FROM inter_cobrancas WHERE codigo_solicitacao = ?`).get(codigo) as unknown as CobrancaLocal;
}

/**
 * "Buscar pagamentos no Inter": atualiza a situação das cobranças em aberto (uma consulta paginada por data de emissão).
 * Só lê do banco e atualiza a tabela inter_cobrancas. Nenhuma fatura recebe baixa aqui.
 */
export async function atualizarCobrancasInter(db: DB, api: InterApi): Promise<{ consultadas: number; atualizadas: number; recebidas: number }> {
  const amb = lerInter(db).ambiente;
  const abertas = db.prepare(`SELECT codigo_solicitacao, situacao, linha_digitavel, criado_em FROM inter_cobrancas WHERE ambiente = ?`).all(amb) as
    { codigo_solicitacao: string; situacao: string; linha_digitavel: string | null; criado_em: string }[];
  const pendentes = abertas.filter((a) => !FINAIS.has(a.situacao));
  if (!pendentes.length) return { consultadas: 0, atualizadas: 0, recebidas: 0 };
  const desde = pendentes.map((p) => p.criado_em.slice(0, 10)).sort()[0]!;
  // a data de emissão do Inter pode ser a do dia seguinte perto da meia-noite: folga de 1 dia
  const ini = new Date(Date.parse(desde) - 86_400_000).toISOString().slice(0, 10);
  const lista = await api.listarPorEmissao(ini, hoje());
  const porCodigo = new Map(lista.map((c) => [c.cobranca.codigoSolicitacao, c]));
  let atualizadas = 0, recebidas = 0;
  for (const p of pendentes) {
    let r = porCodigo.get(p.codigo_solicitacao);
    if (!r && p.situacao === "EM_PROCESSAMENTO") { try { r = await api.recuperar(p.codigo_solicitacao); } catch { /* tenta na próxima */ } }
    if (!r) continue;
    if (r.cobranca.situacao !== p.situacao || (!p.linha_digitavel && r.boleto?.linhaDigitavel)) atualizadas++;
    if (r.cobranca.situacao === "RECEBIDO" && p.situacao !== "RECEBIDO") recebidas++;
    aplicarRetorno(db, p.codigo_solicitacao, r);
  }
  return { consultadas: pendentes.length, atualizadas, recebidas };
}

export type ConfirmadoPeloBanco = {
  fatura_id: number; cliente_id: number; cliente: string; descricao: string; competencia: string; vencimento: string;
  valor_centavos: number; recebido_centavos: number | null; data_pagamento: string | null; origem: string | null; divergente: boolean;
};

/** Faturas ainda pendentes na Central cuja cobrança o Inter informou como paga: esperam o "Dar baixa" da pessoa. */
export function confirmadosPeloBanco(db: DB): ConfirmadoPeloBanco[] {
  const amb = lerInter(db).ambiente;
  const rs = db.prepare(`SELECT f.id AS fatura_id, f.cliente_id, c.nome AS cliente, f.descricao, f.competencia, f.vencimento, f.valor_centavos,
      i.valor_recebido_centavos AS recebido_centavos, i.data_situacao AS data_pagamento, i.origem_recebimento AS origem
    FROM inter_cobrancas i JOIN faturas f ON f.id = i.fatura_id JOIN clientes c ON c.id = f.cliente_id
    WHERE i.ambiente = ? AND i.situacao = 'RECEBIDO' AND f.status = 'pendente' ORDER BY i.data_situacao, c.nome`).all(amb) as Omit<ConfirmadoPeloBanco, "divergente">[];
  return rs.map((r) => ({ ...r, divergente: r.recebido_centavos !== null && r.recebido_centavos < r.valor_centavos }));
}

/** Baixa de UMA fatura confirmada pelo banco (clique da pessoa). Valor recebido menor que a fatura não baixa. */
export function darBaixaConfirmada(db: DB, faturaId: number): { ok: true } | { ok: false; erro: string } {
  const c = confirmadosPeloBanco(db).find((x) => x.fatura_id === faturaId);
  if (!c) return { ok: false, erro: "Esta fatura não está como paga no Inter (ou já recebeu baixa)." };
  if (c.divergente) return { ok: false, erro: "O valor recebido no Inter é menor que o da fatura. Confira e dê a baixa pelo Faturamento, se for o caso." };
  db.prepare(`UPDATE faturas SET status = 'paga', pago_em = ?, forma_pagamento = ? WHERE id = ? AND status = 'pendente'`)
    .run(c.data_pagamento ?? hoje(), c.origem === "PIX" ? "pix" : "boleto", faturaId);
  return { ok: true };
}

/** Cancela a cobrança no Inter (clique + confirmação). A fatura na Central não muda. */
export async function cancelarCobrancaInter(db: DB, faturaId: number, motivo: string, api: InterApi) {
  const viva = cobrancasPorFatura(db, [faturaId]).get(faturaId);
  if (!viva || FINAIS.has(viva.situacao)) throw new Error("Não há cobrança em aberto no Inter para esta fatura.");
  await api.cancelar(viva.codigo_solicitacao, motivo || "Cancelada pelo escritório");
  try { aplicarRetorno(db, viva.codigo_solicitacao, await api.recuperar(viva.codigo_solicitacao)); }
  catch { db.prepare(`UPDATE inter_cobrancas SET situacao = 'CANCELADO', atualizado_em = datetime('now') WHERE id = ?`).run(viva.id); }
}

export type BoletoAberto = { fatura_id: number; cliente_id: number; cliente: string; descricao: string; status_fatura: string; situacao: SituacaoInter; valor_centavos: number };

/**
 * Faturas que já estão pagas ou canceladas na Central, mas com o boleto ainda valendo no Inter
 * (ex.: baixa dada à mão por dinheiro ou transferência). O cliente ainda conseguiria pagar de novo.
 * Só avisa: cancelar no Inter continua sendo um clique da pessoa, com confirmação.
 */
export function boletosAbertosSemFatura(db: DB): BoletoAberto[] {
  const amb = lerInter(db).ambiente;
  return db.prepare(`SELECT f.id AS fatura_id, f.cliente_id, c.nome AS cliente, f.descricao, f.status AS status_fatura, i.situacao, i.valor_nominal_centavos AS valor_centavos
    FROM inter_cobrancas i JOIN faturas f ON f.id = i.fatura_id JOIN clientes c ON c.id = f.cliente_id
    WHERE i.ambiente = ? AND i.situacao IN ('A_RECEBER', 'ATRASADO', 'EM_PROCESSAMENTO') AND f.status IN ('paga', 'cancelada')
    ORDER BY c.nome`).all(amb) as unknown as BoletoAberto[];
}

/** Para o Painel e a tela de Integrações. */
export function resumoInter(db: DB) {
  const cred = infoCredenciaisInter(db);
  return {
    configurado: Boolean(cred), ambiente: lerInter(db).ambiente,
    confirmados: cred ? confirmadosPeloBanco(db) : [], abertosSemFatura: cred ? boletosAbertosSemFatura(db) : [],
  };
}

/** "Atualizar saldo do Inter" (clique): consulta GET /banking/v2/saldo e guarda o valor para a Projeção. Só leitura no banco. */
export async function atualizarSaldoInter(db: DB, api: InterApi) {
  const s = await api.saldo();
  const valor = { valor_centavos: s.disponivel_centavos, consultado_em: new Date().toISOString(), data_referencia: s.data_referencia };
  db.prepare(`INSERT INTO configuracoes (chave, valor, atualizado_em) VALUES ('saldo_inter', ?, datetime('now'))
              ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em`).run(JSON.stringify(valor));
  return valor;
}
