"use client";
import { useEffect, useState } from "react";

export type GrupoLocal = { id: string; nome: string; /** âncoras (#id) que moram neste grupo */ ancoras: string[]; conteudo: React.ReactNode };

/**
 * Abas de uma página só: todos os grupos ficam no documento (um formulário pode atravessar abas sem perder campos)
 * e só o escolhido aparece. O endereço #ancora continua abrindo direto na seção.
 */
export function AbasLocais({ grupos }: { grupos: GrupoLocal[] }) {
  const [ativo, setAtivo] = useState(grupos[0].id);
  useEffect(() => {
    const ler = () => {
      const h = decodeURIComponent(location.hash.slice(1));
      const g = grupos.find((x) => x.id === h || x.ancoras.includes(h));
      if (!g) return;
      setAtivo(g.id);
      if (h !== g.ancoras[0]) requestAnimationFrame(() => document.getElementById(h)?.scrollIntoView({ block: "start" }));
    };
    ler();
    window.addEventListener("hashchange", ler);
    // campo obrigatório vazio em outra aba: abre a aba dele para o aviso do navegador aparecer
    const invalido = (e: Event) => {
      const g = (e.target as HTMLElement).closest?.("[data-grupo]")?.getAttribute("data-grupo");
      if (g) setAtivo(g);
    };
    document.addEventListener("invalid", invalido, true);
    return () => { window.removeEventListener("hashchange", ler); document.removeEventListener("invalid", invalido, true); };
  });
  return (
    <>
      <div className="abas">
        {grupos.map((g) => (
          <a key={g.id} href={`#${g.ancoras[0]}`} className={ativo === g.id ? "ativa" : ""} aria-current={ativo === g.id ? "page" : undefined}
            onClick={(e) => { e.preventDefault(); history.replaceState(history.state, "", `#${g.ancoras[0]}`); setAtivo(g.id); }}>{g.nome}</a>
        ))}
      </div>
      {grupos.map((g) => <div key={g.id} data-grupo={g.id} hidden={ativo !== g.id}>{g.conteudo}</div>)}
    </>
  );
}
