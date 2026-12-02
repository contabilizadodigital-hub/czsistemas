import Link from "next/link";
import { redirect } from "next/navigation";
import { encerrarSessao, exigirLogin, usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { lerConfig } from "@/lib/config";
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
  const todos = (getDb().prepare(`SELECT slug, nome, cor, app_url, sso, sso_endpoint, area FROM sistemas ORDER BY id`)
    .all() as { slug: string; nome: string; cor: string; app_url: string | null; sso: number; sso_endpoint: string | null; area: string }[])
    .filter((s) => podeAbrir(u, s.slug));
  // escritório: atalhos para abrir os sistemas; ZapFlow: seção própria no pé do menu
  const sistemas = todos.filter((s) => s.area === "escritorio" && s.app_url).map((s) => ({ ...s, link: linkAbrir(s)! }));
  const zap = todos.find((s) => s.area === "zapflow");
  const abrirZap = zap?.app_url ? linkAbrir(zap) : null;
  return (
    <div className="app">
      <nav className="side">
        <div className="brand">{lerConfig(getDb(), "escritorio_nome")}<small>{lerConfig(getDb(), "escritorio_subtitulo")}</small></div>
        <Link href="/">{pode(u, "financeiro.ver") ? "Visão geral" : "Início"}</Link>
        {pode(u, "financeiro.ver") && <>
          <div className="grupo">Financeiro</div>
          <Link href="/faturamento">Faturamento</Link>
          <Link href="/despesas">Despesas</Link>
          <Link href="/projecao">Projeção</Link>
          <Link href="/rentabilidade">Rentabilidade</Link>
        </>}
        {pode(u, "cadastros.ver") && <>
          <div className="grupo">Cadastros</div>
          <Link href="/clientes">Clientes e assinaturas</Link>
        </>}
        {pode(u, "integracoes") && <>
          <div className="grupo">Administração</div>
          <Link href="/configuracoes">Configurações</Link>
        </>}
        {sistemas.length > 0 && <div className="grupo">Abrir sistemas</div>}
        {sistemas.map((s) => (
          <a key={s.slug} href={s.link} target="_blank" rel="noopener noreferrer">
            <span className="dot" style={{ background: s.cor }} />{s.nome.split(" (")[0]} ↗
          </a>
        ))}
        {zap && <>
          <div className="grupo zap">ZapFlow</div>
          <Link href="/zapflow"><span className="dot" style={{ background: zap.cor }} />Dashboard ZapFlow</Link>
          {abrirZap && <a href={abrirZap} target="_blank" rel="noopener noreferrer">Abrir ZapFlow ↗</a>}
        </>}
        <div className="usuario">
          <Link href="/conta">{u.nome}<small>{PAPEIS[u.papel].nome}</small></Link>
          <form action={sair}><button type="submit">Sair</button></form>
        </div>
      </nav>
      <main>{children}</main>
    </div>
  );
}
