import Link from "next/link";
import { redirect } from "next/navigation";
import { Icone } from "@/components/icones";
import { GrupoMenu, ItemMenu } from "@/components/menu";
import { origemPainel } from "@/lib/crescimento";
import { sistemaZapflow } from "@/lib/fechados";
import { AvisoPrimeiroAcesso, MenuUsuario } from "@/components/acoes";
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
  const siteConectado = Boolean(origemPainel(getDb()));
  const zapConectado = Boolean(sistemaZapflow(getDb()));
  const conectar = !siteConectado && !zapConectado ? { href: "/integracoes#conectar", rotulo: "Conectar site/ZapFlow" }
    : !siteConectado ? { href: "/integracoes#conectar", rotulo: "Conectar site" }
    : !zapConectado ? { href: "/zapflow", rotulo: "Conectar ZapFlow" } : null;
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
        <ItemMenu href="/" icone="painel" rotulo={pode(u, "financeiro.ver") ? "Painel" : "Início"} />
        {pode(u, "obrigacoes.ver") && (
          <GrupoMenu id="escritorio" titulo="Escritório" rotas={["/obrigacoes", "/documentos"]}>
            <ItemMenu href="/obrigacoes" icone="obrigacoes" rotulo="Obrigações" />
            <ItemMenu href="/documentos" icone="documentos" rotulo="Documentos" />
          </GrupoMenu>
        )}
        {pode(u, "financeiro.ver") && <>
          <GrupoMenu id="financeiro" titulo="Financeiro" rotas={["/faturamento", "/cobranca", "/conciliacao", "/despesas", "/projecao", "/rentabilidade", "/reajustes"]}>
            <ItemMenu href="/faturamento" icone="faturamento" rotulo="Faturamento" />
            <ItemMenu href="/cobranca" icone="cobranca" rotulo="Cobrança" />
            <ItemMenu href="/conciliacao" icone="conciliacao" rotulo="Conciliação bancária" />
            <ItemMenu href="/despesas" icone="despesas" rotulo="Despesas" />
            <ItemMenu href="/projecao" icone="projecao" rotulo="Projeção" />
            <ItemMenu href="/rentabilidade" icone="rentabilidade" rotulo="Rentabilidade" />
            <ItemMenu href="/reajustes" icone="reajuste" rotulo="Reajuste anual" />
          </GrupoMenu>
          <GrupoMenu id="crescimento" titulo="Crescimento" rotas={["/crescimento", "/risco", "/indicacoes", "/fechados", "/origem"]}>
            {siteConectado && <ItemMenu href="/crescimento" icone="crescimento" rotulo="Crescimento" />}
            <ItemMenu href="/risco" icone="risco" rotulo="Clientes em risco" />
            <ItemMenu href="/indicacoes" icone="indicacoes" rotulo="Indicações" />
            {zapConectado && <ItemMenu href="/fechados" icone="fechados" rotulo="Fechados no ZapFlow" />}
            {zapConectado && <ItemMenu href="/origem" icone="origem" rotulo="Origem dos clientes" />}
            {siteConectado && painelCrescimento && (
              <a className="sb-item" href={painelCrescimento} target="_blank" rel="noopener noreferrer"><Icone n="externo" /><span>Painel no site ↗</span></a>
            )}
          </GrupoMenu>
        </>}
        {(pode(u, "cadastros.ver") || pode(u, "integracoes")) && (
          <GrupoMenu id="gestao" titulo="Gestão" rotas={["/clientes", "/configuracoes", "/integracoes", "/sistemas"]}>
            {pode(u, "cadastros.ver") && <ItemMenu href="/clientes" icone="clientes" rotulo="Clientes" />}
            {pode(u, "integracoes") && <ItemMenu href="/configuracoes" icone="config" rotulo="Configurações" />}
          </GrupoMenu>
        )}
        <div className="sb-bottom">
          {zap && zapConectado && (
            <GrupoMenu id="zapflow" titulo="ZapFlow" rotas={["/zapflow"]}>
              <ItemMenu href="/zapflow" icone="zap" rotulo="Painel do ZapFlow" />
              {abrirZap && <a className="sb-item" href={abrirZap} target="_blank" rel="noopener noreferrer"><Icone n="externo" /><span>Abrir ZapFlow ↗</span></a>}
            </GrupoMenu>
          )}
          {/* o que depende de integração fica escondido até conectar: um item só leva para a conexão */}
          {pode(u, "integracoes") && conectar && <ItemMenu href={conectar.href} icone="externo" rotulo={conectar.rotulo} />}
        </div>
      </nav>
      <main><AvisoPrimeiroAcesso />{children}</main>
    </div>
  );
}
