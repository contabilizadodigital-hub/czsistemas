"use client";

import { useEffect, useRef, useState } from "react";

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
  return rotulo ? <label><span className="rotulo-mes">{rotulo}</span>{campos}</label> : campos;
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

/** Lista de itens como chips: ✕ remove, Enter (ou "Adicionar") inclui. Envia um item por linha no campo `name`. */
export function CampoChips({ name, inicial, rotulo, form, max = 40 }: { name: string; inicial: string[]; rotulo: string; form?: string; max?: number }) {
  const [itens, setItens] = useState(inicial);
  const [novo, setNovo] = useState("");
  const oculto = useRef<HTMLTextAreaElement>(null);
  function mudar(lista: string[]) {
    setItens(lista);
    // avisa o formulário (para o "alterações não salvas")
    queueMicrotask(() => oculto.current?.dispatchEvent(new Event("input", { bubbles: true })));
  }
  function incluir() {
    const t = novo.trim().slice(0, 40);
    if (t && !itens.some((i) => i.toLowerCase() === t.toLowerCase()) && itens.length < max) mudar([...itens, t]);
    setNovo("");
  }
  return (
    <fieldset className="chips-campo">
      <legend>{rotulo}</legend>
      <ul className="chips">
        {itens.map((i) => (
          <li key={i} className="chip">{i}
            <button type="button" aria-label={`Remover ${i}`} onClick={() => mudar(itens.filter((x) => x !== i))}>✕</button></li>
        ))}
      </ul>
      <span className="linha" style={{ gap: 6 }}>
        <input value={novo} onChange={(e) => setNovo(e.target.value)} maxLength={40} placeholder="Nova categoria" aria-label="Nova categoria"
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); incluir(); } }} />
        <button type="button" className="sec mini" onClick={incluir}>Adicionar</button>
      </span>
      <textarea ref={oculto} name={name} form={form} value={itens.join("\n")} readOnly hidden />
    </fieldset>
  );
}

/**
 * Barra fixa no pé da página com um único "Salvar alterações" para o formulário `form`.
 * Avisa ao sair da página (ou clicar num link do menu) com alterações não salvas nos formulários marcados com data-aviso-saida.
 */
export function BarraSalvar({ form, children }: { form: string; children?: React.ReactNode }) {
  const [sujo, setSujo] = useState(false);
  const sujos = useRef(new Set<HTMLFormElement>());
  useEffect(() => {
    const pendente = () => sujos.current.size > 0;
    const formDe = (t: EventTarget | null) => {
      const f = (t as HTMLInputElement | null)?.form;
      return f?.hasAttribute("data-aviso-saida") ? f : null;
    };
    const mudou = (e: Event) => { const f = formDe(e.target); if (f) { sujos.current.add(f); setSujo(true); } };
    // ao enviar, só aquele formulário deixa de estar pendente; se outro ficou com alterações, pergunta antes
    const enviou = (e: SubmitEvent) => {
      const f = e.target as HTMLFormElement;
      if (!f.hasAttribute?.("data-aviso-saida")) return;
      const outros = [...sujos.current].filter((x) => x !== f);
      if (outros.length && !window.confirm("Há outras alterações não salvas nesta página. Elas serão perdidas. Continuar?")) { e.preventDefault(); return; }
      sujos.current.clear(); setSujo(false);
    };
    const sair = (e: BeforeUnloadEvent) => { if (pendente()) { e.preventDefault(); e.returnValue = ""; } };
    const link = (e: MouseEvent) => {
      if (!pendente() || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const a = (e.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank") return;
      const url = new URL(a.href, location.href);
      if (url.pathname === location.pathname && url.search === location.search) return; // âncora na mesma página
      if (!window.confirm("Há alterações não salvas nas Configurações. Sair sem salvar?")) { e.preventDefault(); e.stopPropagation(); }
      else { sujos.current.clear(); }
    };
    document.addEventListener("input", mudou, true);
    document.addEventListener("change", mudou, true);
    document.addEventListener("submit", enviou, true);
    document.addEventListener("click", link, true);
    window.addEventListener("beforeunload", sair);
    return () => {
      document.removeEventListener("input", mudou, true);
      document.removeEventListener("change", mudou, true);
      document.removeEventListener("submit", enviou, true);
      document.removeEventListener("click", link, true);
      window.removeEventListener("beforeunload", sair);
    };
  }, []);
  return (
    <div className="barra-salvar suja" hidden={!sujo}>
      <span aria-live="polite">Há alterações não salvas.</span>
      {children}
      <button type="button" onClick={() => ([...sujos.current][0] ?? (document.getElementById(form) as HTMLFormElement | null))?.requestSubmit()}>Salvar alterações</button>
    </div>
  );
}
