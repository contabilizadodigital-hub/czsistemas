"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cookieSeguro, exigirPermissao } from "@/lib/auth";
import { CORES_DESTAQUE, gravarConfig, lerConfig, limitar, novaChaveApi, PADRAO, type Cenario } from "@/lib/config";
import { getDb } from "@/lib/db";
import { sincronizarTodos } from "@/lib/sync-automatico";
import { auditar } from "@/lib/usuarios";

const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function voltar(secao: string, msg: string): Promise<never> {
  revalidatePath("/", "layout");
  redirect(`/configuracoes?msg=${encodeURIComponent(msg)}#${secao}`);
}

async function admin() {
  return exigirPermissao("integracoes"); // só administradores
}

export async function salvarEscritorio(f: FormData) {
  const u = await admin();
  const db = getDb();
  gravarConfig(db, "escritorio_nome", txt(f, "nome").slice(0, 60) || PADRAO.escritorio_nome);
  gravarConfig(db, "escritorio_subtitulo", txt(f, "subtitulo").slice(0, 60));
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "escritório" });
  await voltar("escritorio", "Dados do escritório salvos.");
}

export async function salvarAparencia(f: FormData) {
  const u = await admin();
  const db = getDb();
  const cor = txt(f, "cor");
  gravarConfig(db, "cor_destaque", cor in CORES_DESTAQUE ? cor : PADRAO.cor_destaque);
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "aparência" });
  await voltar("escritorio", "Cor de destaque salva.");
}

export async function salvarFinanceiro(f: FormData) {
  const u = await admin();
  const db = getDb();
  gravarConfig(db, "dia_vencimento_padrao", Math.round(limitar(f.get("dia"), 1, 28, 10)));
  const cats = [...new Set(txt(f, "categorias").split(/\r?\n/).map((c) => c.trim().slice(0, 40)).filter(Boolean))].slice(0, 40);
  gravarConfig(db, "categorias_despesa", cats.length ? cats : PADRAO.categorias_despesa);
  gravarConfig(db, "aliquota_imposto", limitar(String(f.get("aliquota") ?? "").replace(",", "."), 0, 40, PADRAO.aliquota_imposto));
  const horas: Record<string, number> = {};
  for (const r of ["mei", "sn", "lp", "lr", "pf"]) {
    const v = limitar(String(f.get(`horas_${r}`) ?? "").replace(",", ".") || "0", 0, 744, 0);
    if (v > 0) horas[r] = v;
  }
  gravarConfig(db, "horas_padrao_regime", horas);
  gravarConfig(db, "meta_lucro_mensal", Math.round(limitar(String(f.get("meta_lucro") ?? "").replace(/\./g, "").replace(",", "."), 0, 10_000_000, 0)));
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "financeiro" });
  await voltar("financeiro", "Configurações do financeiro salvas.");
}

export async function salvarCenarios(f: FormData) {
  const u = await admin();
  const db = getDb();
  const atual = lerConfig(db, "cenarios");
  const ler = (nome: keyof typeof atual): Cenario => ({
    crescimento: limitar(f.get(`${nome}_crescimento`), -20, 50, atual[nome].crescimento),
    churn: limitar(f.get(`${nome}_churn`), 0, 50, atual[nome].churn),
    inadimplencia: limitar(f.get(`${nome}_inadimplencia`), 0, 100, atual[nome].inadimplencia),
    reajusteDespesas: limitar(f.get(`${nome}_reajuste`), -10, 20, atual[nome].reajusteDespesas),
  });
  gravarConfig(db, "cenarios", { pessimista: ler("pessimista"), base: ler("base"), otimista: ler("otimista") });
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "cenários da projeção" });
  await voltar("projecao", "Cenários da projeção salvos.");
}

export async function restaurarCenarios() {
  const u = await admin();
  const db = getDb();
  gravarConfig(db, "cenarios", PADRAO.cenarios);
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "cenários restaurados" });
  await voltar("projecao", "Cenários voltaram ao padrão.");
}

export async function salvarSincronizacao(f: FormData) {
  const u = await admin();
  const db = getDb();
  gravarConfig(db, "sync_intervalo_min", Math.round(limitar(f.get("intervalo"), 0, 1440, 15)));
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "sincronização" });
  await voltar("sincronizacao", "Intervalo de sincronização salvo.");
}

export async function sincronizarTudoAgora() {
  await admin();
  await sincronizarTodos();
  await voltar("sincronizacao", "Sincronização de todos os sistemas concluída. Veja o resultado no diagnóstico.");
}

export async function salvarSeguranca(f: FormData) {
  const u = await admin();
  const db = getDb();
  gravarConfig(db, "sessao_horas", Math.round(limitar(f.get("sessao"), 1, 72, 12)));
  gravarConfig(db, "login_max_tentativas", Math.round(limitar(f.get("tentativas"), 3, 20, 8)));
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "segurança" });
  await voltar("seguranca", "Configurações de segurança salvas. A nova duração vale a partir do próximo login.");
}

export async function gerarChaveApi() {
  const u = await admin();
  const db = getDb();
  const chave = novaChaveApi();
  gravarConfig(db, "api_key_portal", chave);
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "nova chave da API do Portal" });
  // mostra a chave uma única vez, por 60s, sem colocar na URL
  (await cookies()).set("central_chave_api", chave, {
    httpOnly: true, sameSite: "strict", path: "/configuracoes", maxAge: 60, secure: await cookieSeguro(),
  });
  await voltar("api", "Nova chave gerada. A chave anterior parou de funcionar.");
}

export async function revogarChaveApi() {
  const u = await admin();
  const db = getDb();
  gravarConfig(db, "api_key_portal", null);
  auditar(db, "config_alterada", { usuarioId: u.id, email: u.email, detalhe: "chave da API do Portal revogada" });
  await voltar("api", "Chave revogada. A API do Portal fica fechada até gerar outra.");
}
