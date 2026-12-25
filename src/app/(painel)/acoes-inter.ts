"use server";

import { plural } from "@/lib/util";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { causaDaRede } from "@/lib/erro-rede";
import { NOME_AMBIENTE_INTER } from "@/lib/inter/api";
import { registrarEvento } from "@/lib/integracoes";
import {
  apiInter, atualizarCobrancasInter, atualizarSaldoInter, cancelarCobrancaInter, darBaixaConfirmada, gerarCobrancaInter, gravarInter,
  guardarCredenciaisInter, lerInter, removerCredenciaisInter,
} from "@/lib/inter/servico";
import { auditar } from "@/lib/usuarios";

/**
 * Banco Inter. Tudo aqui só roda no clique: gerar cobrança, buscar pagamentos, dar baixa, cancelar.
 * Nenhuma ação devolve segredo (Client Secret, certificado e chave só entram, nunca saem) e nada disso vai para log.
 * O ambiente (sandbox ou produção) só muda por trocarAmbienteInter, com confirmação explícita.
 */

const txt = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);
const seguro = (v: string, padrao: string) => (v.startsWith("/") && !v.startsWith("//") ? v : padrao);

async function irPara(destino: string, msg: string): Promise<never> {
  revalidatePath("/", "layout");
  const [caminho, ancora] = destino.split("#");
  redirect(`${caminho}${caminho.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}${ancora ? `#${ancora}` : ""}`);
}
const config = (msg: string) => irPara("/configuracoes#inter", msg);

async function lerArquivo(f: FormData, nome: string): Promise<string | null> {
  const a = f.get(nome);
  if (!(a instanceof File) || !a.size) return null;
  if (a.size > 20_000) throw new Error("Arquivo grande demais para um certificado ou chave.");
  return Buffer.from(await a.arrayBuffer()).toString("utf8");
}

/* ------------------------------ Configurações › Banco Inter ------------------------------ */

export async function salvarCredenciaisInterAcao(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  let msg: string;
  try {
    const certPem = await lerArquivo(f, "crt"), chavePem = await lerArquivo(f, "key");
    if (!certPem || !chavePem) throw new Error("Escolha os dois arquivos da integração: o certificado (.crt) e a chave (.key).");
    const info = guardarCredenciaisInter(db, { clientId: txt(f, "client_id"), clientSecret: String(f.get("client_secret") ?? ""), certPem, chavePem });
    msg = `Credenciais do Inter guardadas. Certificado válido até ${info.validoAte.split("-").reverse().join("/")}.`;
    auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "Banco Inter: credenciais enviadas" });
    registrarEvento(db, null, "saida", "inter.credenciais", "ok", "Credenciais do Banco Inter atualizadas");
  } catch (e) {
    msg = (e as Error).message;
  }
  await config(msg);
}

export async function removerCredenciaisInterAcao() {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  removerCredenciaisInter(db);
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "Banco Inter: credenciais removidas" });
  await config("Credenciais do Inter removidas.");
}

export async function salvarConfigInterAcao(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const atual = lerInter(db);
  const dias = Math.round(Number(txt(f, "dias_agenda", 3)));
  gravarInter(db, {
    ...atual, // o ambiente não muda aqui
    conta_corrente: txt(f, "conta_corrente", 20).replace(/\D/g, "").replace(/^0+/, ""),
    dias_agenda: Number.isFinite(dias) ? Math.min(60, Math.max(0, dias)) : atual.dias_agenda,
    mensagem: txt(f, "mensagem", 78),
  });
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "Banco Inter: opções" });
  await config("Opções do Inter salvas.");
}

/** Só pede um token ao Inter: não gera cobrança nem envia nada. */
export async function testarConexaoInter(f?: FormData) {
  await exigirPermissao("integracoes");
  const volta = f instanceof FormData && f.get("voltar") === "integracoes" ? (m: string) => irPara("/integracoes", m) : config;
  const db = getDb();
  const api = apiInter(db);
  if (!api) await volta("Envie as credenciais do Inter antes de testar.");
  const onde = NOME_AMBIENTE_INTER[lerInter(db).ambiente];
  let msg: string;
  try {
    await api!.obterToken();
    msg = `Conexão com o Inter (${onde}) funcionando.`;
    registrarEvento(db, null, "saida", "inter.testar", "ok", msg);
  } catch (e) {
    msg = `Não foi possível conectar ao Inter (${onde}): ${causaDaRede(e, "o servidor do Inter")}`;
    registrarEvento(db, null, "saida", "inter.testar", "erro", msg);
  }
  await volta(msg);
}

/** Só a pessoa troca o ambiente, marcando a confirmação. */
export async function trocarAmbienteInter(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const cfg = lerInter(db);
  const para = txt(f, "ambiente") === "producao" ? "producao" : "sandbox";
  if (para === cfg.ambiente) await config("O ambiente já é esse.");
  if (f.get("confirmo") !== "sim") await config("Marque a confirmação para trocar o ambiente.");
  gravarInter(db, { ...cfg, ambiente: para });
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: `Banco Inter: ambiente ${para}` });
  registrarEvento(db, null, "saida", "inter.ambiente", "ok", `Ambiente do Inter trocado para ${para === "producao" ? "produção" : "sandbox"} por ${u.email}`);
  await config(para === "producao"
    ? "Inter em produção: as próximas cobranças são reais. Lembre de enviar as credenciais da integração de produção."
    : "Inter de volta ao sandbox (testes).");
}

/* ------------------------------ Faturamento ------------------------------ */

function apiOuErro() {
  const api = apiInter(getDb());
  if (!api) throw new Error("Configure o Banco Inter em Configurações › Banco Inter.");
  return api;
}

export async function gerarCobrancaInterAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const id = Number(f.get("id"));
  const voltar = seguro(txt(f, "voltar", 300), "/faturamento");
  let msg: string;
  try {
    const c = await gerarCobrancaInter(db, id, apiOuErro(), u.nome);
    msg = c.situacao === "EM_PROCESSAMENTO"
      ? "Cobrança enviada ao Inter. O boleto e o Pix aparecem em instantes: use “Buscar pagamentos no Inter”."
      : "Boleto com Pix gerado no Inter.";
    registrarEvento(db, null, "saida", "inter.cobranca", "ok", `Cobrança gerada para a fatura ${id}`);
  } catch (e) {
    msg = `Inter: ${(e as Error).message}`;
    registrarEvento(db, null, "saida", "inter.cobranca", "erro", `Fatura ${id}: ${(e as Error).message}`);
  }
  await irPara(voltar, msg);
}

export async function buscarPagamentosInter(f: FormData) {
  await exigirPermissao("financeiro.ver");
  const db = getDb();
  const voltar = seguro(txt(f, "voltar", 300), "/faturamento");
  let msg: string;
  try {
    const r = await atualizarCobrancasInter(db, apiOuErro());
    msg = r.consultadas === 0 ? "Nenhuma cobrança em aberto no Inter para consultar."
      : `Consultadas ${plural(r.consultadas, "cobrança")} no Inter${r.recebidas ? ` · ${plural(r.recebidas, "paga")}: confira e dê a baixa` : " · nenhum pagamento novo"}.`;
    registrarEvento(db, null, "entrada", "inter.consulta", "ok", msg);
  } catch (e) {
    msg = `Inter: ${(e as Error).message}`;
    registrarEvento(db, null, "entrada", "inter.consulta", "erro", msg);
  }
  await irPara(voltar, msg);
}

export async function darBaixaInterAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const id = Number(f.get("id"));
  const r = darBaixaConfirmada(db, id);
  if (r.ok) auditar(db, "baixa_inter", { usuarioId: u.id, email: u.email, detalhe: `fatura ${id}` });
  await irPara(seguro(txt(f, "voltar", 300), "/faturamento"), r.ok ? "Baixa feita com a data e a forma de pagamento informadas pelo Inter." : r.erro);
}

export async function cancelarCobrancaInterAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const id = Number(f.get("id"));
  let msg: string;
  try {
    await cancelarCobrancaInter(db, id, txt(f, "motivo", 50), apiOuErro());
    const st = (db.prepare(`SELECT status FROM faturas WHERE id = ?`).get(id) as { status: string } | undefined)?.status;
    msg = st === "pendente" ? "Cobrança cancelada no Inter. A fatura continua pendente na Central." : "Boleto cancelado no Inter. A fatura não muda na Central.";
    auditar(db, "inter_cancelada", { usuarioId: u.id, email: u.email, detalhe: `fatura ${id}` });
  } catch (e) {
    msg = `Inter: ${(e as Error).message}`;
  }
  await irPara(seguro(txt(f, "voltar", 300), "/faturamento"), msg);
}

/** Consulta o saldo da conta no Inter (só leitura, no clique) para a Projeção partir do saldo real. */
export async function atualizarSaldoInterAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.ver");
  const db = getDb();
  const voltar = seguro(txt(f, "voltar", 300), "/analises/projecao");
  let msg: string;
  try {
    const s = await atualizarSaldoInter(db, apiOuErro());
    msg = `Saldo do Inter atualizado: ${(s.valor_centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}.`;
    registrarEvento(db, null, "entrada", "inter.saldo", "ok", "Saldo consultado");
    auditar(db, "saldo_inter", { usuarioId: u.id, email: u.email, detalhe: "consulta de saldo" });
  } catch (e) {
    msg = `Inter: ${(e as Error).message}`;
    registrarEvento(db, null, "entrada", "inter.saldo", "erro", msg);
  }
  await irPara(voltar, msg);
}
