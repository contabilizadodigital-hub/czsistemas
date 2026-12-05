"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { auditar } from "@/lib/usuarios";
import { hoje, paraCentavos } from "@/lib/util";
import {
  aprovarOrcamento, criarOrcamento, desativarServico, dispensarOportunidade, marcarOnboarding, recusarOrcamento, salvarServico,
} from "@/lib/vendas";

/** Vendas: tudo no clique. Aprovar orçamento cria a fatura avulsa; nada é enviado ao cliente por aqui. */

const txt = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);
const seguro = (v: string, padrao: string) => (v.startsWith("/") && !v.startsWith("//") ? v : padrao);
const centavos = (v: string) => { try { return paraCentavos(v); } catch { return 0; } };

function voltar(caminho: string, msg: string): never {
  revalidatePath("/", "layout");
  const [base, ancora] = caminho.split("#");
  redirect(`${base}${base.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}${ancora ? `#${ancora}` : ""}`);
}

/* ---------------- serviços avulsos ---------------- */

const AVULSOS = "/oportunidades/avulsos";

export async function salvarServicoAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  try {
    salvarServico(db, { id: Number(txt(f, "id")) || null, nome: txt(f, "nome"), valor_centavos: centavos(txt(f, "valor")) });
    auditar(db, "servico_avulso", { usuarioId: u.id, email: u.email, detalhe: `preço: ${txt(f, "nome")} ${txt(f, "valor")}` });
  } catch (e) { voltar(`${AVULSOS}#precos`, `Erro: ${(e as Error).message}`); }
  voltar(`${AVULSOS}#precos`, "Tabela de preços atualizada.");
}

export async function desativarServicoAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  desativarServico(db, Number(txt(f, "id")));
  auditar(db, "servico_avulso", { usuarioId: u.id, email: u.email, detalhe: `tirado da tabela #${txt(f, "id")}` });
  voltar(`${AVULSOS}#precos`, "Serviço tirado da tabela.");
}

export async function criarOrcamentoAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  let id = 0;
  try {
    id = criarOrcamento(db, {
      cliente_id: Number(txt(f, "cliente_id")), servico_id: Number(txt(f, "servico_id")) || null, descricao: txt(f, "descricao", 120),
      valor_centavos: centavos(txt(f, "valor")), origem: (["central", "zapflow", "portal"].includes(txt(f, "origem")) ? txt(f, "origem") : "central") as "central",
      observacao: txt(f, "observacao", 300),
    }, u.nome);
    auditar(db, "orcamento", { usuarioId: u.id, email: u.email, detalhe: `criado #${id}` });
  } catch (e) { voltar(seguro(txt(f, "voltar", 300), AVULSOS), `Erro: ${(e as Error).message}`); }
  voltar(`${AVULSOS}?o=${id}`, "Orçamento criado. Mande para o cliente e, com o ok dele, aprove.");
}

export async function aprovarOrcamentoAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  const venc = txt(f, "vencimento") || hoje();
  try {
    const fid = aprovarOrcamento(db, Number(txt(f, "id")), venc, u.nome);
    auditar(db, "orcamento", { usuarioId: u.id, email: u.email, detalhe: `aprovado #${txt(f, "id")} → fatura ${fid}` });
  } catch (e) { voltar(AVULSOS, `Erro: ${(e as Error).message}`); }
  voltar(`/faturamento?competencia=${venc.slice(0, 7)}`, "Orçamento aprovado: fatura avulsa criada. A nota fiscal sai pelo menu ⋯ da fatura.");
}

export async function recusarOrcamentoAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.editar");
  const db = getDb();
  try { recusarOrcamento(db, Number(txt(f, "id")), u.nome); } catch (e) { voltar(AVULSOS, `Erro: ${(e as Error).message}`); }
  auditar(db, "orcamento", { usuarioId: u.id, email: u.email, detalhe: `recusado #${txt(f, "id")}` });
  voltar(AVULSOS, "Orçamento marcado como recusado.");
}

/* ---------------- oportunidades ---------------- */

export async function dispensarOportunidadeAcao(f: FormData) {
  const u = await exigirPermissao("financeiro.ver");
  const ate = dispensarOportunidade(getDb(), txt(f, "chave", 80), Number(txt(f, "meses")) || 3, hoje(), u.nome);
  voltar("/oportunidades/sugestoes", `Dispensada até ${ate.split("-").reverse().join("/")}.`);
}

/* ---------------- onboarding ---------------- */

export async function marcarOnboardingAcao(f: FormData) {
  const u = await exigirPermissao("cadastros.ver");
  marcarOnboarding(getDb(), Number(txt(f, "id")), txt(f, "feito") === "1", u.nome);
  revalidatePath("/", "layout");
  redirect(seguro(txt(f, "voltar", 300), "/clientes"));
}
