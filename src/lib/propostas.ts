import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AmbienteAssinatura, ProvedorAssinatura } from "./assinatura/provedor.ts";
import { ZapSign, type Transporte } from "./assinatura/zapsign.ts";
import { lerConfig } from "./config.ts";
import { transacao } from "./db.ts";
import { cifrar, decifrar } from "./nfse/certificado.ts";
import { sugeridosPara } from "./obrigacoes.ts";
import { pdfDeMarkdown } from "./pdf-simples.ts";
import { brl, dataBR, hoje } from "./util.ts";
import { iniciarOnboarding } from "./vendas.ts";
import { contatoDoLead } from "./whatsapp/lead.ts";
import { avisoDocumento, formatarDocumento, normalizarDocumento } from "./formatos.ts";

type DB = DatabaseSync;

/**
 * Propostas comerciais:
 * 1. você monta a proposta (plano, valor, vencimento, escopo) e manda o link por clique (WhatsApp/ZapFlow);
 * 2. o interessado abre o link e clica em "Aceito" (fica registrado quando, com que nome e de qual IP);
 * 3. com o aceite, você gera o contrato em PDF (clique + confirmação) e manda o link;
 *    pelo gov.br (gratuito): o cliente baixa o PDF no link, assina em assinador.iti.br e devolve o PDF assinado pelo mesmo link;
 *    você confere em validar.iti.gov.br e clica em "Assinatura conferida". (Opcional, pago: ZapSign.)
 * 4. assinado, você clica em "Criar cliente, assinatura e boas-vindas".
 * Nada é enviado, gerado ou cadastrado sozinho.
 */

/* ------------------------------ configuração da assinatura eletrônica ------------------------------ */

export type ProvedorEscolhido = "govbr" | "zapsign";

export type ConfigAssinatura = {
  /** gov.br (gratuito, padrão) ou ZapSign (pago, por API). */
  provedor: ProvedorEscolhido;
  /** ZapSign: começa no sandbox. Só a pessoa troca para produção, na tela, com confirmação. */
  ambiente: AmbienteAssinatura;
  /** Cláusulas do contrato, escritas por você (entram depois dos dados da proposta). */
  clausulas: string;
};
export const ASSINATURA_PADRAO: ConfigAssinatura = { provedor: "govbr", ambiente: "sandbox", clausulas: "" };
const CHAVE = "assinatura";

export function lerAssinatura(db: DB): ConfigAssinatura {
  const r = db.prepare(`SELECT valor FROM configuracoes WHERE chave = ?`).get(CHAVE) as { valor: string } | undefined;
  if (!r) return { ...ASSINATURA_PADRAO };
  try { return { ...ASSINATURA_PADRAO, ...(JSON.parse(r.valor) as Partial<ConfigAssinatura>) }; } catch { return { ...ASSINATURA_PADRAO }; }
}

export function gravarAssinatura(db: DB, c: ConfigAssinatura) {
  const v: ConfigAssinatura = {
    provedor: c.provedor === "zapsign" ? "zapsign" : "govbr", ambiente: c.ambiente === "producao" ? "producao" : "sandbox", clausulas: c.clausulas.slice(0, 20_000),
  };
  db.prepare(`INSERT INTO configuracoes (chave, valor, atualizado_em) VALUES (?, ?, datetime('now'))
              ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em`).run(CHAVE, JSON.stringify(v));
}

/** Guarda o token da ZapSign criptografado (um por ambiente: o do sandbox não vale em produção). */
export function guardarTokenAssinatura(db: DB, ambiente: AmbienteAssinatura, token: string) {
  const t = token.trim();
  if (!/^[\w-]{10,200}$/.test(t)) throw new Error("Cole o token da API da ZapSign (na ZapSign: Configurações > Integrações > API ZapSign).");
  db.prepare(`INSERT INTO assinatura_tokens (ambiente, provedor, token_cifrado, enviado_em) VALUES (?, 'zapsign', ?, datetime('now'))
              ON CONFLICT(ambiente) DO UPDATE SET token_cifrado = excluded.token_cifrado, enviado_em = excluded.enviado_em`)
    .run(ambiente, cifrar(Buffer.from(t)));
}

export function removerTokenAssinatura(db: DB, ambiente: AmbienteAssinatura) {
  db.prepare(`DELETE FROM assinatura_tokens WHERE ambiente = ?`).run(ambiente);
}

/** Só quando o token foi enviado (nunca o token). */
export function tokensAssinatura(db: DB): Record<AmbienteAssinatura, string | null> {
  const rs = db.prepare(`SELECT ambiente, enviado_em FROM assinatura_tokens`).all() as { ambiente: AmbienteAssinatura; enviado_em: string }[];
  return { sandbox: rs.find((r) => r.ambiente === "sandbox")?.enviado_em ?? null, producao: rs.find((r) => r.ambiente === "producao")?.enviado_em ?? null };
}

/** O provedor no ambiente escolhido, com o token decifrado só aqui (no servidor, na hora do clique). Null = não conectado. */
export function provedorAssinatura(db: DB, transporte?: Transporte): ProvedorAssinatura | null {
  const { ambiente, provedor } = lerAssinatura(db);
  if (provedor !== "zapsign") return null;
  const r = db.prepare(`SELECT token_cifrado FROM assinatura_tokens WHERE ambiente = ?`).get(ambiente) as { token_cifrado: Uint8Array } | undefined;
  if (!r) return null;
  return new ZapSign({ ambiente, token: decifrar(Buffer.from(r.token_cifrado)).toString("utf8"), transporte });
}

/* ------------------------------ propostas ------------------------------ */

export type Ciclo = "mensal" | "trimestral" | "anual";
export type StatusProposta = "aberta" | "aceita" | "recusada" | "cancelada" | "convertida";

export type Proposta = {
  id: number; nome: string; documento: string | null; email: string | null; telefone: string | null; regime: string | null;
  sistema_id: number; plano: string; valor_centavos: number; ciclo: Ciclo; dia_vencimento: number; escopo: string | null;
  valida_ate: string; token_publico: string; status: StatusProposta;
  aceita_em: string | null; aceite_nome: string | null; aceite_ip: string | null;
  contrato_provedor: string | null; contrato_ambiente: AmbienteAssinatura | null; contrato_token: string | null; contrato_link: string | null;
  contrato_status: "pendente" | "assinado" | "cancelado" | null; contrato_enviado_em: string | null; contrato_assinado_em: string | null;
  contrato_conferido_em: string | null; cliente_id: number | null; criado_por: string | null; criado_em: string;
  /** Lead do ZapFlow (etapa Fechado) de onde a proposta saiu. */
  lead_zapflow: string | null;
  /** gov.br: quando o cliente devolveu o PDF assinado pelo link; se o arquivo começa exatamente com o PDF gerado (1) ou não (0). */
  contrato_recebido_em: string | null; contrato_mesmo_documento: number | null; contrato_conferido_por: string | null;
  /** Quando o link foi publicado no site do escritório (null = ainda não, ou sem site). */
  link_publicado_em: string | null;
  /** Quando o cliente pediu ajuda pelo link ("Tive dificuldade / prefiro assinar de outro jeito") e o motivo. Some quando você marca como atendido. */
  contrato_ajuda_em: string | null; contrato_ajuda_motivo: string | null;
};

/** Colunas da proposta sem os PDFs (que só são lidos na hora de baixar). */
const COLS = `id, nome, documento, email, telefone, regime, sistema_id, plano, valor_centavos, ciclo, dia_vencimento, escopo, valida_ate, token_publico, status,
  aceita_em, aceite_nome, aceite_ip, contrato_provedor, contrato_ambiente, contrato_token, contrato_link, contrato_status, contrato_enviado_em,
  contrato_assinado_em, contrato_conferido_em, cliente_id, criado_por, criado_em, lead_zapflow, contrato_recebido_em, contrato_mesmo_documento,
  contrato_conferido_por, link_publicado_em, contrato_ajuda_em, contrato_ajuda_motivo`;

export type NovaProposta = {
  nome: string; documento?: string | null; email?: string | null; telefone?: string | null; regime?: string | null;
  sistema_id: number; plano: string; valor_centavos: number; ciclo: Ciclo; dia_vencimento: number; escopo?: string | null; valida_ate: string;
  lead_zapflow?: string | null;
};

const CICLOS: Ciclo[] = ["mensal", "trimestral", "anual"];
export const NOME_CICLO: Record<Ciclo, string> = { mensal: "por mês", trimestral: "por trimestre", anual: "por ano" };
const limpo = (v: string | null | undefined, max: number) => (v ?? "").trim().slice(0, max) || null;
const dataOk = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

/** Planos que o escritório já cobra (nome e o valor mais comum), para sugerir na proposta. */
export function planosDaCentral(db: DB): { plano: string; valor_centavos: number; clientes: number }[] {
  const rs = db.prepare(`SELECT plano, valor_centavos, COUNT(*) AS n FROM assinaturas a JOIN sistemas s ON s.id = a.sistema_id
      WHERE a.status = 'ativa' AND s.area = 'escritorio' GROUP BY plano, valor_centavos ORDER BY plano, n DESC, valor_centavos`).all() as
    { plano: string; valor_centavos: number; n: number }[];
  const out = new Map<string, { plano: string; valor_centavos: number; clientes: number }>();
  for (const r of rs) {
    const o = out.get(r.plano);
    if (!o) out.set(r.plano, { plano: r.plano, valor_centavos: r.valor_centavos, clientes: r.n });
    else o.clientes += r.n;
  }
  return [...out.values()];
}

export function criarProposta(db: DB, d: NovaProposta, quem: string | null): { id: number; token: string } {
  if (!d.nome.trim()) throw new Error("Informe o nome do interessado.");
  if (!d.plano.trim()) throw new Error("Informe o plano.");
  if (!(d.valor_centavos > 0)) throw new Error("Informe o valor.");
  if (!CICLOS.includes(d.ciclo)) throw new Error("Escolha o ciclo.");
  if (!dataOk(d.valida_ate)) throw new Error("Informe até quando a proposta vale.");
  if (!db.prepare(`SELECT 1 FROM sistemas WHERE id = ? AND area = 'escritorio'`).get(d.sistema_id)) throw new Error("Escolha um sistema do escritório.");
  const token = crypto.randomBytes(24).toString("base64url");
  const avisoDoc = avisoDocumento(d.documento);
  if (avisoDoc) throw new Error(avisoDoc);
  const doc = normalizarDocumento(d.documento) || null;
  const id = Number(db.prepare(`INSERT INTO propostas (nome, documento, email, telefone, regime, sistema_id, plano, valor_centavos, ciclo, dia_vencimento,
      escopo, valida_ate, token_publico, criado_por, lead_zapflow) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(d.nome.trim().slice(0, 120), doc, limpo(d.email, 120), limpo(d.telefone, 30), limpo(d.regime, 40), d.sistema_id, d.plano.trim().slice(0, 80),
      d.valor_centavos, d.ciclo, Math.min(28, Math.max(1, Math.round(d.dia_vencimento) || 10)), limpo(d.escopo, 4000), d.valida_ate, token, quem, limpo(d.lead_zapflow, 80)).lastInsertRowid);
  return { id, token };
}

export function proposta(db: DB, id: number): Proposta | null {
  return (db.prepare(`SELECT ${COLS} FROM propostas WHERE id = ?`).get(id) as Proposta | undefined) ?? null;
}

export type LinhaProposta = Proposta & { vencida: boolean; etapa: string };

/** Em que pé está (texto curto para a lista). */
export function etapaProposta(p: Proposta, hojeISO: string): string {
  if (p.status === "convertida") return "Cliente criado";
  if (p.status === "cancelada") return "Cancelada";
  if (p.status === "recusada") return "Recusada pelo interessado";
  if (p.status === "aberta") return p.valida_ate < hojeISO ? "Vencida sem aceite" : "Aguardando aceite";
  if (p.contrato_status === "assinado") return "Contrato assinado";
  if (p.contrato_status === "pendente" && p.contrato_provedor === "govbr" && p.contrato_recebido_em) return "Contrato assinado recebido: conferir";
  if (p.contrato_status === "pendente" && p.contrato_ajuda_em) return "Pediu ajuda para assinar";
  const dias = diasSemRetorno(p, hojeISO);
  const ha = dias ? ` há ${dias} dia${dias > 1 ? "s" : ""}` : "";
  if (p.contrato_status === "pendente" && p.contrato_provedor === "govbr") return `Aguardando o contrato assinado${ha}`;
  if (p.contrato_status === "pendente") return `Contrato aguardando assinatura${ha}`;
  return "Aceita: gerar contrato";
}

export function listaPropostas(db: DB, hojeISO: string, o: { encerradas?: boolean } = {}): LinhaProposta[] {
  const rs = db.prepare(`SELECT ${COLS} FROM propostas ${o.encerradas ? "" : "WHERE status IN ('aberta','aceita')"} ORDER BY id DESC LIMIT 200`).all() as Proposta[];
  return rs.map((p) => ({ ...p, vencida: p.status === "aberta" && p.valida_ate < hojeISO, etapa: etapaProposta(p, hojeISO) }));
}

/* ------------------------------ link público (sem login) ------------------------------ */

export type PropostaPublica = {
  nome: string; plano: string; valor_centavos: number; ciclo: Ciclo; dia_vencimento: number; escopo: string | null; valida_ate: string;
  situacao: "aberta" | "vencida" | "aceita" | "encerrada"; aceita_em: string | null; escritorio: string;
  /** Contrato pelo gov.br: "assinar" (baixar, assinar e devolver), "recebido" (aguardando a conferência), "assinado" ou null. */
  contrato: "assinar" | "recebido" | "assinado" | null;
  /** O cliente já pediu ajuda para assinar (o link mostra "recebemos seu pedido" em vez do botão). */
  ajuda: boolean;
};

const tokenOk = (t: string) => /^[\w-]{20,64}$/.test(t);

/** O que o interessado vê pelo link (sem documento, e-mail, telefone ou dados internos). */
export function propostaPublica(db: DB, token: string, hojeISO: string): PropostaPublica | null {
  if (!tokenOk(token)) return null;
  const p = db.prepare(`SELECT ${COLS} FROM propostas WHERE token_publico = ?`).get(token) as Proposta | undefined;
  if (!p) return null;
  const contrato = p.contrato_provedor !== "govbr" || !p.contrato_status || p.contrato_status === "cancelado" ? null
    : p.contrato_status === "assinado" ? "assinado" : p.contrato_recebido_em ? "recebido" : "assinar";
  const situacao = p.status === "aberta" ? (p.valida_ate < hojeISO ? "vencida" : "aberta") : p.status === "aceita" || p.status === "convertida" ? "aceita" : "encerrada";
  return { nome: p.nome, plano: p.plano, valor_centavos: p.valor_centavos, ciclo: p.ciclo, dia_vencimento: p.dia_vencimento, escopo: p.escopo,
    valida_ate: p.valida_ate, situacao, aceita_em: p.aceita_em, escritorio: lerConfig(db, "escritorio_nome"),
    contrato: p.status === "aceita" || p.status === "convertida" ? contrato : null, ajuda: contrato === "assinar" && Boolean(p.contrato_ajuda_em) };
}

/** O interessado clica em "Aceito" no link: registra quando, o nome digitado e o IP. */
export function aceitarProposta(db: DB, token: string, nomeDigitado: string, ip: string | null, hojeISO: string): { id: number } {
  if (!tokenOk(token)) throw new Error("Proposta não encontrada.");
  const nome = nomeDigitado.trim().slice(0, 120);
  if (nome.length < 3) throw new Error("Digite seu nome completo para aceitar.");
  const p = db.prepare(`SELECT id, status, valida_ate FROM propostas WHERE token_publico = ?`).get(token) as Pick<Proposta, "id" | "status" | "valida_ate"> | undefined;
  if (!p) throw new Error("Proposta não encontrada.");
  if (p.status !== "aberta") throw new Error("Esta proposta já foi respondida.");
  if (p.valida_ate < hojeISO) throw new Error("Esta proposta venceu. Fale com o escritório para receber uma nova.");
  db.prepare(`UPDATE propostas SET status = 'aceita', aceita_em = datetime('now'), aceite_nome = ?, aceite_ip = ?, atualizado_em = datetime('now')
      WHERE id = ? AND status = 'aberta'`).run(nome, ip?.slice(0, 60) ?? null, p.id);
  return { id: p.id };
}

/** O interessado clica em "Não tenho interesse". */
export function recusarPropostaPublica(db: DB, token: string): void {
  if (!tokenOk(token)) throw new Error("Proposta não encontrada.");
  const r = db.prepare(`UPDATE propostas SET status = 'recusada', atualizado_em = datetime('now') WHERE token_publico = ? AND status = 'aberta'`).run(token);
  if (!r.changes) throw new Error("Esta proposta já foi respondida.");
}

/** Você cancela (só se não houver contrato aguardando assinatura ou assinado). */
export function cancelarProposta(db: DB, id: number): void {
  const p = proposta(db, id);
  if (!p || !["aberta", "aceita"].includes(p.status)) throw new Error("Proposta não encontrada ou já encerrada.");
  if (p.contrato_status === "pendente" || p.contrato_status === "assinado") throw new Error("Há um contrato em andamento. Cancele o contrato primeiro.");
  db.prepare(`UPDATE propostas SET status = 'cancelada', atualizado_em = datetime('now') WHERE id = ?`).run(id);
}

/* ------------------------------ mensagens (você confere e manda) ------------------------------ */

export function mensagemProposta(p: Proposta, link: string, escritorio: string): string {
  const primeiro = p.nome.split(/\s+/)[0];
  return `Olá, ${primeiro}! Segue a proposta do ${escritorio}: ${p.plano}, ${brl(p.valor_centavos)} ${NOME_CICLO[p.ciclo]}. `
    + `Ela vale até ${dataBR(p.valida_ate)}. Para ver os detalhes e aceitar: ${link}`;
}

export function mensagemContrato(p: Proposta, escritorio: string, linkPublico?: string): string {
  const primeiro = p.nome.split(/\s+/)[0];
  if (p.contrato_provedor === "govbr") {
    return `Olá, ${primeiro}! Obrigado pelo aceite. O contrato do ${escritorio} está neste link: ${linkPublico ?? ""} `
      + `É só baixar o PDF, assinar de graça com sua conta gov.br em assinador.iti.br e enviar o arquivo assinado pelo mesmo link.`;
  }
  return `Olá, ${primeiro}! Obrigado pelo aceite. Segue o contrato do ${escritorio} para assinatura eletrônica: ${p.contrato_link ?? ""}`;
}

/** Dias desde que o contrato foi gerado, enquanto o cliente não devolveu nem assinou. Null quando não há o que esperar. */
export function diasSemRetorno(p: Proposta, hojeISO: string): number | null {
  if (p.status !== "aceita" || p.contrato_status !== "pendente" || p.contrato_recebido_em || !p.contrato_enviado_em) return null;
  const ms = Date.parse(`${hojeISO}T00:00:00Z`) - Date.parse(`${p.contrato_enviado_em.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 86_400_000)) : null;
}

/** Lembrete pronto (você confere e manda): mesmo link, com o caminho curto e a saída para quem teve dificuldade. */
export function mensagemLembreteContrato(p: Proposta, escritorio: string, linkPublico?: string): string {
  const primeiro = p.nome.split(/\s+/)[0];
  if (p.contrato_provedor === "govbr") {
    return `Olá, ${primeiro}! Passando para lembrar do contrato do ${escritorio}, que ainda está aguardando a sua assinatura: ${linkPublico ?? ""} `
      + `No link tem o passo a passo para assinar com a conta gov.br. Se tiver qualquer dificuldade, é só clicar em "Tive dificuldade" lá mesmo ou me responder aqui que eu ajudo.`;
  }
  return `Olá, ${primeiro}! Passando para lembrar do contrato do ${escritorio}, que ainda está aguardando a sua assinatura: ${p.contrato_link ?? ""} `
    + `Se tiver qualquer dificuldade, me responda aqui que eu ajudo.`;
}

/* ------------------------------ contrato (assinatura eletrônica) ------------------------------ */

/** Texto do contrato: os dados da proposta e, depois, as cláusulas que você escreveu em Configurações. */
export function textoContrato(db: DB, p: Proposta): string {
  const esc = lerConfig(db, "escritorio_nome");
  const doc = p.documento ? (p.documento.length === 14 ? `CNPJ ${formatarDocumento(p.documento)}` : `CPF ${formatarDocumento(p.documento)}`) : null;
  const linhas = [
    `# Contrato de prestação de serviços contábeis`,
    ``,
    `**Contratada:** ${esc}`,
    ``,
    `**Contratante:** ${p.nome}${doc ? ` (${doc})` : ""}`,
    ``,
    `## Plano e valor`,
    ``,
    `- Plano: ${p.plano}`,
    `- Honorários: ${brl(p.valor_centavos)} ${NOME_CICLO[p.ciclo]}`,
    `- Vencimento: todo dia ${p.dia_vencimento}`,
  ];
  if (p.escopo) linhas.push(``, `## Escopo`, ``, p.escopo);
  const cl = lerAssinatura(db).clausulas.trim();
  if (cl) linhas.push(``, `## Condições`, ``, cl);
  if (p.aceita_em) linhas.push(``, `Proposta aceita pelo link em ${dataBR(p.aceita_em)} por ${p.aceite_nome ?? p.nome}.`);
  return linhas.join("\n");
}

/** Gera o contrato no provedor (clique + confirmação). Não manda nada ao cliente: o link fica para você enviar. */
export async function gerarContrato(db: DB, id: number, prov: ProvedorAssinatura, ambiente: AmbienteAssinatura, hojeISO: string): Promise<Proposta> {
  const p = proposta(db, id);
  if (!p || p.status !== "aceita") throw new Error("Só dá para gerar o contrato de uma proposta aceita.");
  if (p.contrato_status === "pendente" || p.contrato_status === "assinado") throw new Error("Esta proposta já tem contrato em andamento.");
  const limite = new Date(Date.parse(`${hojeISO}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
  const c = await prov.criar({
    titulo: `Contrato - ${p.nome}`, markdown: textoContrato(db, p), idExterno: `proposta-${p.id}`, limite,
    signatario: { nome: p.nome, email: p.email, telefone: p.telefone },
  });
  db.prepare(`UPDATE propostas SET contrato_provedor = ?, contrato_ambiente = ?, contrato_token = ?, contrato_link = ?, contrato_status = 'pendente',
      contrato_enviado_em = datetime('now'), contrato_assinado_em = NULL, contrato_conferido_em = datetime('now'), contrato_pdf = NULL, contrato_assinado_pdf = NULL,
      contrato_recebido_em = NULL, contrato_mesmo_documento = NULL, contrato_conferido_por = NULL, contrato_ajuda_em = NULL, contrato_ajuda_motivo = NULL,
      atualizado_em = datetime('now') WHERE id = ?`)
    .run(prov.nome, ambiente, c.token, c.linkAssinatura, id);
  return proposta(db, id)!;
}

function provedorDoContrato(p: Proposta | null, ambienteAtual: AmbienteAssinatura): asserts p is Proposta & { contrato_token: string } {
  if (!p?.contrato_token || p.contrato_provedor === "govbr") throw new Error("Esta proposta não tem contrato na ZapSign.");
  if (p.contrato_ambiente !== ambienteAtual) throw new Error(`O contrato foi gerado no ambiente ${p.contrato_ambiente === "producao" ? "de produção" : "sandbox"}. Volte para esse ambiente para consultá-lo.`);
}

/** Consulta a situação no provedor (clique). */
export async function atualizarContrato(db: DB, id: number, prov: ProvedorAssinatura, ambiente: AmbienteAssinatura): Promise<{ situacao: string; signatario: string | null }> {
  const p = proposta(db, id);
  provedorDoContrato(p, ambiente);
  const d = await prov.detalhar(p.contrato_token);
  if (d.situacao === "assinado") {
    db.prepare(`UPDATE propostas SET contrato_status = 'assinado', contrato_assinado_em = COALESCE(?, contrato_assinado_em, datetime('now')),
        contrato_conferido_em = datetime('now'), atualizado_em = datetime('now') WHERE id = ?`).run(d.signatario?.assinadoEm?.slice(0, 19).replace("T", " ") ?? null, id);
  } else if (d.situacao === "cancelado") {
    db.prepare(`UPDATE propostas SET contrato_status = 'cancelado', contrato_conferido_em = datetime('now'), atualizado_em = datetime('now') WHERE id = ?`).run(id);
  } else {
    db.prepare(`UPDATE propostas SET contrato_conferido_em = datetime('now'), contrato_link = COALESCE(?, contrato_link) WHERE id = ?`).run(d.signatario?.linkAssinatura ?? null, id);
  }
  return { situacao: d.situacao, signatario: d.signatario?.situacao ?? null };
}

/** Link temporário do PDF assinado (o provedor expira em 60 minutos; não é guardado). */
export async function linkContratoAssinado(db: DB, id: number, prov: ProvedorAssinatura, ambiente: AmbienteAssinatura): Promise<string> {
  const p = proposta(db, id);
  provedorDoContrato(p, ambiente);
  const d = await prov.detalhar(p.contrato_token);
  if (!d.arquivoAssinado || !/^https:\/\//.test(d.arquivoAssinado)) throw new Error("O contrato assinado ainda não está disponível.");
  return d.arquivoAssinado;
}

/** Cancela o contrato no provedor (clique + confirmação). A proposta continua aceita (dá para gerar outro). */
export async function cancelarContrato(db: DB, id: number, prov: ProvedorAssinatura, ambiente: AmbienteAssinatura, motivo: string): Promise<void> {
  const p = proposta(db, id);
  provedorDoContrato(p, ambiente);
  if (p.contrato_status !== "pendente") throw new Error("Só dá para cancelar um contrato aguardando assinatura.");
  await prov.cancelar(p.contrato_token, motivo);
  db.prepare(`UPDATE propostas SET contrato_status = 'cancelado', contrato_conferido_em = datetime('now'), atualizado_em = datetime('now') WHERE id = ?`).run(id);
}

/* ------------------------------ contrato pelo gov.br (gratuito) ------------------------------ */

/** Tamanho máximo do PDF assinado que o cliente devolve pelo link. */
export const MAX_PDF_ASSINADO = 8 * 1024 * 1024;

/**
 * Gera o PDF do contrato na Central (clique + confirmação). Nada é enviado: você manda o link da proposta,
 * onde o cliente baixa o PDF, assina com a conta gov.br em assinador.iti.br e devolve o arquivo assinado.
 */
export function gerarContratoGovbr(db: DB, id: number): Proposta {
  const p = proposta(db, id);
  if (!p || p.status !== "aceita") throw new Error("Só dá para gerar o contrato de uma proposta aceita.");
  if (p.contrato_status === "pendente" || p.contrato_status === "assinado") throw new Error("Esta proposta já tem contrato em andamento.");
  const pdf = pdfDeMarkdown(textoContrato(db, p), { titulo: `Contrato - ${p.nome}`, rodape: `Contrato · proposta ${p.id}` });
  db.prepare(`UPDATE propostas SET contrato_provedor = 'govbr', contrato_ambiente = NULL, contrato_token = NULL, contrato_link = NULL, contrato_status = 'pendente',
      contrato_enviado_em = datetime('now'), contrato_assinado_em = NULL, contrato_conferido_em = NULL, contrato_pdf = ?, contrato_assinado_pdf = NULL,
      contrato_recebido_em = NULL, contrato_mesmo_documento = NULL, contrato_conferido_por = NULL, contrato_ajuda_em = NULL, contrato_ajuda_motivo = NULL,
      atualizado_em = datetime('now') WHERE id = ?`).run(pdf, id);
  return proposta(db, id)!;
}

/** PDF do contrato (o gerado ou o assinado devolvido). Null se não houver. */
export function pdfDoContrato(db: DB, id: number, qual: "original" | "assinado"): Buffer | null {
  const r = db.prepare(`SELECT ${qual === "original" ? "contrato_pdf" : "contrato_assinado_pdf"} AS pdf FROM propostas WHERE id = ? AND contrato_provedor = 'govbr'`)
    .get(id) as { pdf: Uint8Array | null } | undefined;
  return r?.pdf ? Buffer.from(r.pdf) : null;
}

/** PDF para o cliente baixar pelo link (só o gerado, e só enquanto o contrato está em andamento ou assinado). */
export function pdfContratoPublico(db: DB, token: string): { pdf: Buffer; nome: string } | null {
  if (!tokenOk(token)) return null;
  const r = db.prepare(`SELECT id, contrato_pdf FROM propostas WHERE token_publico = ? AND contrato_provedor = 'govbr'
      AND contrato_status IN ('pendente','assinado') AND status IN ('aceita','convertida')`).get(token) as { id: number; contrato_pdf: Uint8Array | null } | undefined;
  return r?.contrato_pdf ? { pdf: Buffer.from(r.contrato_pdf), nome: `contrato-${r.id}.pdf` } : null;
}

/** Confere o básico do arquivo: é PDF e tem assinatura digital (dicionário de assinatura com /ByteRange). */
export function pareceAssinado(pdf: Buffer): boolean {
  if (pdf.length < 100 || pdf.subarray(0, 5).toString("latin1") !== "%PDF-") return false;
  return pdf.includes("/ByteRange") && /\/Type\s*\/Sig\b|\/FT\s*\/Sig\b|\/Filter\s*\/Adobe\.PPKLite|\/SubFilter/.test(pdf.toString("latin1"));
}

/**
 * O cliente devolve o PDF assinado pelo link. Fica guardado aguardando a sua conferência (não vira "assinado" sozinho).
 * Enquanto você não confere, um novo envio substitui o anterior.
 */
export function receberContratoAssinado(db: DB, token: string, pdf: Buffer): { id: number; mesmoDocumento: boolean } {
  if (!tokenOk(token)) throw new Error("Proposta não encontrada.");
  const p = db.prepare(`SELECT id, status, contrato_provedor, contrato_status, contrato_pdf FROM propostas WHERE token_publico = ?`).get(token) as
    { id: number; status: string; contrato_provedor: string | null; contrato_status: string | null; contrato_pdf: Uint8Array | null } | undefined;
  if (!p || p.contrato_provedor !== "govbr" || !p.contrato_pdf) throw new Error("Não há contrato para assinar neste link.");
  if (p.status !== "aceita" || p.contrato_status !== "pendente") throw new Error("Este contrato não está mais aguardando assinatura.");
  if (pdf.length > MAX_PDF_ASSINADO) throw new Error("Arquivo grande demais (máximo 8 MB).");
  if (!pareceAssinado(pdf)) throw new Error("Este arquivo não parece um PDF assinado. Assine em assinador.iti.br e envie o arquivo que ele gerar.");
  const original = Buffer.from(p.contrato_pdf);
  const mesmo = pdf.length > original.length && pdf.subarray(0, original.length).equals(original);
  db.prepare(`UPDATE propostas SET contrato_assinado_pdf = ?, contrato_recebido_em = datetime('now'), contrato_mesmo_documento = ?, atualizado_em = datetime('now')
      WHERE id = ? AND contrato_status = 'pendente'`).run(pdf, mesmo ? 1 : 0, p.id);
  return { id: p.id, mesmoDocumento: mesmo };
}

/** Você conferiu em validar.iti.gov.br e clica em "Assinatura conferida" (com confirmação). */
export function confirmarAssinaturaGovbr(db: DB, id: number, usuario: string | null): void {
  const p = proposta(db, id);
  if (!p || p.contrato_provedor !== "govbr" || p.contrato_status !== "pendente") throw new Error("Não há contrato aguardando conferência.");
  if (!p.contrato_recebido_em) throw new Error("O cliente ainda não enviou o contrato assinado.");
  db.prepare(`UPDATE propostas SET contrato_status = 'assinado', contrato_assinado_em = contrato_recebido_em, contrato_conferido_em = datetime('now'),
      contrato_conferido_por = ?, atualizado_em = datetime('now') WHERE id = ?`).run(usuario?.slice(0, 120) ?? null, id);
}

/** Descarta o arquivo devolvido (ex.: assinatura inválida ou documento errado). O cliente pode enviar de novo pelo mesmo link. */
export function descartarContratoRecebido(db: DB, id: number): void {
  const p = proposta(db, id);
  if (!p || p.contrato_provedor !== "govbr" || p.contrato_status !== "pendente" || !p.contrato_recebido_em) throw new Error("Não há arquivo recebido para descartar.");
  db.prepare(`UPDATE propostas SET contrato_assinado_pdf = NULL, contrato_recebido_em = NULL, contrato_mesmo_documento = NULL, atualizado_em = datetime('now') WHERE id = ?`).run(id);
}

/** Cancela o contrato gov.br (só na Central; o link deixa de aceitar o envio). A proposta continua aceita. */
export function cancelarContratoGovbr(db: DB, id: number): void {
  const p = proposta(db, id);
  if (!p || p.contrato_provedor !== "govbr" || p.contrato_status !== "pendente") throw new Error("Só dá para cancelar um contrato aguardando assinatura.");
  db.prepare(`UPDATE propostas SET contrato_status = 'cancelado', atualizado_em = datetime('now') WHERE id = ?`).run(id);
}

/** Motivos do botão "Tive dificuldade / prefiro assinar de outro jeito" (o mesmo texto no site e aqui). */
export const MOTIVOS_AJUDA: Record<string, string> = {
  dificuldade: "Tive dificuldade com o gov.br",
  conta: "Não tenho conta gov.br prata ou ouro",
  outro: "Prefiro assinar de outro jeito",
};

/**
 * O cliente pede ajuda pelo link. Só registra (vira item no Meu dia): nada é enviado a ninguém.
 * Pode pedir de novo (o motivo mais recente vale). O link continua aceitando o PDF assinado.
 */
export function pedirAjudaContrato(db: DB, token: string, motivo: string, comentario: string | null, quando?: string): { id: number } {
  if (!tokenOk(token)) throw new Error("Proposta não encontrada.");
  const p = db.prepare(`SELECT ${COLS} FROM propostas WHERE token_publico = ?`).get(token) as Proposta | undefined;
  if (!p || p.contrato_provedor !== "govbr" || p.status !== "aceita" || p.contrato_status !== "pendente" || p.contrato_recebido_em) {
    throw new Error("Este contrato não está mais aguardando assinatura.");
  }
  const rotulo = MOTIVOS_AJUDA[motivo];
  if (!rotulo) throw new Error("Escolha o motivo.");
  const extra = (comentario ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const em = quando && /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/.test(quando) ? quando : null;
  db.prepare(`UPDATE propostas SET contrato_ajuda_em = COALESCE(?, datetime('now')), contrato_ajuda_motivo = ?, atualizado_em = datetime('now') WHERE id = ?`)
    .run(em, extra ? `${rotulo}: ${extra}` : rotulo, p.id);
  return { id: p.id };
}

/** Você já falou com o cliente: o pedido sai do Meu dia (fica no registro de auditoria). */
export function ajudaAtendida(db: DB, id: number): void {
  const p = proposta(db, id);
  if (!p?.contrato_ajuda_em) throw new Error("Não há pedido de ajuda nesta proposta.");
  db.prepare(`UPDATE propostas SET contrato_ajuda_em = NULL, contrato_ajuda_motivo = NULL, atualizado_em = datetime('now') WHERE id = ?`).run(id);
}

/* ------------------------------ virar cliente ------------------------------ */

/** Pode criar o cliente: proposta aceita e contrato assinado (ou sem contrato, quando a assinatura eletrônica não é usada). */
export function podeConverter(p: Proposta): boolean {
  return p.status === "aceita" && (p.contrato_status === null || p.contrato_status === "assinado");
}

/** Cria o cliente (ou usa o que tem o mesmo CPF/CNPJ), a assinatura e o checklist de boas-vindas. Só no clique. */
export function converterProposta(db: DB, id: number, o: { inicio: string; marcarObrigacoes: boolean; usuario?: string | null }): { clienteId: number; novoCliente: boolean } {
  if (!dataOk(o.inicio)) throw new Error("Informe o início da assinatura.");
  return transacao(db, () => {
    const p = proposta(db, id);
    if (!p) throw new Error("Proposta não encontrada.");
    if (p.status === "convertida") throw new Error("O cliente desta proposta já foi criado.");
    if (!podeConverter(p)) throw new Error(p.contrato_status === "pendente" ? "O contrato ainda não foi assinado."
      : p.contrato_status === "cancelado" ? "O contrato foi cancelado. Gere outro antes de criar o cliente." : "A proposta precisa estar aceita.");
    const existente = p.documento ? (db.prepare(`SELECT id FROM clientes WHERE documento = ? ORDER BY ativo DESC, id LIMIT 1`).get(p.documento) as { id: number } | undefined) : undefined;
    let clienteId: number;
    if (existente) {
      clienteId = existente.id;
      db.prepare(`UPDATE clientes SET ativo = 1, telefone = COALESCE(telefone, ?), email = COALESCE(email, ?), regime = COALESCE(?, regime) WHERE id = ?`)
        .run(p.telefone, p.email, p.regime, clienteId);
    } else {
      clienteId = Number(db.prepare(`INSERT INTO clientes (nome, documento, email, telefone, regime, sistema_origem_id) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(p.nome, p.documento, p.email, p.telefone, p.regime, p.sistema_id).lastInsertRowid);
      iniciarOnboarding(db, clienteId);
    }
    db.prepare(`INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, dia_vencimento, inicio, contrato_data, proposta_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(clienteId, p.sistema_id, p.plano, p.valor_centavos, p.ciclo, p.dia_vencimento, o.inicio,
        (p.contrato_assinado_em ?? p.aceita_em)?.slice(0, 10) ?? o.inicio, id);
    if (o.marcarObrigacoes && p.regime) {
      const ins = db.prepare(`INSERT OR IGNORE INTO obrigacoes_cliente (cliente_id, tipo_id) VALUES (?, ?)`);
      for (const t of sugeridosPara(db, p.regime)) ins.run(clienteId, t);
    }
    // veio de um lead fechado no ZapFlow: sai da lista de Fechados
    const conversa = contatoDoLead(p.lead_zapflow);
    // veio de uma conversa do WhatsApp da Central: o número fica ligado ao cliente novo
    if (conversa) db.prepare(`UPDATE wa_contatos SET tipo = 'cliente', cliente_id = ?, etapa = 'fechado' WHERE id = ?`).run(clienteId, conversa);
    else if (p.lead_zapflow) db.prepare(`INSERT OR IGNORE INTO leads_zapflow (contato_id, situacao, cliente_id, usuario_nome) VALUES (?, 'cadastrado', ?, ?)`)
      .run(p.lead_zapflow, clienteId, o.usuario ?? null);
    db.prepare(`UPDATE propostas SET status = 'convertida', cliente_id = ?, atualizado_em = datetime('now') WHERE id = ?`).run(clienteId, id);
    return { clienteId, novoCliente: !existente };
  });
}

/** Propostas em andamento por lead do ZapFlow (para a lista de Fechados). */
export function propostasPorLead(db: DB, hj = hoje()): Map<string, { id: number; etapa: string }> {
  const rs = db.prepare(`SELECT ${COLS} FROM propostas WHERE lead_zapflow IS NOT NULL AND status IN ('aberta','aceita') ORDER BY id`).all() as Proposta[];
  return new Map(rs.map((p) => [p.lead_zapflow!, { id: p.id, etapa: etapaProposta(p, hj) }]));
}
