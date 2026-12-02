"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cookieSeguro, criarSessao, encerrarSessao, exigirPermissao, ipDaRequisicao, usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { sairDosSistemas } from "@/lib/sso";
import {
  auditar, buscarPorEmail, buscarPorId, conferirSenha, criarUsuario, garantirOutroAdmin, hashSenha,
  PAPEIS, senhaTemporaria, validarSenha, type Papel,
} from "@/lib/usuarios";

const txt = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Mostra a senha temporária uma única vez, por 60s, sem colocá-la na URL. */
async function mostrarSenha(id: number, senha: string) {
  (await cookies()).set("central_senha_temp", JSON.stringify({ id, senha }), {
    httpOnly: true, sameSite: "strict", path: "/usuarios", maxAge: 60, secure: await cookieSeguro(),
  });
}

function voltar(caminho: string, msg: string): never {
  revalidatePath("/", "layout");
  redirect(`${caminho}${caminho.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg)}`);
}

function papelDe(f: FormData): Papel {
  const p = txt(f, "papel");
  if (!(p in PAPEIS)) throw new Error("Papel inválido.");
  return p as Papel;
}

/** Sistemas marcados; "todos" marcado (ou nenhum) = sem restrição. */
function sistemasDe(f: FormData): string[] | null {
  if (f.get("todos_sistemas") === "1") return null;
  const l = f.getAll("sistemas").map(String).filter(Boolean);
  return l.length ? l : [];
}

/* ------------------------- Minha conta ------------------------- */

export async function trocarMinhaSenha(f: FormData) {
  const u = await usuarioAtual();
  if (!u) redirect("/login");
  const db = getDb();
  const completo = buscarPorEmail(db, u.email)!;
  if (!conferirSenha(txt(f, "atual"), completo.senha_hash)) voltar("/conta", "Erro: senha atual incorreta.");
  const nova = String(f.get("nova") ?? "");
  if (nova !== String(f.get("nova2") ?? "")) voltar("/conta", "Erro: as senhas novas não conferem.");
  const erro = validarSenha(nova);
  if (erro) voltar("/conta", `Erro: ${erro}`);
  db.prepare(`UPDATE usuarios SET senha_hash = ?, trocar_senha = 0, sessao_versao = sessao_versao + 1 WHERE id = ?`)
    .run(hashSenha(nova), u.id);
  auditar(db, "senha_trocada", { usuarioId: u.id, email: u.email, ip: await ipDaRequisicao() });
  await criarSessao(buscarPorId(db, u.id)!); // mantém esta sessão, derruba as outras
  voltar("/conta", "Senha alterada. As outras sessões foram encerradas.");
}

export async function encerrarOutrasSessoes() {
  const u = await usuarioAtual();
  if (!u) redirect("/login");
  const db = getDb();
  db.prepare(`UPDATE usuarios SET sessao_versao = sessao_versao + 1 WHERE id = ?`).run(u.id);
  await sairDosSistemas(db, u);
  auditar(db, "sessoes_encerradas", { usuarioId: u.id, email: u.email });
  await criarSessao(buscarPorId(db, u.id)!);
  voltar("/conta", "Sessões em outros dispositivos e nos sistemas conectados foram encerradas.");
}

/* --------------------------- Usuários --------------------------- */

export async function novoUsuario(f: FormData) {
  const admin = await exigirPermissao("usuarios");
  const db = getDb();
  const senha = senhaTemporaria();
  let id: number;
  try {
    id = criarUsuario(db, {
      nome: txt(f, "nome"), email: txt(f, "email"), senha, papel: papelDe(f),
      sistemas: sistemasDe(f), trocarSenha: true,
    });
  } catch (e) {
    voltar("/usuarios", `Erro: ${(e as Error).message}`);
  }
  auditar(db, "usuario_criado", { usuarioId: admin.id, email: admin.email, detalhe: `${txt(f, "email")} (${txt(f, "papel")})` });
  await mostrarSenha(id, senha);
  revalidatePath("/usuarios");
  redirect(`/usuarios?id=${id}`);
}

export async function salvarUsuario(f: FormData) {
  const admin = await exigirPermissao("usuarios");
  const db = getDb();
  const id = Number(f.get("id"));
  const alvo = buscarPorId(db, id);
  if (!alvo) voltar("/usuarios", "Erro: usuário não encontrado.");
  const papel = papelDe(f);
  const ativo = f.get("ativo") === "1" ? 1 : 0;
  try {
    if (alvo.papel === "admin" && (papel !== "admin" || !ativo)) garantirOutroAdmin(db, id);
  } catch (e) {
    voltar(`/usuarios?id=${id}`, `Erro: ${(e as Error).message}`);
  }
  const sistemas = sistemasDe(f);
  const mudouAcesso = alvo.papel !== papel || alvo.ativo !== ativo || alvo.sistemas !== (sistemas ? JSON.stringify(sistemas) : null);
  db.prepare(`UPDATE usuarios SET nome = ?, papel = ?, ativo = ?, sistemas = ?,
              sessao_versao = sessao_versao + ? WHERE id = ?`)
    .run(txt(f, "nome") || alvo.nome, papel, ativo, sistemas ? JSON.stringify(sistemas) : null, !ativo && alvo.ativo ? 1 : 0, id);
  if (!ativo && alvo.ativo) await sairDosSistemas(db, alvo);
  if (mudouAcesso) auditar(db, "usuario_alterado", { usuarioId: admin.id, email: admin.email, detalhe: `${alvo.email}: ${papel}${ativo ? "" : ", desativado"}` });
  voltar(`/usuarios?id=${id}`, "Usuário atualizado.");
}

export async function gerarNovaSenha(f: FormData) {
  const admin = await exigirPermissao("usuarios");
  const db = getDb();
  const id = Number(f.get("id"));
  const alvo = buscarPorId(db, id);
  if (!alvo) voltar("/usuarios", "Erro: usuário não encontrado.");
  const senha = senhaTemporaria();
  db.prepare(`UPDATE usuarios SET senha_hash = ?, trocar_senha = 1, sessao_versao = sessao_versao + 1 WHERE id = ?`)
    .run(hashSenha(senha), id);
  await sairDosSistemas(db, alvo);
  auditar(db, "senha_redefinida", { usuarioId: admin.id, email: admin.email, detalhe: alvo.email });
  if (id === admin.id) {
    await encerrarSessao();
    redirect(`/login?erro=${encodeURIComponent(`Sua nova senha temporária: ${senha}`)}`);
  }
  await mostrarSenha(id, senha);
  revalidatePath("/usuarios");
  redirect(`/usuarios?id=${id}`);
}
