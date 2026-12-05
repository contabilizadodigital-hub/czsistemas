"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { aplicarDescontoIndicacao, atualizarIndicacao, excluirIndicacao, registrarAgradecimento, registrarIndicacao, registrarPedidoIndicacao } from "@/lib/indicacoes";
import { brl, hoje, paraCentavos } from "@/lib/util";
import { transacao } from "@/lib/db";
import { auditar, pode } from "@/lib/usuarios";

const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const id = (f: FormData, k: string) => (txt(f, k) ? Number(txt(f, k)) : null);
function voltar(f: FormData, msg: string): never {
  revalidatePath("/", "layout");
  const v = txt(f, "voltar").startsWith("/") ? txt(f, "voltar") : "/relacionamento/indicacoes";
  const [base, ancora] = v.split("#");
  redirect(`${base}${base.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}${ancora ? `#${ancora}` : ""}`);
}

export async function novaIndicacao(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  // "c:12" = cliente; "outro" = parceiro de fora (nome no campo de texto)
  const ind = txt(f, "indicador");
  const alvo = txt(f, "indicado");
  try {
    registrarIndicacao(getDb(), {
      indicadorClienteId: ind.startsWith("c:") ? Number(ind.slice(2)) : null, indicadorNome: ind.startsWith("c:") ? null : txt(f, "indicador_nome").slice(0, 80),
      indicadoClienteId: alvo.startsWith("c:") ? Number(alvo.slice(2)) : null, indicadoNome: alvo.startsWith("c:") ? null : txt(f, "indicado_nome").slice(0, 80),
      indicadoTelefone: txt(f, "indicado_telefone").slice(0, 25) || null, data: /^\d{4}-\d{2}-\d{2}$/.test(txt(f, "data")) ? txt(f, "data") : hoje(),
      situacao: txt(f, "situacao") || "em_conversa", observacao: txt(f, "observacao").slice(0, 300) || null, usuario: u.nome,
    });
  } catch (e) { voltar(f, `Não foi possível registrar: ${(e as Error).message}`); }
  voltar(f, "Indicação registrada.");
}

export async function mudarIndicacao(f: FormData) {
  await exigirPermissao("cadastros.editar");
  if (txt(f, "acao") === "excluir") { excluirIndicacao(getDb(), Number(txt(f, "id"))); voltar(f, "Indicação excluída."); }
  atualizarIndicacao(getDb(), Number(txt(f, "id")), txt(f, "situacao"), id(f, "indicado_cliente_id"));
  voltar(f, "Indicação atualizada.");
}

export async function agradecerIndicador(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  const db = getDb();
  const chave = txt(f, "chave");
  let desconto = 0;
  try { desconto = txt(f, "desconto") ? paraCentavos(txt(f, "desconto")) : 0; } catch { voltar(f, "Valor do desconto inválido."); }
  let extra = "";
  try {
    transacao(db, () => {
      registrarAgradecimento(db, chave, txt(f, "forma"), txt(f, "observacao").slice(0, 300) || null, u.nome);
      if (desconto > 0) {
        if (txt(f, "forma") !== "desconto" || !chave.startsWith("c:")) throw new Error("Para lançar o desconto, escolha \"Desconto no honorário\".");
        if (!pode(u, "financeiro.editar")) throw new Error("Você não tem permissão para mudar faturas.");
        const r = aplicarDescontoIndicacao(db, Number(chave.slice(2)), desconto, hoje());
        auditar(db, "desconto_indicacao", { usuarioId: u.id, email: u.email, detalhe: `fatura ${r.faturaId}: −${brl(desconto)}` });
        extra = ` Desconto de ${brl(desconto)} lançado: a fatura ficou em ${brl(r.novoValor)}.`;
      }
    });
  } catch (e) { voltar(f, (e as Error).message); }
  voltar(f, `Agradecimento registrado.${extra}`);
}

export async function pedirIndicacao(f: FormData) {
  const u = await exigirPermissao("cadastros.editar");
  registrarPedidoIndicacao(getDb(), Number(txt(f, "cliente_id")), u.nome);
  voltar(f, "Pedido registrado: o cliente sai desta lista por 6 meses.");
}
