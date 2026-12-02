import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Icone } from "@/components/icones";
import { encerrarSessao, exigirLogin, usuarioAtual } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { CORES_DESTAQUE, lerConfig } from "@/lib/config";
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
  const db = getDb();
  const atual = (await headers()).get("x-central-pathname") ?? "/";
  const ativo = (href: string) => (href === "/" ? atual === "/" : atual === href || atual.startsWith(href + "/"));
  const Item = ({ href, icone, rotulo }: { href: string; icone: string; rotulo: string }) => (
    <Link href={href} className={ativo(href) ? "ativo" : undefined} aria-current={ativo(href) ? "page" : undefined}>
      <Icone n={icone} /><span>{rotulo}</span>
    </Link>
  );
  const cor = CORES_DESTAQUE[lerConfig(db, "cor_destaque")] ?? CORES_DESTAQUE.verde;
  return (
    <div className="app" style={{ "--primary": cor.cor, "--primary-weak": cor.fraca } as React.CSSProperties}>
      <nav className="side" aria-label="Menu">
        <Link href="/" className="brand" title={`${lerConfig(db, "escritorio_nome")} · ${lerConfig(db, "escritorio_subtitulo")}`}
              aria-label={lerConfig(db, "escritorio_nome")}>{(lerConfig(db, "escritorio_nome").trim()[0] ?? "C").toUpperCase()}</Link>
        <Item href="/" icone="painel" rotulo={pode(u, "financeiro.ver") ? "Visão geral" : "Início"} />
        {pode(u, "financeiro.ver") && <>
          <Item href="/faturamento" icone="faturamento" rotulo="Faturamento" />
          <Item href="/despesas" icone="despesas" rotulo="Despesas" />
          <Item href="/projecao" icone="projecao" rotulo="Projeção" />
          <Item href="/rentabilidade" icone="rentabilidade" rotulo="Rentabilidade" />
        </>}
        {pode(u, "cadastros.ver") && <Item href="/clientes" icone="clientes" rotulo="Clientes" />}
        {pode(u, "integracoes") && <Item href="/configuracoes" icone="config" rotulo="Configurações" />}
        {sistemas.length > 0 && <div className="sep" aria-hidden="true" />}
        {sistemas.map((s) => (
          <a key={s.slug} href={s.link} target="_blank" rel="noopener noreferrer" title={`Abrir ${s.nome}`}>
            <span className="ico-sis" style={{ borderColor: s.cor, color: s.cor }}><Icone n="externo" size={16} /></span>
            <span>{s.nome.split(" (")[0].replace(/^Sistema /, "")}</span>
          </a>
        ))}
        <div className="espaco" />
        {zap && <>
          <div className="sep" aria-hidden="true" />
          <Item href="/zapflow" icone="zap" rotulo="ZapFlow" />
          {abrirZap && <a href={abrirZap} target="_blank" rel="noopener noreferrer" title="Abrir o ZapFlow"><Icone n="externo" /><span>Abrir ZapFlow</span></a>}
        </>}
        <div className="usuario">
          <Link href="/conta" className={ativo("/conta") ? "ativo" : undefined} title={`${u.nome} · ${PAPEIS[u.papel].nome}`}>
            <Icone n="usuario" /><span>{u.nome.split(" ")[0]}</span>
          </Link>
          <form action={sair}><button type="submit" title="Sair"><Icone n="sair" /><span>Sair</span></button></form>
        </div>
      </nav>
      <main>{children}</main>
    </div>
  );
}
