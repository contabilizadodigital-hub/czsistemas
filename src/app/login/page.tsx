import { redirect } from "next/navigation";
import { autenticar, criarSessao, ipDaRequisicao, usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { lerConfig } from "@/lib/config";
import { destinoSeguro } from "@/lib/sso";
import { auditar, buscarPorId, contarUsuarios, criarUsuario } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

async function entrar(form: FormData) {
  "use server";
  const next = destinoSeguro(String(form.get("next") ?? "/"));
  const r = await autenticar(String(form.get("email") ?? ""), String(form.get("senha") ?? ""));
  if (!r.ok) redirect(`/login?erro=${encodeURIComponent(r.erro)}&next=${encodeURIComponent(next)}`);
  await criarSessao(r.usuario);
  redirect(r.usuario.trocar_senha ? "/conta?trocar=1" : next);
}

/** Primeira instalação: cria a conta administradora (só funciona enquanto não houver nenhum usuário). */
async function criarPrimeiraConta(form: FormData) {
  "use server";
  const db = getDb();
  if (contarUsuarios(db) > 0) redirect("/login");
  let id: number;
  try {
    if (form.get("senha") !== form.get("senha2")) throw new Error("As senhas não conferem.");
    id = criarUsuario(db, {
      nome: String(form.get("nome") ?? ""), email: String(form.get("email") ?? ""),
      senha: String(form.get("senha") ?? ""), papel: "admin",
    });
  } catch (e) {
    redirect(`/login?erro=${encodeURIComponent((e as Error).message)}`);
  }
  auditar(db, "primeira_conta", { usuarioId: id, email: String(form.get("email")), ip: await ipDaRequisicao() });
  await criarSessao(buscarPorId(db, id)!);
  redirect("/");
}

type SP = Promise<{ erro?: string; next?: string; saiu?: string }>;

export default async function Login({ searchParams }: { searchParams: SP }) {
  const { erro, next: nextBruto, saiu } = await searchParams;
  const next = destinoSeguro(nextBruto);
  if (await usuarioAtual()) redirect(next);
  const primeira = contarUsuarios(getDb()) === 0;

  return (
    <div className="login">
      <div className="card">
        <div className="marca"><img src="/logo.png" alt="" />{lerConfig(getDb(), "escritorio_subtitulo") || "Central"}</div>
        <h1>{lerConfig(getDb(), "escritorio_nome")}</h1>
        <p className="sub">Portal · Sistema Contábil · Minhas Finanças</p>
        {erro && <div className="aviso erro">{erro}</div>}
        {saiu && <div className="aviso">Você saiu da Central e dos sistemas conectados.</div>}
        {next.startsWith("/sso/") && !erro && <div className="aviso">Entre para abrir o sistema.</div>}
        {primeira ? (
          <form action={criarPrimeiraConta}>
            <div className="aviso">Primeiro acesso: crie a conta do administrador do escritório.</div>
            <label className="campo">Seu nome<input name="nome" required autoFocus /></label>
            <label className="campo">E-mail<input type="email" name="email" required autoComplete="username" /></label>
            <label className="campo">Senha (mín. 8, letras e números)<input type="password" name="senha" required minLength={8} autoComplete="new-password" /></label>
            <label className="campo">Repita a senha<input type="password" name="senha2" required minLength={8} autoComplete="new-password" /></label>
            <button type="submit">Criar conta e entrar</button>
          </form>
        ) : (
          <form action={entrar}>
            <input type="hidden" name="next" value={next} />
            <label className="campo">E-mail<input type="email" name="email" required autoFocus autoComplete="username" /></label>
            <label className="campo">Senha<input type="password" name="senha" required autoComplete="current-password" /></label>
            <button type="submit">Entrar</button>
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>Esqueceu a senha? Peça a um administrador para gerar uma nova.</p>
          </form>
        )}
      </div>
    </div>
  );
}
