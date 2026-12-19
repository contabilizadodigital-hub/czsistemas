import { redirect } from "next/navigation";
import {
  autenticar, criarSessao, encerrarSegundaEtapa, iniciarSegundaEtapa, ipDaRequisicao, usuarioAtual, usuarioNaSegundaEtapa,
} from "@/lib/auth";
import { codigosRestantes, conferirSegundaEtapa, duasEtapasObrigatoria, redefinirComCodigo } from "@/lib/acesso";
import { getDb } from "@/lib/db";
import { lerConfig } from "@/lib/config";
import { destinoSeguro } from "@/lib/sso";
import { auditar, bloqueado, buscarPorId, contarUsuarios, criarUsuario, limparFalhas, registrarFalha } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

async function entrar(form: FormData) {
  "use server";
  const next = destinoSeguro(String(form.get("next") ?? "/"));
  const r = await autenticar(String(form.get("email") ?? ""), String(form.get("senha") ?? ""));
  if (!r.ok) redirect(`/login?erro=${encodeURIComponent(r.erro)}&next=${encodeURIComponent(next)}`);
  if (r.duasEtapas) {
    await iniciarSegundaEtapa(r.usuario);
    redirect(`/login?etapa=2&next=${encodeURIComponent(next)}`);
  }
  await criarSessao(r.usuario);
  // vai direto para onde precisa (um redirect a mais no meio deixa a navegação do Next em laço)
  redirect(r.usuario.trocar_senha ? "/conta?trocar=1" : duasEtapasObrigatoria(r.usuario.papel) ? "/conta?duas=1" : next);
}

/** Segunda etapa: código do aplicativo autenticador ou um código de recuperação. */
async function confirmarCodigo(form: FormData) {
  "use server";
  const next = destinoSeguro(String(form.get("next") ?? "/"));
  const u = await usuarioNaSegundaEtapa();
  if (!u) redirect(`/login?erro=${encodeURIComponent("O tempo para digitar o código acabou. Entre de novo.")}&next=${encodeURIComponent(next)}`);
  const db = getDb();
  const ip = await ipDaRequisicao();
  const chave = `2etapa|${u.id}`;
  const min = bloqueado(chave, 5);
  if (min) redirect(`/login?etapa=2&erro=${encodeURIComponent(`Muitas tentativas. Tente de novo em ${min} min.`)}&next=${encodeURIComponent(next)}`);
  const como = conferirSegundaEtapa(db, u.id, String(form.get("codigo") ?? ""));
  if (!como) {
    registrarFalha(chave);
    auditar(db, "login_2etapa_falhou", { usuarioId: u.id, email: u.email, ip });
    redirect(`/login?etapa=2&erro=${encodeURIComponent("Código incorreto.")}&next=${encodeURIComponent(next)}`);
  }
  limparFalhas(chave);
  await encerrarSegundaEtapa();
  auditar(db, "login", { usuarioId: u.id, email: u.email, ip, detalhe: como === "app" ? "com o aplicativo" : "com código de recuperação" });
  await criarSessao(u);
  if (como === "recuperacao") {
    const n = codigosRestantes(db, u.id);
    redirect(`/conta?msg=${encodeURIComponent(`Você entrou com um código de recuperação. Restam ${n}.${n <= 3 ? " Gere novos códigos." : ""}`)}`);
  }
  redirect(u.trocar_senha ? "/conta?trocar=1" : next);
}

/** Esqueci a senha: e-mail + código de recuperação + senha nova. */
async function recuperar(form: FormData) {
  "use server";
  const db = getDb();
  const ip = await ipDaRequisicao();
  const email = String(form.get("email") ?? "");
  const chave = `recuperar|${ip}`;
  const conta = `recuperar-conta|${email.trim().toLowerCase()}`; // o IP pode ser trocado; conta por e-mail também
  const volta = (erro: string) => redirect(`/login?esqueci=1&erro=${encodeURIComponent(erro)}`);
  const min = Math.max(bloqueado(chave, 5), bloqueado(conta, 10));
  if (min) volta(`Muitas tentativas. Tente de novo em ${min} min.`);
  const nova = String(form.get("nova") ?? "");
  if (nova !== String(form.get("nova2") ?? "")) volta("As senhas novas não conferem.");
  const r = redefinirComCodigo(db, email, String(form.get("codigo") ?? ""), nova, ip);
  if (!r.ok) { registrarFalha(chave); registrarFalha(conta); volta(r.erro); }
  limparFalhas(chave); limparFalhas(conta);
  redirect(`/login?ok=${encodeURIComponent("Senha trocada. Entre com a senha nova.")}`);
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
  redirect("/conta?duas=1");
}

type SP = Promise<{ erro?: string; next?: string; saiu?: string; etapa?: string; esqueci?: string; ok?: string }>;

export default async function Login({ searchParams }: { searchParams: SP }) {
  const { erro, next: nextBruto, saiu, etapa, esqueci, ok } = await searchParams;
  const next = destinoSeguro(nextBruto);
  if (await usuarioAtual()) redirect(next);
  const primeira = contarUsuarios(getDb()) === 0;
  const naEtapa2 = etapa === "2" && (await usuarioNaSegundaEtapa()) !== null;

  return (
    <div className="login">
      <div className="card">
        <div className="marca"><img src="/logo.png" alt="" />{lerConfig(getDb(), "escritorio_subtitulo") || "Central"}</div>
        <h1>{lerConfig(getDb(), "escritorio_nome")}</h1>
        <p className="sub">Portal · Sistema Contábil · Minhas Finanças</p>
        {erro && <div className="aviso erro">{erro}</div>}
        {saiu && !ok && <div className="aviso">Você saiu da Central e dos sistemas conectados.</div>}
        {ok && <div className="aviso">{ok}</div>}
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
        ) : naEtapa2 ? (
          <form action={confirmarCodigo}>
            <input type="hidden" name="next" value={next} />
            <div className="aviso">Digite o código de 6 números do aplicativo autenticador.</div>
            <label className="campo">Código<input name="codigo" required autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={12} /></label>
            <button type="submit">Entrar</button>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>Sem o celular? Digite um código de recuperação (ex.: ABCD-2345). <a href="/login">Voltar</a></p>
          </form>
        ) : esqueci ? (
          <form action={recuperar}>
            <div className="aviso">Use um dos códigos de recuperação que você guardou.</div>
            <label className="campo">E-mail<input type="email" name="email" required autoFocus autoComplete="username" /></label>
            <label className="campo">Código de recuperação<input name="codigo" required placeholder="ABCD-2345" autoComplete="off" /></label>
            <label className="campo">Senha nova (mín. 8, letras e números)<input type="password" name="nova" required minLength={8} autoComplete="new-password" /></label>
            <label className="campo">Repita a senha nova<input type="password" name="nova2" required minLength={8} autoComplete="new-password" /></label>
            <button type="submit">Trocar senha</button>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>Sem códigos? Outro administrador gera uma senha temporária em Usuários. Se você é o único, use o <strong>Redefinir-senha-admin</strong> no computador da Central. <a href="/login">Voltar</a></p>
          </form>
        ) : (
          <form action={entrar}>
            <input type="hidden" name="next" value={next} />
            <label className="campo">E-mail<input type="email" name="email" required autoFocus autoComplete="username" /></label>
            <label className="campo">Senha<input type="password" name="senha" required autoComplete="current-password" /></label>
            <button type="submit">Entrar</button>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}><a href="/login?esqueci=1">Esqueci a senha</a></p>
          </form>
        )}
      </div>
    </div>
  );
}
