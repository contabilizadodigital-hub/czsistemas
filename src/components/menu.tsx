"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icone } from "./icones";
import { abaAtual, type Grupo } from "@/lib/menu-grupos";

/** Item do menu lateral, no mesmo estilo do admin do site (marca o item da página aberta). */
export function ItemMenu({ href, icone, rotulo, cont, tom = "bad", extra }: {
  href: string; icone: string; rotulo: string; cont?: number; tom?: "bad" | "warn"; extra?: string[];
}) {
  const atual = usePathname() ?? "/";
  const marca = (h: string) => (h === "/" ? atual === "/" : atual === h || atual.startsWith(h + "/"));
  const on = marca(href) || (extra ?? []).some(marca);
  return (
    <Link href={href} className={on ? "sb-item on" : "sb-item"} aria-current={on ? "page" : undefined} title={rotulo}>
      <Icone n={icone} /><span className="sb-rot">{rotulo}</span>
      {cont ? <span className={`sb-cont ${tom}`} aria-label={`${cont} precisam de atenção`}>{cont > 99 ? "99+" : cont}</span> : null}
    </Link>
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
 * Grupo do menu lateral que abre e fecha. Lembra a escolha no navegador (localStorage, com try/catch para
 * navegadores que bloqueiam o armazenamento) e fica sempre aberto quando a página atual está dentro dele.
 */
export function GrupoMenu({ id, titulo, rotas, children }: { id: string; titulo: string; rotas: string[]; children: React.ReactNode }) {
  const atual = usePathname() ?? "/";
  const dentro = rotas.some((r) => atual === r || atual.startsWith(r + "/"));
  const [aberto, setAberto] = useState(true);
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(`menu:${id}`);
      if (v === "0") setAberto(false);
    } catch { /* sem armazenamento: fica aberto */ }
  }, [id]);
  const mostrar = aberto || dentro;
  return (
    <div className="sb-grupo">
      <button type="button" className="sb-section sb-alternar" aria-expanded={mostrar} aria-controls={`grupo-${id}`}
        onClick={() => {
          const novo = !mostrar;
          setAberto(novo);
          try { window.localStorage.setItem(`menu:${id}`, novo ? "1" : "0"); } catch { /* ignora */ }
        }}>
        <span className="sb-rot">{titulo}</span><span className="sb-seta" aria-hidden="true">{mostrar ? "▾" : "▸"}</span>
      </button>
      <div id={`grupo-${id}`} hidden={!mostrar}>{children}</div>
    </div>
  );
}

/**
 * Abas da seção no topo da página: as telas que antes eram itens do menu.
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
