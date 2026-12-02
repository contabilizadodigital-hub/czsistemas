import { redirect } from "next/navigation";
import { criarSessao, logado, senhaCorreta } from "@/lib/auth";

async function entrar(form: FormData) {
  "use server";
  if (!senhaCorreta(String(form.get("senha") ?? ""))) redirect("/login?erro=1");
  await criarSessao();
  redirect("/");
}

export default async function Login({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  if (await logado()) redirect("/");
  const { erro } = await searchParams;
  return (
    <div className="login">
      <div className="card">
        <h1>Central do Escritório</h1>
        <p className="sub">Portal · Contábil · Minhas Finanças · ZapFlow</p>
        {erro && <div className="aviso erro">Senha incorreta.</div>}
        <form action={entrar}>
          <label className="campo">Senha
            <input type="password" name="senha" autoFocus required />
          </label>
          <button type="submit">Entrar</button>
        </form>
      </div>
    </div>
  );
}
