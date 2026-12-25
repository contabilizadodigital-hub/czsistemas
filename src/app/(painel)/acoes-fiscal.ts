"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { avisoDocumento, cnpjValido, normalizarDocumento, soDigitos } from "@/lib/formatos";
import { causaDaRede } from "@/lib/erro-rede";
import { registrarEvento } from "@/lib/integracoes";
import { guardarCertificado, removerCertificado } from "@/lib/nfse/certificado";
import { gravarFiscal, lerFiscal, provedorPadrao } from "@/lib/nfse/servico";
import type { ConfigFiscal } from "@/lib/nfse/tipos";
import { auditar } from "@/lib/usuarios";
import { mesAtual, plural } from "@/lib/util";

/**
 * Configurações › Fiscal. Nenhuma ação devolve segredo: o certificado e a senha só entram, nunca saem.
 * O ambiente só muda pela ação trocarAmbiente, com confirmação explícita.
 */

const txt = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);
const um = <T extends string>(v: string, ok: readonly T[], padrao: T): T => (ok.includes(v as T) ? (v as T) : padrao);

async function voltar(msg: string): Promise<never> {
  revalidatePath("/", "layout");
  redirect(`/configuracoes?msg=${encodeURIComponent(msg)}#fiscal`);
}

export async function salvarFiscal(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const atual = lerFiscal(db);
  const emissao = um(txt(f, "emissao_auto"), ["nao", "ao_baixar", "ao_gerar"] as const, "nao");
  const op = um(txt(f, "op_simples"), ["1", "2", "3"] as const, "3");
  const novo: ConfigFiscal = {
    ...atual,
    cnpj: normalizarDocumento(txt(f, "cnpj")).slice(0, 14),
    razao_social: txt(f, "razao_social", 150),
    im: soDigitos(txt(f, "im")).slice(0, 15),
    municipio_ibge: soDigitos(txt(f, "municipio_ibge")).slice(0, 7),
    municipio_nome: txt(f, "municipio_nome", 80),
    uf: txt(f, "uf", 2).toUpperCase(),
    op_simples: op,
    reg_ap_trib_sn: op === "3" ? um(txt(f, "reg_ap_trib_sn"), ["1", "2", "3"] as const, "1") : "",
    reg_esp_trib: um(txt(f, "reg_esp_trib"), ["0", "1", "2", "3", "4", "5", "6", "9"] as const, "0"),
    c_trib_nac: soDigitos(txt(f, "c_trib_nac")).slice(0, 6),
    c_trib_mun: soDigitos(txt(f, "c_trib_mun")).slice(0, 3),
    c_nbs: soDigitos(txt(f, "c_nbs")).slice(0, 9),
    descricao_servico: txt(f, "descricao_servico", 1000) || atual.descricao_servico,
    aliquota_iss: txt(f, "aliquota_iss", 6),
    tp_ret_issqn: um(txt(f, "tp_ret_issqn"), ["1", "2", "3"] as const, "1"),
    p_tot_trib_sn: txt(f, "p_tot_trib_sn", 6),
    ibscbs_cst: soDigitos(txt(f, "ibscbs_cst")).slice(0, 3),
    ibscbs_cclass: soDigitos(txt(f, "ibscbs_cclass")).slice(0, 6),
    ibscbs_cindop: soDigitos(txt(f, "ibscbs_cindop")).slice(0, 6),
    ibscbs_indfinal: um(txt(f, "ibscbs_indfinal"), ["", "0", "1"] as const, ""),
    serie: String(Math.min(49999, Math.max(1, Number(soDigitos(txt(f, "serie"))) || 1))),
    emissao_auto: emissao,
    // a fila só olha faturas a partir do mês em que a opção foi ligada
    fila_desde: emissao === "nao" ? "" : atual.emissao_auto === "nao" || !atual.fila_desde ? mesAtual() : atual.fila_desde,
    modelo_envio: txt(f, "modelo_envio", 2000) || atual.modelo_envio,
  };
  if (novo.cnpj && !cnpjValido(novo.cnpj)) await voltar(avisoDocumento(novo.cnpj) ?? "CNPJ não confere.");
  for (const k of ["aliquota_iss", "p_tot_trib_sn"] as const) {
    const n = Number(novo[k].replace(",", "."));
    if (novo[k] && (!Number.isFinite(n) || n < 0 || n > 100)) await voltar("Percentual inválido: use números como 2 ou 6,5.");
  }
  // o número da próxima DPS só pode subir (nunca repetir um já usado)
  const prox = Number(soDigitos(txt(f, "proximo_dps")));
  if (prox) {
    const usado = db.prepare(`SELECT COALESCE(MAX(numero_dps), 0) AS m FROM nfse_notas WHERE ambiente = ? AND serie = ?`).get(novo.ambiente, novo.serie) as { m: number };
    if (prox <= usado.m) await voltar(`O próximo número da DPS precisa ser maior que ${usado.m} (último usado).`);
    db.prepare(`INSERT INTO nfse_sequencia (ambiente, serie, proximo) VALUES (?, ?, ?) ON CONFLICT(ambiente, serie) DO UPDATE SET proximo = excluded.proximo`)
      .run(novo.ambiente, novo.serie, prox);
  }
  gravarFiscal(db, novo);
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "fiscal" });
  await voltar("Dados fiscais salvos.");
}

export async function enviarCertificado(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const arq = f.get("pfx");
  const senha = String(f.get("senha") ?? "");
  if (!(arq instanceof File) || !arq.size) await voltar("Escolha o arquivo do certificado (.pfx ou .p12).");
  const a = arq as File;
  if (a.size > 50_000) await voltar("Arquivo grande demais para um certificado A1.");
  let msg: string;
  try {
    const info = guardarCertificado(db, Buffer.from(await a.arrayBuffer()), senha, lerFiscal(db).cnpj);
    msg = `Certificado guardado: ${info.titular}, válido até ${new Date(info.validoAte).toLocaleDateString("pt-BR")}.` + (info.aviso ? ` Atenção: ${info.aviso}` : "");
    auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "certificado A1 enviado" });
    registrarEvento(db, null, "saida", "nfse.certificado", "ok", "Certificado A1 atualizado");
  } catch (e) {
    msg = (e as Error).message;
  }
  await voltar(msg);
}

export async function apagarCertificado() {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  removerCertificado(db);
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "certificado A1 removido" });
  await voltar("Certificado removido da Central.");
}

/** Só consulta a Sefin: não emite nem envia nada. Chamado de Configurações › Fiscal ou do cartão em Integrações. */
export async function testarConexaoNfse(f?: FormData) {
  await exigirPermissao("integracoes");
  const deIntegracoes = f instanceof FormData && f.get("voltar") === "integracoes";
  const db = getDb();
  const cfg = lerFiscal(db);
  let msg: string;
  try {
    if (!/^\d{7}$/.test(cfg.municipio_ibge)) throw new Error("Preencha o código IBGE do município antes de testar.");
    const r = await provedorPadrao(db, cfg.ambiente).testarConexao(cfg.municipio_ibge);
    registrarEvento(db, null, "saida", "nfse.testar", r.ok ? "ok" : "erro", r.mensagem, { http: r.status, erros: r.erros });
    msg = r.mensagem;
  } catch (e) {
    msg = `Não foi possível conectar à Sefin (ambiente de ${cfg.ambiente === "1" ? "produção" : "teste"}): ${causaDaRede(e, "o servidor da NFS-e Nacional")}`;
    registrarEvento(db, null, "saida", "nfse.testar", "erro", msg);
  }
  if (deIntegracoes) { revalidatePath("/", "layout"); redirect(`/integracoes?msg=${encodeURIComponent(msg)}`); }
  await voltar(msg);
}

/** Troca de ambiente: só por esta ação, com a caixa de confirmação marcada. */
export async function trocarAmbiente(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const cfg = lerFiscal(db);
  const para = txt(f, "ambiente") === "1" ? "1" : "2";
  if (para === cfg.ambiente) await voltar("O ambiente já é esse.");
  if (f.get("confirmo") !== "sim") await voltar("Marque a confirmação para trocar o ambiente.");
  if (para === "1") {
    const teste = db.prepare(`SELECT
        SUM(status IN ('emitida','cancelada')) AS emitidas, SUM(status = 'cancelada') AS canceladas
      FROM nfse_notas WHERE ambiente = '2'`).get() as { emitidas: number | null; canceladas: number | null };
    if (!teste.emitidas || !teste.canceladas)
      await voltar("Antes de ligar a Produção, emita e cancele pelo menos uma nota em produção restrita.");
  }
  gravarFiscal(db, { ...cfg, ambiente: para });
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: `NFS-e: ambiente ${para === "1" ? "Produção" : "Produção restrita"}` });
  registrarEvento(db, null, "saida", "nfse.ambiente", "ok", `Ambiente trocado para ${para === "1" ? "Produção" : "Produção restrita"} por ${u.email}`);
  await voltar(para === "1" ? "Ambiente trocado para Produção: as próximas notas têm valor fiscal." : "Ambiente trocado para produção restrita (testes).");
}

/* ---------------- NF-e dos clientes na SEFAZ (Distribuição DF-e) ---------------- */

async function voltarCliente(id: number, msg: string): Promise<never> {
  revalidatePath("/", "layout");
  redirect(`/clientes?id=${id}&msg=${encodeURIComponent(msg)}#certificado`);
}

/** Certificado A1 do cliente: entra criptografado; nunca volta para a tela. */
export async function enviarCertificadoCliente(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const { guardarCertificadoCliente } = await import("@/lib/nfe-distribuicao");
  const id = Number(f.get("cliente_id"));
  const a = f.get("arquivo");
  const senha = String(f.get("senha") ?? "");
  if (!Number.isInteger(id) || id <= 0) await voltar("Cliente inválido.");
  if (!(a instanceof File) || !a.size) await voltarCliente(id, "Erro: escolha o arquivo .pfx do cliente.");
  if ((a as File).size > 50_000) await voltarCliente(id, "Erro: arquivo grande demais para um certificado A1.");
  if (!senha) await voltarCliente(id, "Erro: informe a senha do certificado.");
  const db = getDb();
  let msg: string;
  try {
    const info = guardarCertificadoCliente(db, id, Buffer.from(await (a as File).arrayBuffer()), senha, u.nome);
    msg = `Certificado guardado: ${info.titular}, válido até ${new Date(info.validoAte).toLocaleDateString("pt-BR")}. A validade aparece em Vencimentos.`;
    auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: `certificado A1 do cliente ${id} enviado` });
  } catch (e) { msg = `Erro: ${(e as Error).message}`; }
  await voltarCliente(id, msg);
}

export async function apagarCertificadoCliente(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const { removerCertificadoCliente } = await import("@/lib/nfe-distribuicao");
  const id = Number(f.get("cliente_id"));
  const db = getDb();
  removerCertificadoCliente(db, id);
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: `certificado A1 do cliente ${id} removido` });
  await voltarCliente(id, "Certificado removido da Central. As NF-e deste cliente voltam a ser enviadas por ele.");
}

function textoBusca(r: { novas: number; cStat: string | null; motivo: string; esperaAte: string | null; erro?: string }) {
  if (r.erro) return `erro: ${r.erro}`;
  if (r.esperaAte && r.cStat === null) return `a SEFAZ pede para esperar até ${new Date(r.esperaAte).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
  return r.novas ? `${plural(r.novas, "documento novo")}` : "nada novo";
}

/** Busca as NF-e na SEFAZ: um cliente (da ficha) ou todos com certificado (Documentos, com confirmação). Só no clique. */
export async function buscarNfeAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const { buscarNfeCliente, clientesComCertificado } = await import("@/lib/nfe-distribuicao");
  const db = getDb();
  const so = Number(f.get("cliente_id")) || 0;
  const ids = so ? [so] : clientesComCertificado(db).map((c) => c.id);
  const partes: string[] = [];
  let novas = 0;
  for (const id of ids) {
    const r = await buscarNfeCliente(db, id, { quem: "SEFAZ (NF-e)" });
    novas += r.novas;
    const nome = (db.prepare(`SELECT nome FROM clientes WHERE id = ?`).get(id) as { nome: string } | undefined)?.nome ?? `#${id}`;
    partes.push(`${nome}: ${textoBusca(r)}`);
    registrarEvento(db, null, "entrada", "nfe.distribuicao", r.erro ? "erro" : "ok", `${nome}: ${textoBusca(r)}${r.cStat ? ` (cStat ${r.cStat})` : ""}`);
  }
  auditar(db, "nfe_buscadas", { usuarioId: u.id, email: u.email, detalhe: `${plural(ids.length, "cliente")}, ${plural(novas, "documento")}` });
  const msg = ids.length ? `NF-e na SEFAZ: ${partes.join(" · ")}` : "Nenhum cliente com certificado A1.";
  revalidatePath("/", "layout");
  if (so) redirect(`/clientes?id=${so}&msg=${encodeURIComponent(msg.slice(0, 900))}#certificado`);
  redirect(`/documentos?aba=arquivos&msg=${encodeURIComponent(msg.slice(0, 900))}`);
}

/** Ambiente da busca de NF-e: só por esta ação, com a confirmação marcada. */
export async function trocarAmbienteNfe(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const { lerConfig, gravarConfig } = await import("@/lib/config");
  const db = getDb();
  const para = txt(f, "ambiente") === "1" ? "1" : "2";
  if (para === lerConfig(db, "nfe_dist_ambiente")) await voltar("O ambiente já é esse.");
  if (f.get("confirmo") !== "sim") await voltar("Marque a confirmação para trocar o ambiente.");
  gravarConfig(db, "nfe_dist_ambiente", para);
  const nome = para === "1" ? "Produção" : "Homologação";
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: `NF-e (SEFAZ): ambiente ${nome}` });
  registrarEvento(db, null, "saida", "nfe.ambiente", "ok", `Ambiente da busca de NF-e trocado para ${nome} por ${u.email}`);
  await voltar(para === "1" ? "Busca de NF-e em Produção: traz as notas reais dos clientes." : "Busca de NF-e voltou para Homologação (testes).");
}
