"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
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
