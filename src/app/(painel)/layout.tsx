import Link from "next/link";
import { redirect } from "next/navigation";
import { Icone } from "@/components/icones";
import { AbasGrupo, ItemMenu, RecolherMenu } from "@/components/menu";
import { gruposMenu } from "@/lib/menu-grupos";
import { Fragment, Suspense } from "react";
import { AjusteCelular } from "@/components/ajuste-celular";
import { contadoresMenu } from "@/lib/menu-contadores";
import { resumoNotas } from "@/lib/nfse/servico";
import { hoje } from "@/lib/util";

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

export default async function Painel({ children }: { children: React.ReactNode }) {
  const u = await exigirLogin();
  const todos = (getDb().prepare(`SELECT slug, nome, cor, app_url, sso, sso_endpoint, area FROM sistemas ORDER BY id`)
    .all() as { slug: string; nome: string; cor: string; app_url: string | null; sso: number; sso_endpoint: string | null; area: string }[])
    .filter((s) => podeAbrir(u, s.slug));
  // escritório: atalhos para abrir os sistemas; ZapFlow: seção própria no pé do menu
  const sistemas = todos.filter((s) => s.area === "escritorio" && s.app_url).map((s) => ({ ...s, link: linkAbrir(s)! }));
  const zap = todos.find((s) => s.area === "zapflow");
  const abrirZap = zap?.app_url ? linkAbrir(zap) : null;
  const siteConectado = Boolean(origemPainel(getDb()));
  const zapConectado = Boolean(sistemaZapflow(getDb()));
  const conectar = !siteConectado && !zapConectado ? { href: "/integracoes#conectar", rotulo: "Conectar site/ZapFlow" }
    : !siteConectado ? { href: "/integracoes#conectar", rotulo: "Conectar site" }
    : !zapConectado ? { href: "/zapflow", rotulo: "Conectar ZapFlow" } : null;
  const db = getDb();
  const cont = contadoresMenu(db, hoje());
  const notas = pode(u, "financeiro.ver") ? resumoNotas(db) : null;
  const temNotas = Boolean((db.prepare(`SELECT 1 FROM nfse_notas LIMIT 1`).get()));
  const fiscal = notas && (notas.configurada || temNotas) ? { problemas: notas.rejeitadas + notas.semResposta } : null;
  const grupos = gruposMenu({ pode: (p) => pode(u, p as Parameters<typeof pode>[1]), fiscal: Boolean(fiscal), site: siteConectado, zap: zapConectado,
    cont: { obrigacoes: cont.obrigacoes, cobranca: cont.cobranca, notas: fiscal?.problemas ?? 0 } });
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
        {grupos.map((g) => (
          <Fragment key={g.id}>
            {g.id === "config" && <div className="sb-sep" role="separator" />}
            <ItemMenu href={g.abas[0].href} icone={g.icone} rotulo={g.rot} cont={g.cont} tom={g.tom}
              extra={[...g.abas.slice(1).map((x) => x.href), ...(g.id === "config" ? ["/sistemas", "/inter"] : []), ...(g.id === "vendas" ? ["/oportunidades"] : [])]} />
          </Fragment>
        ))}
        <div className="sb-bottom">
          {zap && zapConectado && abrirZap && <a className="sb-item" href={abrirZap} target="_blank" rel="noopener noreferrer"><Icone n="externo" /><span className="sb-rot">Abrir ZapFlow ↗</span></a>}
          {/* o que depende de integração fica escondido até conectar: um item só leva para a conexão */}
          {pode(u, "integracoes") && conectar && <ItemMenu href={conectar.href} icone="externo" rotulo={conectar.rotulo} />}
          <RecolherMenu />
        </div>
      </nav>
      <main><Suspense><AjusteCelular /></Suspense><AvisoPrimeiroAcesso /><AbasGrupo grupos={grupos} />{children}</main>
    </div>
  );
}
