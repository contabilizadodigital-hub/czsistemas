"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icone } from "./icones";

/** Item do menu lateral, no mesmo estilo do admin do site (marca o item da página aberta). */
export function ItemMenu({ href, icone, rotulo }: { href: string; icone: string; rotulo: string }) {
  const atual = usePathname() ?? "/";
  const on = href === "/" ? atual === "/" : atual === href || atual.startsWith(href + "/");
  return (
    <Link href={href} className={on ? "sb-item on" : "sb-item"} aria-current={on ? "page" : undefined}>
      <Icone n={icone} /><span>{rotulo}</span>
    </Link>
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
        <span>{titulo}</span><span className="sb-seta" aria-hidden="true">{mostrar ? "▾" : "▸"}</span>
      </button>
      <div id={`grupo-${id}`} hidden={!mostrar}>{children}</div>
    </div>
  );
}
