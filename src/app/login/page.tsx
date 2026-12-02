import { redirect } from "next/navigation";
import { criarSessao, logado, senhaCorreta } from "@/lib/auth";
import { destinoSeguro } from "@/lib/sso";

async function entrar(form: FormData) {
  "use server";
  const next = destinoSeguro(String(form.get("next") ?? "/"));
  if (!senhaCorreta(String(form.get("senha") ?? ""))) redirect(`/login?erro=1&next=${encodeURIComponent(next)}`);
  await criarSessao();
  redirect(next);
}

export default async function Login({ searchParams }: { searchParams: Promise<{ erro?: string; next?: string; saiu?: string }> }) {
  const { erro, next: nextBruto, saiu } = await searchParams;
  const next = destinoSeguro(nextBruto);
  if (await logado()) redirect(next);
  return (
    <div className="login">
      <div className="card">
        <h1>Central do Escritório</h1>
        <p className="sub">Um login para o escritório inteiro: Portal · Contábil · Minhas Finanças · ZapFlow</p>
        {erro && <div className="aviso erro">Senha incorreta.</div>}
        {saiu && <div className="aviso">Você saiu da Central e dos sistemas conectados.</div>}
        {next.startsWith("/sso/") && !erro && <div className="aviso">Entre para abrir o sistema.</div>}
        <form action={entrar}>
          <input type="hidden" name="next" value={next} />
          <label className="campo">Senha
            <input type="password" name="senha" autoFocus required />
          </label>
          <button type="submit">Entrar</button>
        </form>
      </div>
    </div>
  );
}
