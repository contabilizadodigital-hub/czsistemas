import Link from "next/link";
import { redirect } from "next/navigation";
import { Icone } from "@/components/icones";
import { ItemMenu } from "@/components/menu";
import { MenuUsuario } from "@/components/acoes";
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

/** Painel de crescimento do site (public_html/painel/): mesmo domínio do Portal. */
function urlPainelCrescimento(sis: { slug: string; app_url: string | null }[]): string | null {
  const portal = sis.find((s) => s.slug === "portal");
  if (!portal?.app_url) return null;
  try { return new URL("/painel/", portal.app_url).toString(); } catch { return null; }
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
  const painelCrescimento = urlPainelCrescimento(todos);
  const db = getDb();
  const cor = CORES_DESTAQUE[lerConfig(db, "cor_destaque")] ?? CORES_DESTAQUE.roxo;
  const nome = lerConfig(db, "escritorio_nome");
  return (
    <div className="app" style={{ "--primary": cor.cor, "--primary-2": cor.clara, "--primary-weak": cor.fraca } as React.CSSProperties}>
      <header className="topbar">
        <Link href="/" className="t-logo"><img src="/logo.png" alt="" />{nome}</Link>
        <div className="t-sep" />
        <span className="t-info">{lerConfig(db, "escritorio_subtitulo")}</span>
        <div className="t-right">
          {sistemas.map((s) => (
            <a key={s.slug} className="t-btn" href={s.link} target="_blank" rel="noopener noreferrer" title={`Abrir ${s.nome} (já logado)`}>
              <span className="dot" style={{ background: s.cor }} />{s.nome.split(" (")[0]} ↗
            </a>
          ))}
        </div>
        {/* fora do .t-right (que rola na horizontal) para o menu não ser cortado */}
        <MenuUsuario nome={u.nome} papel={PAPEIS[u.papel].nome} sair={sair} links={[
          { href: "/conta", rotulo: "Minha conta" },
          ...(pode(u, "usuarios") ? [{ href: "/usuarios", rotulo: "Usuários e acessos" }] : []),
        ]} />
      </header>
      <nav className="side" aria-label="Menu">
        <ItemMenu href="/" icone="painel" rotulo={pode(u, "financeiro.ver") ? "Dashboard" : "Início"} />
        {pode(u, "obrigacoes.ver") && <>
          <div className="sb-section">Escritório</div>
          <ItemMenu href="/obrigacoes" icone="obrigacoes" rotulo="Obrigações" />
          <ItemMenu href="/documentos" icone="documentos" rotulo="Documentos" />
        </>}
        {pode(u, "financeiro.ver") && <>
          <div className="sb-section">Financeiro</div>
          <ItemMenu href="/faturamento" icone="faturamento" rotulo="Faturamento" />
          <ItemMenu href="/cobranca" icone="cobranca" rotulo="Cobrança" />
          <ItemMenu href="/conciliacao" icone="conciliacao" rotulo="Conciliação bancária" />
          <ItemMenu href="/despesas" icone="despesas" rotulo="Despesas" />
          <ItemMenu href="/projecao" icone="projecao" rotulo="Projeção" />
          <ItemMenu href="/rentabilidade" icone="rentabilidade" rotulo="Rentabilidade" />
          <ItemMenu href="/reajustes" icone="reajuste" rotulo="Reajuste anual" />
          <div className="sb-section">Crescimento</div>
          <ItemMenu href="/crescimento" icone="crescimento" rotulo="Crescimento" />
          <ItemMenu href="/risco" icone="risco" rotulo="Clientes em risco" />
          <ItemMenu href="/indicacoes" icone="indicacoes" rotulo="Indicações" />
          {zap && <ItemMenu href="/fechados" icone="fechados" rotulo="Fechados no ZapFlow" />}
          {zap && <ItemMenu href="/origem" icone="origem" rotulo="Origem dos clientes" />}
          {painelCrescimento && (
            <a className="sb-item" href={painelCrescimento} target="_blank" rel="noopener noreferrer"><Icone n="externo" /><span>Painel no site ↗</span></a>
          )}
        </>}
        {(pode(u, "cadastros.ver") || pode(u, "integracoes")) && <div className="sb-section">Gestão</div>}
        {pode(u, "cadastros.ver") && <ItemMenu href="/clientes" icone="clientes" rotulo="Clientes" />}
        {pode(u, "integracoes") && <ItemMenu href="/configuracoes" icone="config" rotulo="Configurações" />}
        <div className="sb-bottom">
          {zap && <>
            <div className="sb-section" style={{ marginTop: 0 }}>ZapFlow</div>
            <ItemMenu href="/zapflow" icone="zap" rotulo="Dashboard ZapFlow" />
            {abrirZap && <a className="sb-item" href={abrirZap} target="_blank" rel="noopener noreferrer"><Icone n="externo" /><span>Abrir ZapFlow ↗</span></a>}
          </>}
          <ItemMenu href="/conta" icone="usuario" rotulo="Minha conta" />
          <div className="sb-user">{u.nome}<small>{PAPEIS[u.papel].nome}</small></div>
        </div>
      </nav>
      <main>{children}</main>
    </div>
  );
}
