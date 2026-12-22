"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icone, type NomeIcone } from "./icones";
import { abaAtual, type Grupo } from "@/lib/menu-grupos";

/** Telas que não estão no menu, mas pertencem a um módulo. */
const FORA_DO_MENU: Record<string, string> = { "/sistemas": "config", "/inter": "config", "/oportunidades": "vendas" };
const dentro = (atual: string, h: string) => atual === h || atual.startsWith(h + "/");

function grupoAtual(grupos: Grupo[], atual: string): Grupo | null {
  const a = abaAtual(grupos, atual);
  if (a) return a.grupo;
  const id = Object.entries(FORA_DO_MENU).find(([h]) => dentro(atual, h))?.[1];
  return grupos.find((g) => g.id === id) ?? null;
}

/** Nome do módulo aberto, no topo da página. */
export function TituloModulo({ grupos }: { grupos: Grupo[] }) {
  return <span className="t-modulo">{grupoAtual(grupos, usePathname() ?? "/")?.rot ?? ""}</span>;
}

/** Item solto do menu (ex.: conectar uma integração). */
export function ItemMenu({ href, icone, rotulo }: { href: string; icone: NomeIcone; rotulo: string }) {
  return <Link href={href} className="sb-item" title={rotulo}><Icone n={icone} /><span className="sb-rot">{rotulo}</span></Link>;
}

/**
 * Menu lateral: módulos com as suas telas embaixo. O módulo da página atual fica aberto; clicar no nome leva à primeira
 * tela e a seta só abre ou fecha. No celular o menu inteiro abre pelo botão "Menu".
 */
export function MenuLateral({ grupos, topo, pe }: { grupos: Grupo[]; topo: React.ReactNode; pe: React.ReactNode }) {
  const atual = usePathname() ?? "/";
  const aba = abaAtual(grupos, atual)?.aba.href;
  const modulo = grupoAtual(grupos, atual)?.id;
  const [trocados, setTrocados] = useState<Record<string, boolean>>({});
  const [aberto, setAberto] = useState(false);
  useEffect(() => { setAberto(false); setTrocados({}); }, [atual]);
  useEffect(() => {
    if (!aberto) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAberto(false); };
    const fora = (e: MouseEvent) => { if (!(e.target as Element).closest(".side")) setAberto(false); };
    document.addEventListener("keydown", esc);
    document.addEventListener("mousedown", fora);
    return () => { document.removeEventListener("keydown", esc); document.removeEventListener("mousedown", fora); };
  }, [aberto]);
  return (
    <nav className={aberto ? "side aberto" : "side"} aria-label="Menu">
      <div className="sb-topo">
        {topo}
        <button type="button" className="sb-abrir" aria-expanded={aberto} aria-controls="menu-corpo" onClick={() => setAberto(!aberto)}>{aberto ? "Fechar" : "Menu"}</button>
      </div>
      <div className="sb-corpo" id="menu-corpo">
        <div className="sb-lista">
          {grupos.map((g) => {
            const on = g.id === modulo, varias = g.abas.length > 1, mostra = varias && (trocados[g.id] ?? on);
            return (
              <div key={g.id}>
                {g.id === "config" && <div className="sb-sep" role="separator" />}
                <div className={`sb-linha${on ? " on" : ""}${varias ? "" : " so"}`}>
                  <Link href={g.abas[0].href} className={on ? "sb-item on" : "sb-item"} aria-current={on && !varias ? "page" : undefined} title={g.rot}
                    onClick={() => setAberto(false)}>
                    <Icone n={g.icone} /><span className="sb-rot">{g.rot}</span>
                    {g.cont ? <span className={`sb-cont ${g.tom ?? "bad"}`} aria-label={`${g.cont} precisam de atenção`}>{g.cont > 99 ? "99+" : g.cont}</span> : null}
                  </Link>
                  {varias && <button type="button" className="sb-seta" aria-expanded={mostra} aria-controls={`telas-${g.id}`} aria-label={`${mostra ? "Fechar" : "Abrir"} as telas de ${g.rot}`}
                    onClick={() => setTrocados({ ...trocados, [g.id]: !mostra })}>{mostra ? "▾" : "▸"}</button>}
                </div>
                {varias && <div className="sb-telas" id={`telas-${g.id}`} hidden={!mostra}>
                  {g.abas.map((x) => <Link key={x.href} href={x.href} className={x.href === aba ? "on" : ""} aria-current={x.href === aba ? "page" : undefined}
                    onClick={() => setAberto(false)}>{x.rot}</Link>)}
                </div>}
              </div>
            );
          })}
        </div>
        <div className="sb-bottom">{pe}</div>
      </div>
    </nav>
  );
}

/** Recolhe o menu para só os ícones. Lembra a escolha no navegador. */
export function RecolherMenu() {
  const [curto, setCurto] = useState(false);
  useEffect(() => {
    try { if (window.localStorage.getItem("menu:curto") === "1") setCurto(true); } catch { /* sem armazenamento */ }
  }, []);
  useEffect(() => { document.querySelector(".app")?.classList.toggle("menu-curto", curto); }, [curto]);
  return (
    <button type="button" className="sb-recolher" aria-pressed={curto} title={curto ? "Mostrar o menu inteiro" : "Recolher o menu (só ícones)"}
      onClick={() => { const n = !curto; setCurto(n); try { window.localStorage.setItem("menu:curto", n ? "1" : "0"); } catch { /* ignora */ } }}>
      <span aria-hidden="true">{curto ? "⇥" : "⇤"}</span><span className="sb-rot">Recolher menu</span>
    </button>
  );
}

/**
 * Abas do módulo no topo da página: só aparecem com o menu recolhido (sem as telas à vista).
 * Mostra o título quando a página não tem o seu próprio.
 */
export function AbasGrupo({ grupos }: { grupos: Grupo[] }) {
  const atual = usePathname() ?? "/";
  const a = abaAtual(grupos, atual);
  if (!a) return null;
  const titulo = a.aba.h1 ? (typeof a.aba.h1 === "string" ? a.aba.h1 : a.aba.rot) : null;
  return (
    <>
      {a.grupo.abas.length > 1 && (
        <nav className="abas abas-grupo" aria-label={a.grupo.rot}>
          {a.grupo.abas.map((x) => {
            const on = x.href === a.aba.href;
            return <Link key={x.href} href={x.href} className={on ? "ativa" : ""} aria-current={on ? "page" : undefined}>{x.rot}</Link>;
          })}
        </nav>
      )}
      {titulo && <h1>{titulo}</h1>}
    </>
  );
}
