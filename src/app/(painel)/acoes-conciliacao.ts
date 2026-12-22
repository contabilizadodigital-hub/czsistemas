"use server";

import { plural } from "@/lib/util";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { conciliar, desfazer, ignorar, importarExtrato, lancarComoDespesa } from "@/lib/conciliacao";

function voltar(caminho: string, msg: string): never {
  revalidatePath("/", "layout");
  redirect(`${caminho}${caminho.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}`);
}

/** Lê o arquivo em UTF-8; se não for, em Latin-1 (comum nos CSVs de banco). */
function decodificar(buf: ArrayBuffer): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { return new TextDecoder("latin1").decode(buf); }
}

export async function importarArquivoExtrato(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const arq = f.get("arquivo");
  if (!(arq instanceof File) || arq.size === 0) voltar("/conciliacao", "Escolha o arquivo do extrato (OFX ou CSV).");
  if (arq.size > 5 * 1024 * 1024) voltar("/conciliacao", "Arquivo grande demais (máximo 5 MB).");
  let msg: string;
  try {
    const r = importarExtrato(getDb(), arq.name, decodificar(await arq.arrayBuffer()), u.nome);
    msg = `${plural(r.lidos, "lançamento lido")} do ${r.formato.toUpperCase()}: ${plural(r.novos, "novo")}` + (r.repetidos ? `, ${r.repetidos} já importados antes.` : ".");
  } catch (e) {
    msg = `Não foi possível importar: ${(e as Error).message}`;
  }
  voltar("/conciliacao", msg);
}

/**
 * Um formulário só para a lista: "Dar baixa nas marcadas" concilia as linhas marcadas com o que foi escolhido
 * em cada uma; os botões da linha (ignorar, desfazer) mandam o id no próprio botão.
 */
export async function acaoConciliacao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const aba = String(f.get("aba") ?? "pendente");
  const destino = `/conciliacao${aba !== "pendente" ? `?aba=${aba}` : ""}`;
  if (f.get("ignorar")) { ignorar(db, Number(f.get("ignorar")), u.nome); voltar(destino, "Lançamento ignorado."); }
  if (f.get("restaurar")) { desfazer(db, Number(f.get("restaurar"))); voltar(destino, "Lançamento voltou para a lista de pendentes."); }
  if (f.get("desfazer")) { desfazer(db, Number(f.get("desfazer"))); voltar(destino, "Conciliação desfeita. Se a baixa tinha sido dada por ela, a conta voltou a ficar em aberto."); }

  let ok = 0, baixas = 0;
  const erros: string[] = [];
  for (const id of f.getAll("marcar").map(Number)) {
    const escolha = String(f.get(`alvo_${id}`) ?? "");
    const m = escolha.match(/^(fatura|despesa):(\d+)$/);
    if (!m) { erros.push(`lançamento ${id}: escolha a fatura ou despesa`); continue; }
    try {
      const r = conciliar(db, id, { tipo: m[1] as "fatura" | "despesa", id: Number(m[2]) }, u.nome);
      ok++; if (r.baixou) baixas++;
    } catch (e) { erros.push((e as Error).message); }
  }
  if (!ok && !erros.length) voltar(destino, "Marque ao menos um lançamento.");
  voltar(destino, `${plural(ok, "lançamento conciliado")}, ${plural(baixas, "baixa dada")}.${erros.length ? ` Não conciliados: ${erros.join("; ")}.` : ""}`);
}

/** "Lançar como despesa": cria a despesa já paga com a data e o valor do extrato e concilia o lançamento. */
export async function lancarDespesaExtrato(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const t = (k: string) => String(f.get(k) ?? "").trim();
  const tipo = t("tipo");
  const destino = `/conciliacao${tipo ? `?tipo=${tipo}` : ""}`;
  try {
    lancarComoDespesa(getDb(), Number(t("id")), {
      categoria: t("categoria"), descricao: t("descricao"), fornecedor: t("fornecedor") || null, sistemaId: t("sistema_id") ? Number(t("sistema_id")) : null,
    }, u.nome);
  } catch (e) { voltar(destino, `Não foi possível lançar: ${(e as Error).message}`); }
  voltar(destino, "Despesa lançada (já paga, com a data do extrato) e conciliada.");
}
