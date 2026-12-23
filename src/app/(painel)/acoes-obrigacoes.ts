"use server";

import { plural } from "@/lib/util";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { REGIMES } from "@/lib/analise";
import {
  definirObrigacoesDoCliente, gerarTarefasDoMes, mudarStatus, STATUS_TAREFA, sugeridosPara, tipos, type StatusTarefa,
} from "@/lib/obrigacoes";
import { incluirVencimento, removerVencimento, renovarVencimento, type TipoVencimento } from "@/lib/vencimentos";
import { lerAjuste, usarPrazosOficiais } from "@/lib/prazos";
import { auditar } from "@/lib/usuarios";

const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const num = (f: FormData, k: string) => { const v = txt(f, k); return v === "" ? null : Number(v); };

function voltar(caminho: string, msg?: string): never {
  revalidatePath("/obrigacoes");
  const [base, ancora] = caminho.split("#");
  const url = msg ? `${base}${base.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}` : base;
  redirect(ancora ? `${url}#${ancora}` : url);
}
const destino = (f: FormData) => (txt(f, "voltar").startsWith("/obrigacoes") ? txt(f, "voltar") : "/obrigacoes");

/* ---------------- Tarefas ---------------- */

export async function gerarTarefas(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const mes = txt(f, "mes");
  if (!/^\d{4}-\d{2}$/.test(mes)) voltar("/obrigacoes", "Erro: mês inválido.");
  const n = gerarTarefasDoMes(getDb(), mes, u.id);
  voltar(`/obrigacoes?mes=${mes}`, n ? `${plural(n, "tarefa criada")}.` : "Nenhuma tarefa nova: as deste mês já existem ou nenhum cliente tem obrigações cadastradas.");
}

export async function statusTarefa(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const s = txt(f, "status") as StatusTarefa;
  if (!(s in STATUS_TAREFA)) voltar(destino(f), "Erro: status inválido.");
  mudarStatus(getDb(), num(f, "id")!, s, u.nome);
  voltar(destino(f));
}

export async function salvarTarefa(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const db = getDb();
  const id = num(f, "id")!;
  const s = txt(f, "status") as StatusTarefa;
  if (!(s in STATUS_TAREFA)) voltar(destino(f), "Erro: status inválido.");
  const atual = db.prepare(`SELECT status FROM obrigacoes WHERE id = ?`).get(id) as { status: string } | undefined;
  if (!atual) voltar(destino(f), "Erro: tarefa não encontrada.");
  if (atual.status !== s) mudarStatus(db, id, s, u.nome);
  const prazo = txt(f, "prazo");
  db.prepare(`UPDATE obrigacoes SET responsavel_id = ?, observacao = ?, prazo = COALESCE(?, prazo) WHERE id = ?`)
    .run(num(f, "responsavel_id"), txt(f, "observacao").slice(0, 500) || null, /^\d{4}-\d{2}-\d{2}$/.test(prazo) ? prazo : null, id);
  voltar(destino(f), "Tarefa salva.");
}

export async function excluirTarefa(f: FormData) {
  await exigirPermissao("obrigacoes.editar");
  getDb().prepare(`DELETE FROM obrigacoes WHERE id = ?`).run(num(f, "id"));
  voltar(destino(f).replace(/([?&])t=\d+&?/, "$1"), "Tarefa excluída.");
}

/* ---------------- Cadastro: quem tem o quê ---------------- */

export async function salvarObrigacoesCliente(f: FormData) {
  await exigirPermissao("obrigacoes.editar");
  const db = getDb();
  const cliente = num(f, "cliente_id")!;
  const regime = txt(f, "regime");
  db.prepare(`UPDATE clientes SET regime = ? WHERE id = ?`).run(regime in REGIMES || regime === "pf" ? regime : null, cliente);
  const ids = txt(f, "acao") === "sugerir"
    ? sugeridosPara(db, regime || null)
    : f.getAll("tipo").map((v) => Number(v)).filter(Number.isFinite);
  definirObrigacoesDoCliente(db, cliente, ids);
  voltar(`/obrigacoes?aba=clientes#c${cliente}`, txt(f, "acao") === "sugerir" ? "Marcadas as obrigações do regime. Confira e ajuste." : "Obrigações do cliente salvas.");
}

/* ---------------- Cadastro: tipos de obrigação ---------------- */

function dadosTipo(f: FormData) {
  const per = txt(f, "periodicidade");
  if (!["mensal", "trimestral", "anual"].includes(per)) throw new Error("Periodicidade inválida.");
  const lim = (v: number | null, a: number, b: number, p: number) => (v === null || !Number.isFinite(v) ? p : Math.min(b, Math.max(a, Math.round(v))));
  return {
    sigla: txt(f, "sigla").slice(0, 20) || "Obrigação",
    nome: txt(f, "nome").slice(0, 80) || txt(f, "sigla").slice(0, 80) || "Obrigação",
    periodicidade: per,
    dia: lim(num(f, "dia_prazo"), 1, 31, 20), ajuste: lerAjuste(txt(f, "ajuste")),
    mes: per === "anual" ? lim(num(f, "mes_prazo"), 1, 12, 5) : null,
    desl: per === "anual" ? 0 : lim(num(f, "deslocamento"), 0, 6, 1),
    regimes: f.getAll("regimes").map(String).filter((r) => /^[a-z]{2,3}$/.test(r)).join(","),
  };
}

export async function salvarTipo(f: FormData) {
  await exigirPermissao("obrigacoes.editar");
  const d = dadosTipo(f);
  const db = getDb();
  const id = num(f, "id");
  if (id) {
    db.prepare(`UPDATE obrigacoes_tipos SET sigla = ?, nome = ?, periodicidade = ?, dia_prazo = ?, mes_prazo = ?, deslocamento = ?, regimes = ?, ajuste = ?, ativo = ? WHERE id = ?`)
      .run(d.sigla, d.nome, d.periodicidade, d.dia, d.mes, d.desl, d.regimes, d.ajuste, txt(f, "ativo") === "1" ? 1 : 0, id);
  } else {
    db.prepare(`INSERT INTO obrigacoes_tipos (sigla, nome, periodicidade, dia_prazo, mes_prazo, deslocamento, regimes, ajuste, ordem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 200)`)
      .run(d.sigla, d.nome, d.periodicidade, d.dia, d.mes, d.desl, d.regimes, d.ajuste);
  }
  voltar("/obrigacoes?aba=tipos", id ? "Obrigação atualizada. Vale para as próximas tarefas geradas." : "Obrigação criada.");
}

/** Troca os prazos que diferem da agenda da Receita. Só no clique; tarefas já criadas não mudam. */
export async function usarPrazosOficiaisAcao() {
  await exigirPermissao("obrigacoes.editar");
  const db = getDb();
  const n = usarPrazosOficiais(db, tipos(db));
  voltar("/obrigacoes?aba=tipos", n ? `${plural(n, "prazo atualizado")}. Vale para as próximas tarefas geradas.` : "Os prazos já estavam iguais.");
}

/* ---------------- Vencimentos ---------------- */

const VENC = "/obrigacoes?aba=vencimentos";

export async function incluirVencimentoAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const db = getDb();
  const cid = num(f, "cliente_id");
  let msg = "Vencimento incluído.";
  try {
    const id = incluirVencimento(db, {
      cliente_id: cid && cid > 0 ? cid : null, tipo: txt(f, "tipo") as TipoVencimento, descricao: txt(f, "descricao"),
      orgao: txt(f, "orgao"), vence_em: txt(f, "vence_em"), observacao: txt(f, "observacao"),
    }, u.nome);
    auditar(db, "vencimento", { usuarioId: u.id, email: u.email, detalhe: `incluído #${id}: ${txt(f, "descricao")} (${txt(f, "vence_em")})` });
  } catch (e) { msg = `Erro: ${(e as Error).message}`; }
  voltar(`${VENC}${txt(f, "ver") ? `&ver=${txt(f, "ver")}` : ""}`, msg);
}

export async function renovarVencimentoAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const db = getDb();
  let msg = "Renovação registrada: nova data de vencimento salva.";
  try {
    renovarVencimento(db, Number(txt(f, "id")), txt(f, "vence_em"), u.nome);
    auditar(db, "vencimento", { usuarioId: u.id, email: u.email, detalhe: `renovado #${txt(f, "id")} até ${txt(f, "vence_em")}` });
  } catch (e) { msg = `Erro: ${(e as Error).message}`; }
  voltar(VENC, msg);
}

export async function removerVencimentoAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const db = getDb();
  removerVencimento(db, Number(txt(f, "id")));
  auditar(db, "vencimento", { usuarioId: u.id, email: u.email, detalhe: `removido #${txt(f, "id")}` });
  voltar(VENC, "Vencimento tirado da lista.");
}

/* ---------------- Guias (conferência em lote) ---------------- */

/**
 * Um formulário com todas as guias para conferir: "confirmar" grava o que a pessoa conferiu e liga à obrigação;
 * "descartar" apaga as marcadas. Só as marcadas em "sel" entram.
 */
export async function guiasLoteAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const { confirmarGuias, excluirGuias, TIPOS_GUIA } = await import("@/lib/guias");
  const { hoje, paraCentavos } = await import("@/lib/util");
  const ids = f.getAll("sel").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const volta = "/obrigacoes?aba=guias";
  if (!ids.length) voltar(volta, "Erro: marque pelo menos uma guia.");
  const db = getDb();
  if (txt(f, "acao") === "descartar") {
    const n = excluirGuias(db, ids);
    auditar(db, "guias_descartadas", { usuarioId: u.id, email: u.email, detalhe: `${plural(n, "guia")}` });
    voltar(volta, `${plural(n, "guia descartada")}.`);
  }
  const data = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(txt(f, k)) ? txt(f, k) : null);
  const itens = ids.map((id) => {
    const tipo = txt(f, `tipo_${id}`);
    let valor: number | null = null;
    try { valor = txt(f, `valor_${id}`) ? paraCentavos(txt(f, `valor_${id}`)) : null; } catch { valor = null; }
    return {
      id,
      cliente_id: num(f, `cliente_${id}`) || null,
      tipo: tipo in TIPOS_GUIA ? tipo : null,
      competencia: /^\d{4}-\d{2}$/.test(txt(f, `competencia_${id}`)) ? txt(f, `competencia_${id}`) : null,
      valor_centavos: valor && valor > 0 ? valor : null,
      vencimento: data(`vencimento_${id}`),
      linha_digitavel: txt(f, `linha_${id}`) || null,
      obrigacao_id: num(f, `obrigacao_${id}`) || null,
    };
  });
  const r = confirmarGuias(db, itens, u.nome, hoje());
  auditar(db, "guias_confirmadas", { usuarioId: u.id, email: u.email, detalhe: `${plural(r.feitas, "guia")}` });
  voltar(volta, `${plural(r.feitas, "guia confirmada")}.${r.problemas.length ? ` Erro, ficaram para conferir: ${r.problemas.join("; ")}` : ""}`.slice(0, 900));
}

/** Apaga uma guia já confirmada (a obrigação não volta sozinha para "pendente"). */
export async function excluirGuiaAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const { excluirGuias } = await import("@/lib/guias");
  const n = excluirGuias(getDb(), [num(f, "id")!]);
  auditar(getDb(), "guias_descartadas", { usuarioId: u.id, email: u.email, detalhe: `guia ${num(f, "id")}` });
  voltar(destino(f), n ? "Guia excluída." : "Erro: guia não encontrada.");
}

/* ---------------- Governo (caixas postais, controle manual) ---------------- */

const VOLTA_GOV = "/obrigacoes?aba=governo";
const destinoGov = (f: FormData) => (txt(f, "voltar").startsWith("/obrigacoes?aba=governo") ? txt(f, "voltar") : VOLTA_GOV);

export async function conferidoAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const { ehOrgao, marcarConferido, ORGAOS } = await import("@/lib/governo");
  const { hoje } = await import("@/lib/util");
  const orgao = txt(f, "orgao");
  if (!ehOrgao(orgao)) voltar(destinoGov(f), "Erro: órgão inválido.");
  const ok = marcarConferido(getDb(), num(f, "cliente_id")!, orgao as keyof typeof ORGAOS, u.nome, hoje());
  voltar(destinoGov(f), ok ? `${ORGAOS[orgao as keyof typeof ORGAOS]}: conferido hoje, nada novo.` : "Erro: essa caixa não está ligada para o cliente.");
}

export async function registrarMensagemAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const { registrarMensagem, ehOrgao } = await import("@/lib/governo");
  const { hoje } = await import("@/lib/util");
  const arq = f.get("anexo");
  const anexo = arq instanceof File && arq.size > 0 ? { nome: arq.name, dados: Buffer.from(await arq.arrayBuffer()) } : null;
  const orgao = txt(f, "orgao");
  let id = 0;
  try {
    if (!ehOrgao(orgao)) throw new Error("Escolha o órgão.");
    id = registrarMensagem(getDb(), {
      cliente_id: num(f, "cliente_id") ?? 0, orgao, assunto: txt(f, "assunto"), recebida_em: txt(f, "recebida_em") || hoje(),
      prazo: txt(f, "prazo") || null, observacao: txt(f, "observacao") || null, anexo,
    }, u.nome, hoje());
  } catch (e) {
    voltar(`${VOLTA_GOV}&nova=1`, `Erro: ${(e as Error).message}`);
  }
  auditar(getDb(), "governo_mensagem", { usuarioId: u.id, email: u.email, detalhe: `mensagem ${id} (${orgao})` });
  voltar(VOLTA_GOV, txt(f, "prazo") ? "Mensagem registrada. O prazo vai aparecer no Meu dia." : "Mensagem registrada.");
}

export async function mensagemStatusAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const { excluirMensagem, reabrirMensagem, resolverMensagem } = await import("@/lib/governo");
  const id = num(f, "id")!;
  const db = getDb();
  const acao = txt(f, "acao");
  if (acao === "excluir") {
    excluirMensagem(db, id);
    auditar(db, "governo_mensagem_excluida", { usuarioId: u.id, email: u.email, detalhe: `mensagem ${id}` });
    voltar(destinoGov(f), "Mensagem excluída.");
  }
  if (acao === "reabrir") { reabrirMensagem(db, id); voltar(destinoGov(f), "Mensagem reaberta."); }
  resolverMensagem(db, id, u.nome);
  voltar(destinoGov(f), "Mensagem marcada como resolvida.");
}

export async function salvarCaixasAcao(f: FormData) {
  await exigirPermissao("obrigacoes.editar");
  const { definirCaixas } = await import("@/lib/governo");
  const { gravarConfig } = await import("@/lib/config");
  const db = getDb();
  const freq = (k: string) => { const n = Math.round(Number(txt(f, `freq_${k}`))); return n >= 1 && n <= 90 ? n : 7; };
  gravarConfig(db, "governo_frequencia", { ecac: freq("ecac"), dte_es: freq("dte_es"), prefeitura: freq("prefeitura") });
  const ids = f.getAll("clientes").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  definirCaixas(db, ids, f.getAll("caixa").map(String));
  voltar(VOLTA_GOV, "Caixas postais salvas.");
}

/* ---------------- Certidões (upload) ---------------- */

/** Salva em Vencimentos (ou descarta) as certidões conferidas, em lote. */
export async function certidoesLoteAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const { salvarCertidoes, descartarCertidoes } = await import("@/lib/certidoes");
  const ids = f.getAll("sel").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const volta = "/obrigacoes?aba=vencimentos&tipo=certidao";
  if (!ids.length) voltar(volta, "Erro: marque pelo menos uma certidão.");
  const db = getDb();
  if (txt(f, "acao") === "descartar") {
    const n = descartarCertidoes(db, ids);
    auditar(db, "certidoes_descartadas", { usuarioId: u.id, email: u.email, detalhe: `${plural(n, "certidão")}` });
    voltar(volta, `${plural(n, "certidão descartada")}.`);
  }
  const r = salvarCertidoes(db, ids.map((id) => ({
    id, cliente_id: num(f, `cliente_${id}`) || null, tipo: txt(f, `tipo_${id}`) || null,
    validade: /^\d{4}-\d{2}-\d{2}$/.test(txt(f, `validade_${id}`)) ? txt(f, `validade_${id}`) : null,
  })), u.nome);
  auditar(db, "certidoes_salvas", { usuarioId: u.id, email: u.email, detalhe: `${plural(r.feitas, "certidão")}, ${plural(r.renovadas, "renovação")}` });
  voltar(volta, `${plural(r.feitas, "certidão salva")} em Vencimentos${r.renovadas ? ` (${r.renovadas} como renovação)` : ""}.${r.problemas.length ? ` Erro, ficaram para conferir: ${r.problemas.join("; ")}` : ""}`.slice(0, 900));
}

/* ---------------- Fechamento ---------------- */

/** Marca ou desmarca à mão "lançado" / "apurado" (quando o Cz não avisou). */
export async function etapaFechamentoAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const { marcarEtapa, desmarcarEtapa } = await import("@/lib/fechamento");
  const { hoje } = await import("@/lib/util");
  const etapa = txt(f, "etapa");
  const comp = txt(f, "competencia");
  const cli = num(f, "cliente_id");
  const volta = destino(f);
  if ((etapa !== "lancado" && etapa !== "apurado") || !/^\d{4}-\d{2}$/.test(comp) || !cli) voltar(volta, "Erro: dados inválidos.");
  const db = getDb();
  if (txt(f, "desfazer") === "1") desmarcarEtapa(db, cli!, comp, etapa as "lancado");
  else marcarEtapa(db, cli!, comp, etapa as "lancado", hoje(), "manual", u.nome);
  auditar(db, "fechamento_etapa", { usuarioId: u.id, email: u.email, detalhe: `${txt(f, "desfazer") === "1" ? "desmarcou" : "marcou"} ${etapa} · cliente ${cli} · ${comp}` });
  voltar(volta, `${etapa === "lancado" ? "Lançado" : "Apurado"} ${txt(f, "desfazer") === "1" ? "desmarcado" : "marcado"}.`);
}

/** Guia mandada ao cliente fora da Central (ex.: WhatsApp no celular): registra o envio. Ou desfaz. */
export async function envioGuiaAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const { registrarEnvioGuia, desfazerEnvioGuia } = await import("@/lib/fechamento");
  const db = getDb();
  const id = num(f, "id")!;
  let msg = "Guia marcada como enviada.";
  try {
    if (txt(f, "desfazer") === "1") { desfazerEnvioGuia(db, id); msg = "Envio desfeito: a guia volta para \"a enviar\"."; }
    else registrarEnvioGuia(db, id, "manual", u.nome);
    auditar(db, "guia_envio", { usuarioId: u.id, email: u.email, detalhe: `${txt(f, "desfazer") === "1" ? "desfez envio" : "marcou enviada"} · guia ${id}` });
  } catch (e) { msg = `Erro: ${(e as Error).message}`; }
  voltar(destino(f), msg);
}
