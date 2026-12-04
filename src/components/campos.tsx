"use client";

import { useRef, useState } from "react";

export const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/**
 * Seletor de mês em português (o <input type="month"> segue o idioma do navegador e pode aparecer em inglês).
 * Envia AAAA-MM no campo `name`, como o campo nativo. Com `enviarAoMudar`, envia o formulário na hora (sem botão "Ver").
 */
export function CampoMes({ name, defaultValue, rotulo, enviarAoMudar = false, anosAntes = 6, anosDepois = 4 }: {
  name: string; defaultValue: string; rotulo?: string; enviarAoMudar?: boolean; anosAntes?: number; anosDepois?: number;
}) {
  const [a0, m0] = (/^\d{4}-\d{2}$/.test(defaultValue) ? defaultValue : new Date().toISOString().slice(0, 7)).split("-").map(Number);
  const [ano, setAno] = useState(a0);
  const [mes, setMes] = useState(m0);
  const oculto = useRef<HTMLInputElement>(null);
  const anoAtual = new Date().getFullYear();
  const anos: number[] = [];
  for (let a = Math.min(a0, anoAtual) - anosAntes; a <= Math.max(a0, anoAtual) + anosDepois; a++) anos.push(a);

  function mudar(novoAno: number, novoMes: number) {
    setAno(novoAno); setMes(novoMes);
    const el = oculto.current;
    if (!el) return;
    el.value = `${novoAno}-${String(novoMes).padStart(2, "0")}`;
    if (enviarAoMudar) el.form?.requestSubmit();
  }

  const campos = (
    <span className="campo-mes">
      <select aria-label={`${rotulo ?? "Mês"}: mês`} value={mes} onChange={(e) => mudar(ano, Number(e.target.value))}>
        {MESES.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
      </select>
      <select aria-label={`${rotulo ?? "Mês"}: ano`} value={ano} onChange={(e) => mudar(Number(e.target.value), mes)}>
        {anos.map((a) => <option key={a} value={a}>{a}</option>)}
      </select>
      <input ref={oculto} type="hidden" name={name} defaultValue={`${ano}-${String(mes).padStart(2, "0")}`} />
    </span>
  );
  return rotulo ? <label>{rotulo}{campos}</label> : campos;
}

/** Escolha de arquivo em português ("Escolher arquivo" / "Nenhum arquivo escolhido"), em qualquer navegador. */
export function CampoArquivo({ name, accept, required, rotulo }: { name: string; accept?: string; required?: boolean; rotulo?: string }) {
  const [nome, setNome] = useState<string | null>(null);
  return (
    <label className="campo-arquivo">
      {rotulo && <span className="campo-arquivo-rotulo">{rotulo}</span>}
      <span className="campo-arquivo-linha">
        <input className="so-leitor" type="file" name={name} accept={accept} required={required}
          onChange={(e) => setNome(e.target.files?.[0]?.name ?? null)} />
        <span className="btn sec mini" aria-hidden="true">Escolher arquivo</span>
        <span className={nome ? "" : "muted"}>{nome ?? "Nenhum arquivo escolhido"}</span>
      </span>
    </label>
  );
}
