"use server";

import { plural } from "@/lib/util";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { REGIMES } from "@/lib/analise";
import { gravarConfig, limitar, MODELO_DOCUMENTOS } from "@/lib/config";
import {
  definirDocumentosDoCliente, gerarListaDoMes, marcarItem, marcarTudoRecebido, registrarPedido, sugeridosDocs,
} from "@/lib/documentos";

const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const num = (f: FormData, k: string) => { const v = txt(f, k); return v === "" ? null : Number(v); };
const mesOk = (m: string) => /^\d{4}-\d{2}$/.test(m);

function voltar(caminho: string, msg?: string): never {
  revalidatePath("/documentos");
  const [base, ancora] = caminho.split("#");
  const url = msg ? `${base}${base.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}` : base;
  redirect(ancora ? `${url}#${ancora}` : url);
}
const destino = (f: FormData) => (txt(f, "voltar").startsWith("/documentos") ? txt(f, "voltar") : "/documentos");

export async function gerarListaDocumentos(f: FormData) {
  await exigirPermissao("obrigacoes.editar");
  const mes = txt(f, "mes");
  if (!mesOk(mes)) voltar("/documentos", "Erro: mês inválido.");
  const n = gerarListaDoMes(getDb(), mes);
  voltar(`/documentos?mes=${mes}`, n ? `${plural(n, "documento")} a pedir na lista do mês.` : "Nada novo: a lista deste mês já existe ou nenhum cliente tem documentos marcados (aba Clientes).");
}

export async function statusDocumento(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const s = txt(f, "status");
  if (!["pendente", "recebido", "dispensado"].includes(s)) voltar(destino(f), "Erro: situação inválida.");
  marcarItem(getDb(), num(f, "id")!, s as "pendente", u.nome);
  voltar(destino(f));
}

export async function recebiTudo(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const n = marcarTudoRecebido(getDb(), num(f, "cliente_id")!, txt(f, "mes"), u.nome);
  voltar(destino(f), `${plural(n, "documento marcado")} como ${n === 1 ? "recebido" : "recebidos"}.`);
}

/** Registra que a pessoa pediu os documentos (depois de enviar pelo WhatsApp, ligar etc.). */
export async function registrarPedidoDocs(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const canal = txt(f, "canal");
  if (!["whatsapp", "telefone", "email", "pessoalmente"].includes(canal)) voltar(destino(f), "Erro: canal inválido.");
  registrarPedido(getDb(), num(f, "cliente_id")!, txt(f, "mes"), canal, u.nome);
  voltar(destino(f), "Pedido registrado.");
}

export async function salvarDocumentosCliente(f: FormData) {
  await exigirPermissao("obrigacoes.editar");
  const db = getDb();
  const cliente = num(f, "cliente_id")!;
  const regime = txt(f, "regime");
  db.prepare(`UPDATE clientes SET regime = ? WHERE id = ?`).run(regime in REGIMES || regime === "pf" ? regime : null, cliente);
  const ids = txt(f, "acao") === "sugerir" ? sugeridosDocs(db, regime || null) : f.getAll("tipo").map(Number).filter(Number.isFinite);
  definirDocumentosDoCliente(db, cliente, ids);
  voltar(`/documentos?aba=clientes#c${cliente}`, txt(f, "acao") === "sugerir" ? "Marcados os documentos do regime. Confira e ajuste." : "Documentos do cliente salvos.");
}

export async function salvarTipoDocumento(f: FormData) {
  await exigirPermissao("obrigacoes.editar");
  const db = getDb();
  const per = txt(f, "periodicidade") === "anual" ? "anual" : "mensal";
  const nome = txt(f, "nome").slice(0, 80);
  if (!nome) voltar("/documentos?aba=tipos", "Erro: informe o nome do documento.");
  const mes = per === "anual" ? Math.round(limitar(txt(f, "mes_tipo"), 1, 12, 1)) : null;
  const regimes = f.getAll("regimes").map(String).filter((r) => /^[a-z]{2,3}$/.test(r)).join(",");
  const detalhe = txt(f, "detalhe").slice(0, 160) || null;
  const id = num(f, "id");
  if (id) db.prepare(`UPDATE documentos_tipos SET nome = ?, detalhe = ?, periodicidade = ?, mes = ?, regimes = ?, ativo = ? WHERE id = ?`)
    .run(nome, detalhe, per, mes, regimes, txt(f, "ativo") === "1" ? 1 : 0, id);
  else db.prepare(`INSERT INTO documentos_tipos (nome, detalhe, periodicidade, mes, regimes, ordem) VALUES (?, ?, ?, ?, ?, 200)`).run(nome, detalhe, per, mes, regimes);
  voltar("/documentos?aba=tipos", id ? "Documento atualizado. Vale para as próximas listas geradas." : "Documento criado.");
}

export async function salvarConfigDocumentos(f: FormData) {
  await exigirPermissao("obrigacoes.editar");
  const db = getDb();
  gravarConfig(db, "documentos_prazo_dia", Math.round(limitar(txt(f, "prazo_dia"), 1, 28, 5)));
  gravarConfig(db, "documentos_modelo", txt(f, "modelo").slice(0, 1500) || MODELO_DOCUMENTOS);
  voltar(destino(f), "Mensagem e prazo salvos.");
}

/* ---------------- Arquivos recebidos ---------------- */

const ARQ = "/documentos?aba=arquivos";

/** Traz para a fila os arquivos que chegaram nas conversas do WhatsApp (só no clique). */
export async function buscarArquivosAcao() {
  const u = await exigirPermissao("obrigacoes.editar");
  const { buscarArquivosWhatsApp } = await import("@/lib/arquivos-recebidos");
  const { mesAtual } = await import("@/lib/util");
  const { auditar } = await import("@/lib/usuarios");
  const db = getDb();
  let msg: string;
  try {
    const r = buscarArquivosWhatsApp(db, mesAtual());
    msg = `${plural(r.novos, "arquivo novo")} do WhatsApp.${r.repetidos ? ` ${r.repetidos} já estava(m) aqui.` : ""}${r.erros.length ? ` Erro em ${r.erros.length}: ${r.erros.join("; ")}` : ""}`;
    auditar(db, "arquivos_buscados", { usuarioId: u.id, email: u.email, detalhe: `${plural(r.novos, "novo")}` });
  } catch (e) { msg = `Erro: ${(e as Error).message}`; }
  voltar(ARQ, msg.slice(0, 900));
}

/** Confirma (ou descarta) os arquivos marcados, em lote. */
export async function arquivosLoteAcao(f: FormData) {
  const u = await exigirPermissao("obrigacoes.editar");
  const { confirmarArquivos, descartarArquivos, TIPOS_ARQUIVO } = await import("@/lib/arquivos-recebidos");
  const { hoje } = await import("@/lib/util");
  const { auditar } = await import("@/lib/usuarios");
  const ids = f.getAll("sel").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) voltar(ARQ, "Erro: marque pelo menos um arquivo.");
  const db = getDb();
  if (txt(f, "acao") === "descartar") {
    const n = descartarArquivos(db, ids);
    auditar(db, "arquivos_descartados", { usuarioId: u.id, email: u.email, detalhe: `${plural(n, "arquivo")}` });
    voltar(ARQ, `${plural(n, "arquivo descartado")}.`);
  }
  const r = await confirmarArquivos(db, ids.map((id) => ({
    id, cliente_id: num(f, `cliente_${id}`) || null, tipo: txt(f, `tipo_${id}`) in TIPOS_ARQUIVO ? txt(f, `tipo_${id}`) : null, item_id: num(f, `item_${id}`) || null,
  })), u.nome, hoje());
  auditar(db, "arquivos_confirmados", { usuarioId: u.id, email: u.email, detalhe: `${plural(r.feitos, "arquivo")}, ${plural(r.guias, "guia")}` });
  voltar(ARQ, `${plural(r.feitos, "arquivo confirmado")}.${r.guias ? ` ${plural(r.guias, "guia")} ${r.guias === 1 ? "foi" : "foram"} para Obrigações › Guias, para conferir.` : ""}${r.problemas.length ? ` Erro, ficaram para conferir: ${r.problemas.join("; ")}` : ""}`.slice(0, 900));
}

/** Traz do site o que os clientes enviaram pelo Portal (e as demais respostas dos links). Só no clique. */
export async function buscarPortalAcao() {
  const u = await exigirPermissao("obrigacoes.editar");
  const { canalDoSite, buscarERegistrar } = await import("@/lib/links-publicos");
  const { hoje } = await import("@/lib/util");
  const db = getDb();
  const canal = canalDoSite(db);
  if (!canal) voltar(ARQ, "Erro: conecte o site em Integrações.");
  const antes = (db.prepare(`SELECT COUNT(*) AS n FROM arquivos_recebidos WHERE origem = 'portal'`).get() as { n: number }).n;
  let msg: string;
  try {
    const r = await buscarERegistrar(db, canal!, hoje());
    const depois = (db.prepare(`SELECT COUNT(*) AS n FROM arquivos_recebidos WHERE origem = 'portal'`).get() as { n: number }).n;
    msg = `${plural(depois - antes, "arquivo novo")} do Portal.${r.erros.length ? ` Não aplicados: ${r.erros.join("; ")}` : ""}`;
    const { auditar } = await import("@/lib/usuarios");
    auditar(db, "arquivos_buscados", { usuarioId: u.id, email: u.email, detalhe: `portal: ${depois - antes}` });
  } catch (e) { msg = `Erro: ${(e as Error).message}`; }
  voltar(ARQ, msg.slice(0, 900));
}
