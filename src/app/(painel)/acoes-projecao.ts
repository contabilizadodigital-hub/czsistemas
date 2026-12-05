"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { auditar } from "@/lib/usuarios";
import { brl, paraCentavos } from "@/lib/util";

/** Lançamentos anuais/sazonais da Projeção (receitas e despesas que caem num mês certo do ano). Só no clique. */

const txt = (f: FormData, k: string, max = 120) => String(f.get(k) ?? "").trim().slice(0, max);

function voltar(msg: string): never {
  revalidatePath("/", "layout");
  redirect(`/analises/projecao?msg=${encodeURIComponent(msg)}#anuais`);
}

export async function salvarLancamentoAnual(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const tipo = txt(f, "tipo") === "receita" ? "receita" : "despesa";
  const descricao = txt(f, "descricao", 80);
  const mes = Math.round(Number(txt(f, "mes")));
  let valor = 0;
  try { valor = paraCentavos(txt(f, "valor")); } catch { valor = 0; }
  if (!descricao) voltar("Informe a descrição.");
  if (!(mes >= 1 && mes <= 12)) voltar("Escolha o mês.");
  if (valor <= 0) voltar("Informe um valor maior que zero.");
  const db = getDb();
  db.prepare(`INSERT INTO lancamentos_anuais (tipo, descricao, categoria, mes, valor_centavos, criado_por) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(tipo, descricao, tipo === "despesa" ? txt(f, "categoria", 40) || null : null, mes, valor, u.nome);
  auditar(db, "lancamento_anual", { usuarioId: u.id, email: u.email, detalhe: `${tipo} anual: ${descricao} (${brl(valor)}, mês ${mes})` });
  voltar(`${tipo === "receita" ? "Receita" : "Despesa"} anual incluída na projeção.`);
}

export async function removerLancamentoAnual(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const id = Number(f.get("id"));
  const r = db.prepare(`SELECT descricao FROM lancamentos_anuais WHERE id = ?`).get(id) as { descricao: string } | undefined;
  if (!r) voltar("Lançamento não encontrado.");
  db.prepare(`DELETE FROM lancamentos_anuais WHERE id = ?`).run(id);
  auditar(db, "lancamento_anual", { usuarioId: u.id, email: u.email, detalhe: `removido: ${r.descricao}` });
  voltar("Lançamento anual removido da projeção.");
}
