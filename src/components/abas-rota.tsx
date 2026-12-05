"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Abas que são rotas (/analises/projecao, /analises/dre…): a ativa vem do endereço. */
export function AbasRota({ abas }: { abas: [string, string][] }) {
  const atual = usePathname() ?? "";
  return (
    <nav className="abas" aria-label="Abas">
      {abas.map(([href, rot]) => {
        const on = atual === href || atual.startsWith(href + "/");
        return <Link key={href} href={href} className={on ? "ativa" : ""} aria-current={on ? "page" : undefined}>{rot}</Link>;
      })}
    </nav>
  );
}
