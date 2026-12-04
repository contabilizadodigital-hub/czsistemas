"use server";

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
  voltar(`/documentos?mes=${mes}`, n ? `${n} documento(s) a pedir na lista do mês.` : "Nada novo: a lista deste mês já existe ou nenhum cliente tem documentos marcados (aba Clientes).");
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
  voltar(destino(f), `${n} documento(s) marcado(s) como recebido(s).`);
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
