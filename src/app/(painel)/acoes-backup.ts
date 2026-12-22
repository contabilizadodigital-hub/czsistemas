"use server";

import { plural } from "@/lib/util";
import fs from "node:fs";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { exigirPermissao } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  cancelarRestauracao, fazerBackup, gravarConfigBackup, lerConfigBackup, listarBackups, marcarTestado, prepararRestauracao, testarBackup,
} from "@/lib/backup";
import { auditar } from "@/lib/usuarios";

/**
 * Configurações › Backup. A senha do backup só entra (fica criptografada) e nunca volta para a tela.
 * Restaurar sempre guarda o estado atual antes e só troca os arquivos quando a Central abre de novo.
 */

const txt = (f: FormData, k: string, max = 400) => String(f.get(k) ?? "").trim().slice(0, max);

async function voltar(msg: string): Promise<never> {
  revalidatePath("/", "layout");
  redirect(`/configuracoes?msg=${encodeURIComponent(msg)}#backup`);
}

const tamanho = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export async function salvarBackupAcao(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const senha = String(f.get("senha") ?? "");
  if (senha && senha !== String(f.get("senha2") ?? "")) await voltar("Erro: as senhas do backup não conferem.");
  try {
    gravarConfigBackup(db, {
      ligado: f.get("ligado") === "1", hora: txt(f, "hora", 5) || "12:00", pasta: txt(f, "pasta"), pendrive: txt(f, "pendrive"),
      manter: Number(f.get("manter") || 30),
    }, senha || undefined);
  } catch (e) {
    await voltar(`Erro: ${(e as Error).message}`);
  }
  const c = lerConfigBackup(db);
  if (c.pasta) {
    try {
      fs.mkdirSync(c.pasta, { recursive: true });
      const teste = path.join(c.pasta, ".teste-central");
      fs.writeFileSync(teste, "ok"); fs.rmSync(teste);
    } catch (e) {
      await voltar(`Erro: não deu para gravar na pasta ${c.pasta} (${(e as Error).message}).`);
    }
  }
  auditar(db, "backup_config", { usuarioId: u.id, email: u.email, detalhe: `${c.ligado ? "ligado" : "desligado"} · ${c.hora} · manter ${c.manter}${senha ? " · senha trocada" : ""}` });
  await voltar(senha ? "Backup salvo. Anote a senha do backup em lugar seguro: sem ela o backup não abre." : "Backup salvo.");
}

export async function fazerBackupAgoraAcao() {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const r = fazerBackup(db, "manual");
  auditar(db, "backup_feito", { usuarioId: u.id, email: u.email, detalhe: r.ok ? path.basename(r.arquivo!) : r.erro });
  await voltar(r.ok ? `Backup feito: ${path.basename(r.arquivo!)} (${tamanho(r.tamanho!)}).${r.avisos.length ? ` ${r.avisos.join(" · ")}.` : ""}` : `Erro: ${r.erro}`);
}

function arquivoEscolhido(f: FormData): string {
  const outro = txt(f, "outro");
  const a = outro || txt(f, "arquivo");
  if (!a) throw new Error("Escolha o backup.");
  if (!a.toLowerCase().endsWith(".czbak")) throw new Error("O arquivo precisa ser um backup da Central (.czbak).");
  if (!fs.existsSync(a)) throw new Error(`Arquivo não encontrado: ${a}`);
  return a;
}

export async function testarBackupAcao(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  const c = lerConfigBackup(db);
  let arquivo: string;
  try {
    arquivo = f.get("arquivo") ? arquivoEscolhido(f) : listarBackups(c.pasta)[0]?.arquivo;
    if (!arquivo) throw new Error("Nenhum backup na pasta ainda.");
  } catch (e) {
    return voltar(`Erro: ${(e as Error).message}`);
  }
  const senha = txt(f, "senha") || c.senha;
  if (!senha) await voltar("Erro: informe a senha do backup.");
  const t = testarBackup(arquivo, senha!);
  if (t.ok) marcarTestado(db, arquivo);
  auditar(db, "backup_testado", { usuarioId: u.id, email: u.email, detalhe: `${path.basename(arquivo)}: ${t.ok ? "ok" : t.erro}` });
  await voltar(t.ok ? `Backup ${path.basename(arquivo)} conferido: abre com a senha, banco íntegro, ${plural(t.clientes ?? 0, "cliente")}, ${plural(t.itens ?? 0, "arquivo")}.` : `Erro no teste de ${path.basename(arquivo)}: ${t.erro}`);
}

export async function restaurarBackupAcao(f: FormData) {
  const u = await exigirPermissao("integracoes");
  const db = getDb();
  let arquivo: string;
  try { arquivo = arquivoEscolhido(f); } catch (e) { return voltar(`Erro: ${(e as Error).message}`); }
  const senha = String(f.get("senha") ?? "");
  if (!senha) await voltar("Erro: digite a senha do backup que vai restaurar.");
  const r = prepararRestauracao(db, arquivo, senha);
  auditar(db, "backup_restauracao", { usuarioId: u.id, email: u.email, detalhe: `${path.basename(arquivo)}: ${r.ok ? "preparada" : r.erro}` });
  await voltar(r.ok
    ? `Restauração preparada. O estado atual foi guardado em ${path.basename(r.seguranca!)}. Feche a Central e abra de novo para concluir.`
    : `Erro: ${r.erro}`);
}

export async function cancelarRestauracaoAcao() {
  const u = await exigirPermissao("integracoes");
  cancelarRestauracao();
  auditar(getDb(), "backup_restauracao", { usuarioId: u.id, email: u.email, detalhe: "cancelada" });
  await voltar("Restauração cancelada. Nada foi trocado.");
}
