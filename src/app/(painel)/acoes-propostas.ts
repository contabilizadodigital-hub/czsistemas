"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  ajudaAtendida, atualizarContrato, cancelarContrato, cancelarContratoGovbr, cancelarProposta, confirmarAssinaturaGovbr, converterProposta, criarProposta,
  descartarContratoRecebido, gerarContrato, gerarContratoGovbr, gravarAssinatura, guardarTokenAssinatura, lerAssinatura, linkContratoAssinado,
  proposta, provedorAssinatura, removerTokenAssinatura, type Ciclo,
} from "@/lib/propostas";
import { buscarERegistrar, canalDoSite, publicarPropostas } from "@/lib/links-publicos";
import { auditar } from "@/lib/usuarios";
import { hoje, paraCentavos, plural } from "@/lib/util";

/** Propostas e assinatura eletrônica (gov.br ou ZapSign): tudo no clique, com confirmação. O token da ZapSign nunca volta para a tela. */

const txt = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);
const centavos = (v: string) => { try { return paraCentavos(v); } catch { return 0; } };
const PROPOSTAS = "/oportunidades/propostas";
const CONFIG = "/configuracoes#assinatura";

function voltar(caminho: string, msg: string): never {
  revalidatePath("/", "layout");
  const [base, ancora] = caminho.split("#");
  redirect(`${base}${base.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}${ancora ? `#${ancora}` : ""}`);
}

function provedor() {
  const db = getDb();
  const prov = provedorAssinatura(db);
  if (!prov) throw new Error("ZapSign não conectada neste ambiente. Configure em Configurações > Assinatura eletrônica.");
  return { db, prov, ambiente: lerAssinatura(db).ambiente };
}

/** Atualiza a proposta no site (se conectado). Devolve um aviso curto quando não deu. */
async function noSite(id: number): Promise<string> {
  const db = getDb();
  const canal = canalDoSite(db);
  if (!canal) return "";
  try { await publicarPropostas(db, canal, [id], hoje()); return ""; }
  catch (e) { return ` Atenção: o site não foi atualizado (${(e as Error).message}). Use "Publicar no site" na proposta.`; }
}

/* ---------------- propostas ---------------- */

export async function criarPropostaAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  let id = 0;
  try {
    ({ id } = criarProposta(db, {
      nome: txt(f, "nome", 120), documento: txt(f, "documento", 20), email: txt(f, "email", 120), telefone: txt(f, "telefone", 30), regime: txt(f, "regime", 40),
      sistema_id: Number(txt(f, "sistema_id")), plano: txt(f, "plano", 80), valor_centavos: centavos(txt(f, "valor")),
      ciclo: (["mensal", "trimestral", "anual"].includes(txt(f, "ciclo")) ? txt(f, "ciclo") : "mensal") as Ciclo,
      dia_vencimento: Number(txt(f, "dia_vencimento")) || 10, escopo: txt(f, "escopo", 4000), valida_ate: txt(f, "valida_ate"), lead_zapflow: txt(f, "lead", 80) || null,
    }, u.nome));
    auditar(db, "proposta", { usuarioId: u.id, email: u.email, detalhe: `criada #${id}` });
  } catch (e) { voltar(`${PROPOSTAS}?nova=1`, `Erro: ${(e as Error).message}`); }
  voltar(`${PROPOSTAS}?p=${id}`, "Proposta criada. Confira a mensagem e mande o link." + await noSite(id));
}

export async function cancelarPropostaAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const id = Number(txt(f, "id"));
  try { cancelarProposta(db, id); } catch (e) { voltar(`${PROPOSTAS}?p=${id}`, `Erro: ${(e as Error).message}`); }
  auditar(db, "proposta", { usuarioId: u.id, email: u.email, detalhe: `cancelada #${id}` });
  voltar(PROPOSTAS, "Proposta cancelada. O link deixa de aceitar." + await noSite(id));
}

export async function converterPropostaAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const id = Number(txt(f, "id"));
  let cliente = 0;
  try {
    const r = converterProposta(db, id, { inicio: txt(f, "inicio") || hoje(), marcarObrigacoes: f.get("obrigacoes") === "1", usuario: u.nome });
    cliente = r.clienteId;
    auditar(db, "proposta", { usuarioId: u.id, email: u.email, detalhe: `convertida #${id} → cliente ${cliente}${r.novoCliente ? " (novo)" : " (existente)"}` });
  } catch (e) { voltar(`${PROPOSTAS}?p=${id}`, `Erro: ${(e as Error).message}`); }
  voltar(`/clientes?id=${cliente}`, "Cliente, assinatura e boas-vindas criados." + await noSite(id));
}

/* ---------------- contrato pelo gov.br (gratuito) ---------------- */

export async function gerarContratoAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const id = Number(txt(f, "id"));
  if (lerAssinatura(getDb()).provedor === "govbr") {
    const db = getDb();
    try { gerarContratoGovbr(db, id); } catch (e) { voltar(`${PROPOSTAS}?p=${id}`, `Erro: ${(e as Error).message}`); }
    auditar(db, "contrato_assinatura", { usuarioId: u.id, email: u.email, detalhe: `PDF gerado para assinatura gov.br, proposta #${id}` });
    voltar(`${PROPOSTAS}?p=${id}`, "Contrato gerado. Confira a mensagem e mande o link: o cliente baixa, assina no gov.br e devolve pelo mesmo link." + await noSite(id));
  }
  try {
    const { db, prov, ambiente } = provedor();
    await gerarContrato(db, id, prov, ambiente, hoje());
    auditar(db, "contrato_assinatura", { usuarioId: u.id, email: u.email, detalhe: `gerado na ${prov.nome} (${ambiente}) para a proposta #${id}` });
  } catch (e) { voltar(`${PROPOSTAS}?p=${id}`, `Erro: ${(e as Error).message}`); }
  voltar(`${PROPOSTAS}?p=${id}`, "Contrato gerado. A ZapSign não manda nada sozinha: confira a mensagem e mande o link de assinatura.");
}

export async function atualizarContratoAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.ver");
  const id = Number(txt(f, "id"));
  let msg = "";
  try {
    const { db, prov, ambiente } = provedor();
    const r = await atualizarContrato(db, id, prov, ambiente);
    msg = r.situacao === "assinado" ? "Contrato assinado. Já dá para criar o cliente."
      : r.situacao === "cancelado" ? "O contrato está cancelado na ZapSign."
      : r.signatario === "link-opened" ? "Ainda não assinado (o cliente já abriu o link)." : "Ainda não assinado.";
    auditar(db, "contrato_assinatura", { usuarioId: u.id, email: u.email, detalhe: `consultado #${id}: ${r.situacao}` });
  } catch (e) { voltar(`${PROPOSTAS}?p=${id}`, `Erro: ${(e as Error).message}`); }
  voltar(`${PROPOSTAS}?p=${id}`, msg);
}

export async function confirmarAssinaturaAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const id = Number(txt(f, "id"));
  if (txt(f, "conferi") !== "sim") voltar(`${PROPOSTAS}?p=${id}`, "Erro: marque que conferiu a assinatura no validar.iti.gov.br.");
  try { confirmarAssinaturaGovbr(db, id, u.nome); } catch (e) { voltar(`${PROPOSTAS}?p=${id}`, `Erro: ${(e as Error).message}`); }
  auditar(db, "contrato_assinatura", { usuarioId: u.id, email: u.email, detalhe: `assinatura gov.br conferida, proposta #${id}` });
  voltar(`${PROPOSTAS}?p=${id}`, "Contrato assinado. Já dá para criar o cliente." + await noSite(id));
}

export async function descartarContratoAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const id = Number(txt(f, "id"));
  try { descartarContratoRecebido(db, id); } catch (e) { voltar(`${PROPOSTAS}?p=${id}`, `Erro: ${(e as Error).message}`); }
  auditar(db, "contrato_assinatura", { usuarioId: u.id, email: u.email, detalhe: `arquivo assinado descartado, proposta #${id}` });
  voltar(`${PROPOSTAS}?p=${id}`, "Arquivo descartado. O cliente pode enviar de novo pelo mesmo link." + await noSite(id));
}

/** Publica de novo no site (quando a publicação automática falhou ou o site foi conectado depois). */
export async function publicarPropostaAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const id = Number(txt(f, "id"));
  const db = getDb();
  const canal = canalDoSite(db);
  if (!canal) voltar(`${PROPOSTAS}?p=${id}`, "Erro: conecte o site em Integrações primeiro.");
  try { await publicarPropostas(db, canal, [id], hoje()); } catch (e) { voltar(`${PROPOSTAS}?p=${id}`, `Erro: ${(e as Error).message}`); }
  auditar(db, "proposta", { usuarioId: u.id, email: u.email, detalhe: `publicada no site #${id}` });
  voltar(`${PROPOSTAS}?p=${id}`, "Link publicado no site.");
}

/** Busca no site o que os clientes responderam (aceites, recusas e contratos assinados). */
export async function buscarRespostasAcao() {
  const u = await exigirPermissao("financeiro.ver");
  const db = getDb();
  const canal = canalDoSite(db);
  if (!canal) voltar(PROPOSTAS, "Erro: conecte o site em Integrações primeiro.");
  let msg = "";
  try {
    const r = await buscarERegistrar(db, canal, hoje());
    msg = r.aplicadas || r.erros.length ? `${plural(r.aplicadas, "resposta nova")} do site.${r.erros.length ? ` ${r.erros.length} não aplicada(s): ${r.erros.slice(0, 2).join(" · ")}` : ""}` : "Nenhuma resposta nova no site.";
    auditar(db, "proposta", { usuarioId: u.id, email: u.email, detalhe: `respostas do site: ${r.aplicadas}` });
  } catch (e) { msg = `Erro: ${(e as Error).message}`; }
  voltar(PROPOSTAS, msg);
}

/* ---------------- contrato na ZapSign (opcional, pago) ---------------- */

export async function cancelarContratoAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const id = Number(txt(f, "id"));
  if (proposta(getDb(), id)?.contrato_provedor === "govbr") {
    const db = getDb();
    try { cancelarContratoGovbr(db, id); } catch (e) { voltar(`${PROPOSTAS}?p=${id}`, `Erro: ${(e as Error).message}`); }
    auditar(db, "contrato_assinatura", { usuarioId: u.id, email: u.email, detalhe: `contrato gov.br cancelado, proposta #${id}` });
    voltar(`${PROPOSTAS}?p=${id}`, "Contrato cancelado. O link deixa de aceitar o envio; a proposta continua aceita." + await noSite(id));
  }
  try {
    const { db, prov, ambiente } = provedor();
    await cancelarContrato(db, id, prov, ambiente, txt(f, "motivo", 300) || "Cancelado pelo escritório");
    auditar(db, "contrato_assinatura", { usuarioId: u.id, email: u.email, detalhe: `cancelado na ${prov.nome} (${ambiente}) #${id}` });
  } catch (e) { voltar(`${PROPOSTAS}?p=${id}`, `Erro: ${(e as Error).message}`); }
  voltar(`${PROPOSTAS}?p=${id}`, "Contrato cancelado na ZapSign. A proposta continua aceita: dá para gerar outro.");
}

export async function baixarContratoAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.ver");
  const id = Number(txt(f, "id"));
  let url = "";
  try {
    const { db, prov, ambiente } = provedor();
    url = await linkContratoAssinado(db, id, prov, ambiente);
    auditar(db, "contrato_assinatura", { usuarioId: u.id, email: u.email, detalhe: `PDF assinado aberto #${id}` });
  } catch (e) { voltar(`${PROPOSTAS}?p=${id}`, `Erro: ${(e as Error).message}`); }
  redirect(url);
}

/* ---------------- configuração ---------------- */

export async function salvarAssinaturaAcao(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const atual = lerAssinatura(db);
  gravarAssinatura(db, { ...atual, clausulas: String(f.get("clausulas") ?? "").slice(0, 20_000) });
  auditar(db, "assinatura_config", { usuarioId: u.id, email: u.email, detalhe: "cláusulas do contrato" });
  voltar(CONFIG, "Cláusulas do contrato salvas.");
}

/** gov.br (gratuito) ou ZapSign (pago). */
export async function escolherProvedorAssinaturaAcao(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const provedor = txt(f, "provedor") === "zapsign" ? "zapsign" : "govbr";
  gravarAssinatura(db, { ...lerAssinatura(db), provedor });
  auditar(db, "assinatura_config", { usuarioId: u.id, email: u.email, detalhe: `assinatura eletrônica → ${provedor}` });
  voltar(CONFIG, provedor === "govbr" ? "Assinatura pelo gov.br (gratuita)." : "Assinatura pela ZapSign (paga, por API).");
}

export async function guardarTokenAssinaturaAcao(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const amb = txt(f, "ambiente") === "producao" ? "producao" : "sandbox";
  try { guardarTokenAssinatura(db, amb, String(f.get("token") ?? "")); } catch (e) { voltar(CONFIG, `Erro: ${(e as Error).message}`); }
  auditar(db, "assinatura_config", { usuarioId: u.id, email: u.email, detalhe: `token ZapSign (${amb}) guardado` });
  voltar(CONFIG, `Token da ZapSign (${amb === "producao" ? "produção" : "sandbox"}) guardado criptografado.`);
}

export async function removerTokenAssinaturaAcao(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const amb = txt(f, "ambiente") === "producao" ? "producao" : "sandbox";
  removerTokenAssinatura(db, amb);
  auditar(db, "assinatura_config", { usuarioId: u.id, email: u.email, detalhe: `token ZapSign (${amb}) removido` });
  voltar(CONFIG, "Token removido.");
}

/** Troca de ambiente: só a pessoa, na tela, com confirmação. */
export async function trocarAmbienteAssinaturaAcao(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const amb = txt(f, "ambiente") === "producao" ? "producao" : "sandbox";
  if (amb === "producao" && txt(f, "confirmo") !== "sim") voltar(CONFIG, "Erro: marque a confirmação para usar produção.");
  gravarAssinatura(db, { ...lerAssinatura(db), ambiente: amb });
  auditar(db, "assinatura_config", { usuarioId: u.id, email: u.email, detalhe: `ambiente ZapSign → ${amb}` });
  voltar(CONFIG, amb === "producao" ? "ZapSign em produção: contratos gerados agora têm validade e podem ser cobrados pela ZapSign." : "ZapSign de volta ao sandbox (testes).");
}

/** O cliente pediu ajuda para assinar: você já falou com ele e tira o pedido do Meu dia. Não muda o contrato. */
export async function ajudaAtendidaAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const id = Number(txt(f, "id"));
  const db = getDb();
  try { ajudaAtendida(db, id); } catch (e) { voltar(`${PROPOSTAS}?p=${id}`, `Erro: ${(e as Error).message}`); }
  auditar(db, "proposta", { usuarioId: u.id, email: u.email, detalhe: `pedido de ajuda no contrato atendido, proposta #${id}` });
  voltar(`${PROPOSTAS}?p=${id}`, "Pedido de ajuda marcado como atendido.");
}
