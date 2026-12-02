import Link from "next/link";
import { redirect } from "next/navigation";
import { encerrarSessao, exigirLogin, usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { linkAbrir, sairDosSistemas } from "@/lib/sso";
import { auditar, PAPEIS, pode, podeAbrir } from "@/lib/usuarios";

export const dynamic = "force-dynamic";

async function sair() {
  "use server";
  const u = await usuarioAtual();
  if (u) {
    const db = getDb();
    await sairDosSistemas(db, u);
    auditar(db, "logout", { usuarioId: u.id, email: u.email });
  }
  await encerrarSessao();
  redirect("/login?saiu=1");
}

export default async function Painel({ children }: { children: React.ReactNode }) {
  const u = await exigirLogin();
  const sistemas = (getDb().prepare(`SELECT slug, nome, cor, app_url, sso FROM sistemas WHERE app_url IS NOT NULL AND app_url != '' ORDER BY id`)
    .all() as { slug: string; nome: string; cor: string; app_url: string; sso: number }[])
    .filter((s) => podeAbrir(u, s.slug))
    .map((s) => ({ ...s, link: linkAbrir(s)! }));
  return (
    <div className="app">
      <nav className="side">
        <div className="brand">Central do Escritório<small>CZ Sistemas</small></div>
        <Link href="/">{pode(u, "financeiro.ver") ? "Visão geral" : "Início"}</Link>
        {pode(u, "financeiro.ver") && <>
          <div className="grupo">Financeiro</div>
          <Link href="/faturamento">Faturamento</Link>
          <Link href="/despesas">Despesas</Link>
          <Link href="/projecao">Projeção</Link>
        </>}
        {(pode(u, "cadastros.ver") || pode(u, "sistemas")) && <div className="grupo">Cadastros</div>}
        {pode(u, "cadastros.ver") && <Link href="/clientes">Clientes e assinaturas</Link>}
        {pode(u, "sistemas") && <Link href="/sistemas">Sistemas</Link>}
        {(pode(u, "integracoes") || pode(u, "usuarios")) && <div className="grupo">Administração</div>}
        {pode(u, "integracoes") && <Link href="/integracoes">Integrações</Link>}
        {pode(u, "usuarios") && <Link href="/usuarios">Usuários e acessos</Link>}
        {sistemas.length > 0 && <div className="grupo">Abrir sistemas</div>}
        {sistemas.map((s) => (
          <a key={s.slug} href={s.link} target="_blank" rel="noopener noreferrer">
            <span className="dot" style={{ background: s.cor }} />{s.nome.split(" (")[0]} ↗
          </a>
        ))}
        <div className="usuario">
          <Link href="/conta">{u.nome}<small>{PAPEIS[u.papel].nome}</small></Link>
          <form action={sair}><button type="submit">Sair</button></form>
        </div>
      </nav>
      <main>{children}</main>
    </div>
  );
}
