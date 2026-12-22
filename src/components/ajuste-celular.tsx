"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

/**
 * Celular: tabela que não cabe na largura vira cartões (uma linha por cartão, com o nome da coluna em cada valor),
 * e a aba ativa fica sempre à vista. Só marca atributos; a aparência está em globals.css. Tabelas com `data-matriz` ficam como estão.
 */
export function AjusteCelular() {
  const caminho = usePathname(), busca = useSearchParams().toString();
  useEffect(() => {
    if (!window.matchMedia("(max-width: 900px)").matches) return;
    for (const barra of document.querySelectorAll<HTMLElement>(".side, .abas")) {
      const ativa = barra.querySelector<HTMLElement>(".ativa, .ativo, [aria-current=page]");
      if (ativa && barra.scrollWidth > barra.clientWidth) {
        const a = ativa.getBoundingClientRect(), b = barra.getBoundingClientRect();
        barra.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
      }
    }
    const main = document.querySelector("main");
    if (!main) return;
    const rever = () => {
      for (const caixa of main.querySelectorAll<HTMLElement>(".tabela")) {
        const t = caixa.querySelector("table");
        const cab = t?.tHead?.rows[0];
        if (!t || !cab || t.dataset.matriz !== undefined) continue;
        if (t.dataset.cartoes === undefined) {
          if (!caixa.clientWidth || caixa.scrollWidth <= caixa.clientWidth + 2) continue;
          t.dataset.cartoes = "";
        }
        // textContent sem a dica "?" (que tem o próprio texto)
        const nomes = [...cab.cells].map((h) => { const c = h.cloneNode(true) as HTMLElement; c.querySelectorAll(".ajuda").forEach((x) => x.remove()); return c.textContent?.trim() ?? ""; });
        for (const corpo of t.tBodies) for (const l of corpo.rows) {
          if (l.cells.length === nomes.length) [...l.cells].forEach((c, i) => { if (nomes[i] && c.dataset.rot !== nomes[i]) c.dataset.rot = nomes[i]; });
        }
      }
    };
    rever();
    let q = 0;
    const agendar = () => { cancelAnimationFrame(q); q = requestAnimationFrame(rever); };
    const obs = new MutationObserver(agendar);
    obs.observe(main, { childList: true, subtree: true });
    main.addEventListener("toggle", agendar, true);
    return () => { obs.disconnect(); main.removeEventListener("toggle", agendar, true); cancelAnimationFrame(q); };
  }, [caminho, busca]);
  return null;
}
