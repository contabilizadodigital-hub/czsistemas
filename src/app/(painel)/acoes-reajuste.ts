"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { gravarConfig, limitar, lerConfig, MODELO_REAJUSTE } from "@/lib/config";
import { adiarReajuste, aplicarReajuste, cancelarAdiamento, desfazerReajuste, registrarAviso } from "@/lib/reajuste";
import { brl, nomeMes, paraCentavos, plural } from "@/lib/util";
import { atualizarIndices } from "@/lib/indices-bcb";
import { auditar } from "@/lib/usuarios";

const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

function voltar(caminho: string, msg?: string): never {
  revalidatePath("/", "layout");
  redirect(msg ? `${caminho}${caminho.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}` : caminho);
}
const destino = (f: FormData) => (txt(f, "voltar").startsWith("/analises/reajuste") ? txt(f, "voltar") : "/analises/reajuste");
const valor = (f: FormData) => { try { return paraCentavos(txt(f, "valor")); } catch { return 0; } };

export async function aplicarReajusteAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  let msg: string;
  try {
    const r = aplicarReajuste(db, Number(txt(f, "assinatura_id")), valor(f), txt(f, "aplicar_em"), lerConfig(db, "indice_reajuste_nome"), u.nome);
    msg = r.alterouValor
      ? `Reajuste aplicado: ${brl(valor(f))} a partir de ${nomeMes(txt(f, "aplicar_em"))}.${r.faturas ? ` ${plural(r.faturas, "fatura pendente")} já gerada(s) atualizada(s).` : ""}`
      : "Reajuste registrado. Lembre de mudar o valor no admin do site (a assinatura vem de lá).";
  } catch (e) {
    voltar(destino(f), `Não foi possível aplicar: ${(e as Error).message}`);
  }
  voltar("/analises/reajuste", msg);
}

export async function desfazerReajusteAcao(f: FormData) {
  await exigirPermissao("financeiro.editar");
  desfazerReajuste(getDb(), Number(txt(f, "id")));
  voltar("/analises/reajuste?ver=historico", "Reajuste desfeito: o valor anterior voltou.");
}

export async function registrarAvisoReajuste(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  registrarAviso(getDb(), Number(txt(f, "assinatura_id")), valor(f) || null, u.nome);
  voltar(destino(f), "Aviso registrado.");
}

export async function adiarReajusteAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  try { adiarReajuste(getDb(), Number(txt(f, "assinatura_id")), txt(f, "ate"), txt(f, "motivo").slice(0, 200) || null, u.nome); }
  catch (e) { voltar(destino(f), (e as Error).message); }
  voltar("/analises/reajuste", "Reajuste adiado.");
}

export async function cancelarAdiamentoAcao(f: FormData) {
  await exigirPermissao("financeiro.editar");
  cancelarAdiamento(getDb(), Number(txt(f, "assinatura_id")));
  voltar("/analises/reajuste?ver=adiados", "Adiamento retirado: voltou para a lista.");
}

export async function salvarConfigReajuste(f: FormData) {
  await exigirPermissao("financeiro.editar");
  const db = getDb();
  gravarConfig(db, "indice_reajuste_nome", txt(f, "indice_nome").slice(0, 20) || "IPCA");
  gravarConfig(db, "indice_reajuste_pct", limitar(txt(f, "indice_pct").replace(",", ".") || "0", -20, 100, 0));
  if (f.has("modelo")) gravarConfig(db, "reajuste_modelo", txt(f, "modelo").slice(0, 1500) || MODELO_REAJUSTE);
  voltar(destino(f), "Índice e mensagem salvos.");
}

/** Consulta o Banco Central (SGS) só no clique. Se falhar, o valor anterior continua. */
export async function atualizarIndicesAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const r = await atualizarIndices(db);
  const pct = (n: number) => `${n.toLocaleString("pt-BR")}%`;
  if (!r.ok) voltar(destino(f), `Erro: não consegui consultar o Banco Central (${r.erro}). ${r.anterior ? "Continua valendo a consulta anterior." : "Informe o percentual à mão."}`);
  auditar(db, "indices_bcb", { usuarioId: u.id, email: u.email, detalhe: Object.entries(r.dados.indices).map(([n, i]) => `${n} ${i.pct}%`).join(", ") });
  const ate = nomeMes(Object.values(r.dados.indices)[0].ate);
  voltar(destino(f), r.aplicado
    ? `Banco Central: ${lerConfig(db, "indice_reajuste_nome")} acumulado em 12 meses até ${ate} = ${pct(r.aplicado.pct)}. Já está no cálculo; pode editar à mão.`
    : `Banco Central consultado (até ${ate}). O índice escolhido não é IPCA, INPC nem IGP-M: o percentual continua o que você digitou.`);
}
