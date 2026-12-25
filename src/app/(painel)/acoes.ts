"use server";

import { iniciarOnboarding } from "@/lib/vendas";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirLogin, exigirPermissao } from "@/lib/auth";
import { abrirMes, textoResultado } from "@/lib/abrir-mes";
import { auditar, pode } from "@/lib/usuarios";
import { sincronizarVisitas } from "@/lib/visitas-site";
import { getDb } from "@/lib/db";
import { gerarFaturasDoMes, lancarDespesasDoMes, type Sistema } from "@/lib/financeiro";
import { novoSegredo, registrarEvento, sincronizar } from "@/lib/integracoes";
import { buscarERegistrar, canalDoSite } from "@/lib/links-publicos";
import { hoje, paraCentavos, plural } from "@/lib/util";
import { aplicarObrigacoesPadrao, definirHoras, definirRegime, REGIMES_VALIDOS } from "@/lib/cadastro";
import { avisoCep, avisoDocumento, normalizarDocumento, soDigitos } from "@/lib/formatos";

const txt = (f: FormData, k: string) => {
  const v = f.get(k);
  return v === null || String(v).trim() === "" ? null : String(v).trim();
};
function escolha(f: FormData, k: string, validos: string[]): string {
  const v = txt(f, k);
  if (!v || !validos.includes(v)) throw new Error(`Valor inválido para ${k}: ${v}`);
  return v;
}
const int = (f: FormData, k: string) => (txt(f, k) === null ? null : Number(txt(f, k)));

async function ok(caminho: string, msg?: string) {
  revalidatePath("/", "layout");
  redirect(msg ? `${caminho}${caminho.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}` : caminho);
}

/* ---------------- Abrir o mês ---------------- */

export async function abrirMesAcao(f: FormData) {
  const u = await exigirLogin();
  const partes = { financeiro: pode(u, "financeiro.editar"), obrigacoes: pode(u, "obrigacoes.editar") };
  if (!partes.financeiro && !partes.obrigacoes) throw new Error("Sem permissão para esta ação.");
  const mes = txt(f, "mes") ?? "";
  if (!/^\d{4}-\d{2}$/.test(mes)) { await ok("/", "Erro: mês inválido."); return; }
  const db = getDb();
  const r = abrirMes(db, mes, partes, u.id);
  auditar(db, "abrir_mes", { usuarioId: u.id, email: u.email,
    detalhe: `${mes}: ${r.faturas} faturas, ${r.despesas} despesas, ${r.tarefas} tarefas, ${r.documentos} documentos` });
  await ok("/", textoResultado(r));
}

/* ---------------- Faturamento ---------------- */

export async function gerarFaturas(f: FormData) {
  await exigirPermissao("financeiro.editar");
  const comp = txt(f, "competencia")!;
  const n = gerarFaturasDoMes(getDb(), comp);
  await ok(`/faturamento?competencia=${comp}`, `${plural(n, "fatura gerada")} para ${comp}.`);
}

export async function novaFatura(f: FormData) {
  await exigirPermissao("financeiro.editar");
  const venc = txt(f, "vencimento")!;
  getDb().prepare(
    `INSERT INTO faturas (cliente_id, sistema_id, descricao, competencia, valor_centavos, vencimento) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(int(f, "cliente_id"), int(f, "sistema_id"), txt(f, "descricao") ?? "Serviço avulso",
        venc.slice(0, 7), paraCentavos(txt(f, "valor")), venc);
  await ok(`/faturamento?competencia=${venc.slice(0, 7)}`, "Fatura criada.");
}

export async function statusFatura(f: FormData) {
  await exigirPermissao("financeiro.editar");
  const status = escolha(f, "status", ["pendente", "paga", "cancelada"]);
  getDb().prepare(`UPDATE faturas SET status = ?, pago_em = ?, forma_pagamento = COALESCE(?, forma_pagamento) WHERE id = ?`)
    .run(status, status === "paga" ? hoje() : null, txt(f, "forma_pagamento"), int(f, "id"));
  await ok(txt(f, "voltar") ?? "/faturamento");
}

/* ---------------- Despesas ---------------- */

export async function lancarDespesas(f: FormData) {
  await exigirPermissao("financeiro.editar");
  const comp = txt(f, "competencia")!;
  const n = lancarDespesasDoMes(getDb(), comp);
  await ok(`/despesas?competencia=${comp}`, `${plural(n, "despesa recorrente lançada")} em ${comp}.`);
}

export async function novaDespesa(f: FormData) {
  await exigirPermissao("financeiro.editar");
  const venc = txt(f, "vencimento")!;
  const paga = txt(f, "paga") === "1";
  getDb().prepare(
    `INSERT INTO despesas (sistema_id, categoria, descricao, fornecedor, competencia, valor_centavos, vencimento, status, pago_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(int(f, "sistema_id"), txt(f, "categoria") ?? "Outros", txt(f, "descricao") ?? "", txt(f, "fornecedor"),
        venc.slice(0, 7), paraCentavos(txt(f, "valor")), venc, paga ? "paga" : "a_pagar", paga ? venc : null);
  await ok(`/despesas?competencia=${venc.slice(0, 7)}`, "Despesa registrada.");
}

export async function novaDespesaRecorrente(f: FormData) {
  await exigirPermissao("financeiro.editar");
  getDb().prepare(
    `INSERT INTO despesas_recorrentes (sistema_id, categoria, descricao, fornecedor, valor_centavos, dia_vencimento, inicio, fim)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(int(f, "sistema_id"), txt(f, "categoria") ?? "Outros", txt(f, "descricao") ?? "", txt(f, "fornecedor"),
        paraCentavos(txt(f, "valor")), int(f, "dia_vencimento") ?? 5, txt(f, "inicio") ?? hoje(), txt(f, "fim"));
  await ok("/despesas?aba=recorrentes", "Despesa recorrente cadastrada.");
}

export async function alternarRecorrente(f: FormData) {
  await exigirPermissao("financeiro.editar");
  getDb().prepare(`UPDATE despesas_recorrentes SET ativa = 1 - ativa WHERE id = ?`).run(int(f, "id"));
  await ok("/despesas?aba=recorrentes");
}

export async function statusDespesa(f: FormData) {
  await exigirPermissao("financeiro.editar");
  const status = escolha(f, "status", ["a_pagar", "paga", "cancelada"]);
  getDb().prepare(`UPDATE despesas SET status = ?, pago_em = ? WHERE id = ?`)
    .run(status, status === "paga" ? hoje() : null, int(f, "id"));
  await ok(txt(f, "voltar") ?? "/despesas");
}

/* ---------------- Clientes / assinaturas ---------------- */

/** Endereço e dados para a nota, do formulário do cliente (vazio vira null). */
function enderecoDoForm(f: FormData) {
  const cep = soDigitos(txt(f, "cep")).slice(0, 8);
  const ibge = soDigitos(txt(f, "municipio_ibge")).slice(0, 7);
  const t = (k: string, max: number) => txt(f, k)?.slice(0, max) ?? null;
  return { cep: cep || null, logradouro: t("logradouro", 120), numero: t("numero", 20), complemento: t("complemento", 60),
    bairro: t("bairro", 60), municipio: t("municipio", 60), uf: txt(f, "uf")?.toUpperCase().slice(0, 2) ?? null, municipio_ibge: ibge || null };
}

/** CPF/CNPJ do formulário: só dígitos; erro quando foi digitado algo que não confere. */
function documentoDoForm(f: FormData): { doc: string | null; erro?: string } {
  const d = normalizarDocumento(txt(f, "documento"));
  if (!d) return { doc: null };
  const erro = avisoDocumento(d);
  return erro ? { doc: null, erro } : { doc: d };
}

function horasDoTexto(v: string | null): { horas: number | null; erro?: string } {
  const bruto = (v ?? "").trim().replace(",", ".");
  if (bruto === "") return { horas: null };
  const n = Number(bruto);
  if (!Number.isFinite(n) || n < 0) return { horas: null, erro: "Horas inválidas." };
  return { horas: Math.min(744, n) || null };
}

const regimeDoForm = (f: FormData) => { const r = txt(f, "regime"); return r && (REGIMES_VALIDOS as readonly string[]).includes(r) ? r : null; };

export async function novoCliente(f: FormData) {
  await exigirPermissao("cadastros.editar");
  const db = getDb();
  const nome = txt(f, "nome");
  if (!nome) { await ok("/clientes", "Erro: informe o nome."); return; }
  const { doc, erro } = documentoDoForm(f);
  if (erro) { await ok("/clientes", `Erro: ${erro}`); return; }
  const h = horasDoTexto(txt(f, "horas_mes"));
  if (h.erro) { await ok("/clientes", `Erro: ${h.erro}`); return; }
  const e = enderecoDoForm(f);
  if (avisoCep(e.cep)) { await ok("/clientes", `Erro: ${avisoCep(e.cep)}`); return; }
  const regime = regimeDoForm(f);
  const tel = (txt(f, "telefone") ?? "").replace(/[^\d+()\s-]/g, "").slice(0, 25) || null;
  let id = 0, obrig = 0;
  db.exec("BEGIN");
  try {
    const r = db.prepare(`INSERT INTO clientes (nome, documento, email, telefone, sistema_origem_id, regime, horas_mes,
        cep, logradouro, numero, complemento, bairro, municipio, uf, municipio_ibge) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(nome.slice(0, 120), doc, txt(f, "email"), tel, int(f, "sistema_id"), regime, h.horas,
        e.cep, e.logradouro, e.numero, e.complemento, e.bairro, e.municipio, e.uf, e.municipio_ibge);
    id = Number(r.lastInsertRowid);
    iniciarOnboarding(db, id); // checklist de boas-vindas aparece na ficha até terminar
    if (txt(f, "plano") && txt(f, "valor")) {
      db.prepare(`INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, dia_vencimento, inicio) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(id, int(f, "sistema_id"), txt(f, "plano"), paraCentavos(txt(f, "valor")),
             txt(f, "ciclo") ?? "mensal", int(f, "dia_vencimento") ?? 10, txt(f, "inicio") ?? hoje());
    }
    db.exec("COMMIT");
  } catch (err) { db.exec("ROLLBACK"); throw err; }
  // obrigações só quando a pessoa deixou marcado "aplicar as obrigações do regime"
  if (regime && txt(f, "aplicar_obrigacoes") === "1") obrig = aplicarObrigacoesPadrao(db, [id]).acrescentadas;
  await ok(`/clientes?id=${id}`, `Cliente cadastrado.${obrig ? ` ${plural(obrig, "obrigação")} do regime marcadas.` : ""}`);
}

export async function novaAssinatura(f: FormData) {
  await exigirPermissao("cadastros.editar");
  const vig = int(f, "vigencia_meses");
  getDb().prepare(`INSERT INTO assinaturas (cliente_id, sistema_id, plano, valor_centavos, ciclo, dia_vencimento, inicio, descricao_nota, contrato_data, vigencia_meses)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(int(f, "cliente_id"), int(f, "sistema_id"), txt(f, "plano"), paraCentavos(txt(f, "valor")),
         txt(f, "ciclo") ?? "mensal", int(f, "dia_vencimento") ?? 10, txt(f, "inicio") ?? hoje(), (txt(f, "descricao_nota") ?? "").slice(0, 1000) || null,
         txt(f, "contrato_data") ?? txt(f, "inicio") ?? hoje(), vig && vig > 0 && vig <= 120 ? vig : null);
  await ok(`/clientes?id=${int(f, "cliente_id")}`, "Assinatura adicionada.");
}

/** Descrição do serviço na nota fiscal desta assinatura (vazio = usa a do cliente ou a padrão). */
export async function salvarDescricaoAssinatura(f: FormData) {
  await exigirPermissao("cadastros.editar");
  getDb().prepare(`UPDATE assinaturas SET descricao_nota = ? WHERE id = ? AND cliente_id = ?`)
    .run((txt(f, "descricao_nota") ?? "").slice(0, 1000) || null, int(f, "id"), int(f, "cliente_id"));
  await ok(`/clientes?id=${int(f, "cliente_id")}`, "Descrição da nota salva.");
}

/** Contrato da assinatura: data de assinatura, vigência em meses (vazio = indeterminado) e renovação automática. */
export async function salvarContrato(f: FormData) {
  await exigirPermissao("cadastros.editar");
  const data = txt(f, "contrato_data");
  const vig = int(f, "vigencia_meses");
  getDb().prepare(`UPDATE assinaturas SET contrato_data = ?, vigencia_meses = ?, renova_auto = ? WHERE id = ? AND cliente_id = ?`)
    .run(data && /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : null, vig && vig > 0 && vig <= 120 ? vig : null,
      f.get("renova_auto") ? 1 : 0, int(f, "id"), int(f, "cliente_id"));
  await ok(String(f.get("voltar") ?? "").startsWith("/clientes") ? String(f.get("voltar")) : `/clientes?id=${int(f, "cliente_id")}`, "Contrato salvo.");
}

/** Contratos sem data: usa a data de início da assinatura (só os marcados na tela, depois do clique). */
export async function preencherDataContrato(f: FormData) {
  await exigirPermissao("cadastros.editar");
  const ids = f.getAll("ids").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const up = getDb().prepare(`UPDATE assinaturas SET contrato_data = inicio WHERE id = ? AND contrato_data IS NULL`);
  let n = 0;
  for (const id of ids) n += Number(up.run(id).changes);
  await ok("/clientes/contratos", `${plural(n, "contrato")} com a data de início como data de assinatura. Ajuste na ficha se for diferente.`);
}

export async function statusAssinatura(f: FormData) {
  await exigirPermissao("cadastros.editar");
  const status = escolha(f, "status", ["ativa", "suspensa", "cancelada"]);
  getDb().prepare(`UPDATE assinaturas SET status = ?, fim = CASE WHEN ? = 'cancelada' THEN date('now','-3 hours') ELSE NULL END WHERE id = ?`)
    .run(status, status, int(f, "id"));
  await ok(`/clientes?id=${int(f, "cliente_id")}`);
}

/* ---------------- Sistemas / integrações ---------------- */

/** Atualiza só os campos presentes no formulário (cada tela edita uma parte do sistema). */
export async function salvarSistema(f: FormData) {
  await exigirPermissao("sistemas");
  const sets: string[] = [];
  const vals: (string | number | null)[] = [];
  for (const campo of ["nome", "descricao", "cor", "app_url", "api_url"]) {
    if (f.has(campo)) { sets.push(`${campo} = ?`); vals.push(txt(f, campo)); }
  }
  if (f.has("status")) { sets.push("status = ?"); vals.push(escolha(f, "status", ["producao", "homologacao", "desenvolvimento", "pausado"])); }
  if (f.has("sso")) { sets.push("sso = ?"); vals.push(f.getAll("sso").includes("1") ? 1 : 0); }
  if (txt(f, "api_token")) { sets.push("api_token = ?"); vals.push(txt(f, "api_token")); }
  if (sets.length) getDb().prepare(`UPDATE sistemas SET ${sets.join(", ")} WHERE id = ?`).run(...vals, int(f, "id"));
  await ok(txt(f, "voltar") ?? "/sistemas", "Sistema atualizado.");
}

export async function novoSistema(f: FormData) {
  await exigirPermissao("sistemas");
  const nome = txt(f, "nome")!;
  const slug = nome.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  getDb().prepare(`INSERT INTO sistemas (slug, nome, status, cor) VALUES (?, ?, ?, ?)`)
    .run(slug, nome, txt(f, "status") ?? "desenvolvimento", txt(f, "cor") ?? "#64748b");
  await ok("/sistemas", "Sistema criado.");
}

export async function gerarSegredoWebhook(f: FormData) {
  await exigirPermissao("integracoes");
  getDb().prepare(`UPDATE sistemas SET webhook_secret = ? WHERE id = ?`).run(novoSegredo(), int(f, "id"));
  await ok("/integracoes", "Novo segredo de webhook gerado. Atualize-o no sistema de origem.");
}

export async function sincronizarSistema(f: FormData) {
  await exigirPermissao("integracoes");
  const db = getDb();
  const s = db.prepare(`SELECT * FROM sistemas WHERE id = ?`).get(int(f, "id")) as unknown as Sistema;
  let msg: string;
  try {
    const r = await sincronizar(db, s);
    msg = `Sincronizado: ${Object.entries(r.contagem).map(([k, v]) => `${v.ok} ${k}`).join(", ")}` +
      (r.erros.length ? ` — ${plural(r.erros.length, "erro")}, veja o log.` : ".");
    const canal = s.slug === "portal" ? canalDoSite(db) : null;
    if (canal) {
      const rr = await buscarERegistrar(db, canal, hoje()).catch((e) => ({ erro: (e as Error).message }));
      msg += "erro" in rr ? ` Respostas dos links: ${rr.erro}` : rr.aplicadas ? ` ${plural(rr.aplicadas, "resposta")} dos links (propostas, contratos, pesquisas).` : "";
    }
  } catch (e) {
    msg = `Falha na sincronização: ${(e as Error).message}.`;
  }
  if (s.slug === "portal") {
    const v = await sincronizarVisitas(db);
    if (v.erro) msg += ` Visitas do site: ${v.erro}.`;
    else if (v.feito) msg += " Visitas do site atualizadas.";
  }
  const voltar = txt(f, "voltar");
  await ok(voltar && voltar.startsWith("/") && !voltar.startsWith("//") ? voltar : "/integracoes", msg);
}

export async function limparLog() {
  await exigirPermissao("integracoes");
  const db = getDb();
  db.prepare(`DELETE FROM eventos_integracao WHERE criado_em < datetime('now', '-30 days')`).run();
  registrarEvento(db, null, "sync", "manutencao", "ok", "Log anterior a 30 dias removido");
  await ok("/integracoes");
}

/* ---------------- Site (Portal + Minhas Finanças em PHP) ---------------- */

/** Liga o site PHP: mesmo token para Portal e Minhas Finanças, login unificado no admin do site. */
export async function conectarSite(f: FormData) {
  await exigirPermissao("integracoes");
  let site = (txt(f, "site") ?? "").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(site)) site = `https://${site}`;
  try { new URL(site); } catch { await ok("/integracoes", "Erro: endereço do site inválido."); return; }
  const db = getDb();
  const atual = db.prepare(`SELECT api_token FROM sistemas WHERE slug = 'portal'`).get() as { api_token: string | null } | undefined;
  const token = atual?.api_token || (await import("node:crypto")).randomBytes(32).toString("hex");
  const api = `${site}/api/central.php`;
  db.prepare(`UPDATE sistemas SET api_url = ?, api_token = ?, sso_endpoint = ?, sso = 1,
              app_url = COALESCE(NULLIF(app_url, ''), ?) WHERE slug = 'portal'`)
    .run(`${api}?sistema=portal&recurso={recurso}`, token, `${api}?acao={acao}`, `${site}/admin`);
  db.prepare(`UPDATE sistemas SET api_url = ?, api_token = ? WHERE slug = 'minhas-financas'`)
    .run(`${api}?sistema=minhas-financas&recurso={recurso}`, token);
  await ok("/integracoes", "Site configurado. Baixe o central-config.php e envie para a pasta api/ do site.");
}

/* ---------------- Rentabilidade ---------------- */

/** Horas/mês na própria linha da Rentabilidade (salva ao sair do campo). Vazio volta para a estimativa do regime. */
export async function salvarHorasCliente(id: number, valor: string): Promise<{ ok: boolean; erro?: string }> {
  await exigirPermissao("financeiro.editar");
  const h = horasDoTexto(valor);
  if (h.erro) return { ok: false, erro: h.erro };
  getDb().prepare(`UPDATE clientes SET horas_mes = ? WHERE id = ?`).run(h.horas, Number(id));
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function salvarMetas(f: FormData) {
  await exigirPermissao("financeiro.editar");
  const { gravarConfig, limitar } = await import("@/lib/config");
  const db = getDb();
  gravarConfig(db, "valor_hora_meta", limitar(txt(f, "meta") ?? "0", 0, 100000, 0));
  gravarConfig(db, "indice_reajuste_nome", (txt(f, "indice_nome") ?? "IPCA").slice(0, 20) || "IPCA");
  gravarConfig(db, "indice_reajuste_pct", limitar(txt(f, "indice_pct") ?? "0", -20, 100, 0));
  await ok("/analises/rentabilidade", "Meta e índice salvos.");
}

/* ---------------- Cobrança (manual) ---------------- */

/** Registra que a pessoa cobrou o cliente. Só é chamado pelo clique em "Registrar contato". */
export async function registrarCobranca(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const { registrarContato } = await import("@/lib/cobranca");
  const canal = escolha(f, "canal", ["whatsapp", "telefone", "email", "pessoalmente"]);
  registrarContato(getDb(), int(f, "id")!, u, canal, (txt(f, "observacao") ?? "").slice(0, 300) || null);
  await ok(txt(f, "voltar") ?? "/cobranca", "Contato registrado.");
}

export async function salvarTelefone(f: FormData) {
  await exigirPermissao("financeiro.editar");
  const tel = (txt(f, "telefone") ?? "").replace(/[^\d+()\s-]/g, "").slice(0, 25) || null;
  getDb().prepare(`UPDATE clientes SET telefone = ? WHERE id = ?`).run(tel, int(f, "cliente_id"));
  await ok(txt(f, "voltar") ?? "/cobranca", "Telefone salvo.");
}

export async function salvarConfigCobranca(f: FormData) {
  await exigirPermissao("financeiro.editar");
  const { gravarConfig, limitar, MODELOS_PADRAO } = await import("@/lib/config");
  const db = getDb();
  // chave conferida e gravada no formato do DICT (src/lib/pix.ts); vazia = sem Pix
  const bruta = txt(f, "pix_chave");
  let chave = "";
  if (bruta) {
    const { normalizarChavePix } = await import("@/lib/pix");
    try { chave = normalizarChavePix(bruta).chave; }
    catch (e) { return ok("/cobranca", `Erro ao salvar: ${(e as Error).message}`); }
  }
  gravarConfig(db, "pix_chave", chave);
  gravarConfig(db, "pix_nome", (txt(f, "pix_nome") ?? "").slice(0, 60));
  gravarConfig(db, "pix_cidade", (txt(f, "pix_cidade") ?? "").slice(0, 40));
  gravarConfig(db, "cobranca_dias_antes", Math.round(limitar(txt(f, "dias_antes") ?? "3", 0, 30, 3)));
  const modelo = (k: keyof typeof MODELOS_PADRAO) => (txt(f, `modelo_${k}`) ?? "").slice(0, 1500) || MODELOS_PADRAO[k];
  gravarConfig(db, "cobranca_modelos", { lembrete: modelo("lembrete"), hoje: modelo("hoje"), atraso: modelo("atraso") });
  await ok("/cobranca", "Configurações da cobrança salvas.");
}

/* ---------------- Fechados (cadastro manual) ---------------- */

export async function cadastrarLeadFechado(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const { cadastrarFechado } = await import("@/lib/fechados");
  const ciclo = escolha(f, "ciclo", ["mensal", "trimestral", "anual"]) as "mensal" | "trimestral" | "anual";
  const regime = txt(f, "regime");
  try {
    const r = cadastrarFechado(getDb(), {
      contatoId: txt(f, "contato_id")!, nome: txt(f, "nome") ?? "", documento: txt(f, "documento"), email: txt(f, "email"),
      telefone: txt(f, "telefone"), regime: regime && ["mei", "sn", "lp", "lr", "pf"].includes(regime) ? regime : null,
      sistemaId: int(f, "sistema_id") ?? 0, plano: txt(f, "plano") ?? "", valorCentavos: paraCentavos(txt(f, "valor")),
      ciclo, diaVencimento: int(f, "dia_vencimento") ?? 10, inicio: txt(f, "inicio") ?? hoje(),
      marcarObrigacoes: txt(f, "marcar_obrigacoes") === "1", usuario: u.nome,
    });
    await ok(`/clientes?id=${r.clienteId}`, r.novoCliente ? "Cliente e assinatura cadastrados." : "Assinatura adicionada ao cliente que já existia com este CPF/CNPJ.");
  } catch (e) {
    if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e;
    await ok("/whatsapp/fechados", `Erro: ${(e as Error).message}`);
  }
}

export async function ignorarLeadFechado(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const { ignorarFechado } = await import("@/lib/fechados");
  ignorarFechado(getDb(), txt(f, "contato_id")!, u.nome);
  await ok("/whatsapp/fechados", "Contato ocultado desta lista.");
}

export async function mostrarIgnorados() {
  await exigirPermissao("financeiro.editar");
  const { voltarIgnorados } = await import("@/lib/fechados");
  const n = voltarIgnorados(getDb());
  await ok("/whatsapp/fechados", `${plural(n, "contato")} de volta para a lista.`);
}

/* ---------------- Ficha do cliente ---------------- */

export async function salvarCliente(f: FormData) {
  await exigirPermissao("cadastros.editar");
  const id = int(f, "id");
  const nome = txt(f, "nome");
  if (!nome) { await ok(`/clientes?id=${id}`, "Erro: informe o nome."); return; }
  const { doc, erro } = documentoDoForm(f);
  if (erro) { await ok(`/clientes?id=${id}`, `Erro: ${erro}`); return; }
  const h = horasDoTexto(txt(f, "horas_mes"));
  if (h.erro) { await ok(`/clientes?id=${id}`, `Erro: ${h.erro}`); return; }
  const e = enderecoDoForm(f);
  if (avisoCep(e.cep)) { await ok(`/clientes?id=${id}`, `Erro: ${avisoCep(e.cep)}`); return; }
  const tel = (txt(f, "telefone") ?? "").replace(/[^\d+()\s-]/g, "").slice(0, 25) || null;
  getDb().prepare(`UPDATE clientes SET nome = ?, documento = ?, email = ?, telefone = ?, regime = ?, horas_mes = ?, ativo = ?, anotacoes = ?,
      cep = ?, logradouro = ?, numero = ?, complemento = ?, bairro = ?, municipio = ?, uf = ?, municipio_ibge = ?, descricao_nota = ? WHERE id = ?`).run(
    nome.slice(0, 120), doc, txt(f, "email"), tel, regimeDoForm(f), h.horas,
    txt(f, "ativo") === "1" ? 1 : 0, (txt(f, "anotacoes") ?? "").slice(0, 4000) || null,
    e.cep, e.logradouro, e.numero, e.complemento, e.bairro, e.municipio, e.uf, e.municipio_ibge, (txt(f, "descricao_nota") ?? "").slice(0, 1000) || null, id);
  await ok(`/clientes?id=${id}`, "Cadastro atualizado.");
}

/** Edição em lote na tela Clientes: definir regime, aplicar obrigações do regime (sem duplicar) ou definir horas/mês. */
export async function clientesEmLote(f: FormData) {
  await exigirPermissao("cadastros.editar");
  const db = getDb();
  const ids = f.getAll("ids").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const voltar = txt(f, "voltar") ?? "/clientes";
  if (!ids.length) { await ok(voltar, "Erro: marque pelo menos um cliente."); return; }
  const acao = escolha(f, "acao", ["regime", "obrigacoes", "horas"]);
  if (acao === "regime") {
    const r = regimeDoForm(f);
    if (!r) { await ok(voltar, "Erro: escolha o regime."); return; }
    const n = definirRegime(db, ids, r);
    await ok(voltar, `Regime definido para ${plural(n, "cliente")}.`);
  } else if (acao === "obrigacoes") {
    const r = aplicarObrigacoesPadrao(db, ids);
    await ok(voltar, `${plural(r.acrescentadas, "obrigação acrescentada")}, sem repetir as que já existiam.${r.semRegime ? ` ${plural(r.semRegime, "cliente")} sem regime ${r.semRegime === 1 ? "ficou" : "ficaram"} de fora: defina o regime primeiro.` : ""}`);
  } else {
    const h = horasDoTexto(txt(f, "horas_mes"));
    if (h.erro || h.horas === null) { await ok(voltar, "Erro: informe as horas por mês."); return; }
    const n = definirHoras(db, ids, h.horas);
    await ok(voltar, `Horas/mês definidas para ${plural(n, "cliente")}.`);
  }
}
