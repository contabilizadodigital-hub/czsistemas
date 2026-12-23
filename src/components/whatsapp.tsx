"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { enviarAcao, lidaAcao } from "@/app/(painel)/acoes-whatsapp";
import type { Preparo } from "@/lib/whatsapp/painel";

/** Pergunta de tempos em tempos se chegou algo; só recarrega a tela se mudou. Para com a aba escondida. */
export function Atualizar({ cada = 4000 }: { cada?: number }) {
  const r = useRouter();
  const v = useRef<string | null>(null);
  useEffect(() => {
    const olhar = async () => {
      if (document.hidden) return;
      try {
        const j = (await (await fetch("/whatsapp/novidades", { cache: "no-store" })).json()) as { v?: string };
        if (j.v === undefined) return;
        if (v.current !== null && v.current !== j.v) r.refresh();
        v.current = j.v;
      } catch { /* Central fechada: tenta na próxima */ }
    };
    void olhar();
    const t = setInterval(olhar, cada);
    return () => clearInterval(t);
  }, [r, cada]);
  return null;
}

/** Fim da conversa à vista ao abrir e quando chega mensagem. Zera o contador de não lidas só da Central. */
export function FimDaConversa({ id, ultima, marcar }: { id: number; ultima: number; marcar: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const r = useRouter();
  useEffect(() => { const c = ref.current?.parentElement; if (c) c.scrollTop = c.scrollHeight; }, [id, ultima]);
  useEffect(() => { if (marcar) void lidaAcao(id).then((mudou) => { if (mudou) r.refresh(); }).catch(() => {}); }, [id, ultima, marcar, r]);
  return <span ref={ref} />;
}

type Preparada = { contato: number; texto: string; preparo: Preparo | null; anexo: string | null };
const EVENTO = "wa-preparar";

/** Põe a mensagem pronta na caixa de texto. Não envia. */
export function Preparar({ p, rotulo, classe = "mini sec", ver }: { p: Preparada; rotulo: string; classe?: string; /** endereço da conversa (telas estreitas) */ ver: string }) {
  const r = useRouter();
  return <button type="button" className={classe} onClick={() => {
    window.dispatchEvent(new CustomEvent(EVENTO, { detail: p }));
    if (window.matchMedia("(max-width: 1240px)").matches) r.push(ver);
  }}>{rotulo}</button>;
}

type Rascunho = { texto: string; preparada: Preparada | null; anexar: boolean };
const rascunhos = new Map<number, Rascunho>(); // troca de conversa sem perder o que estava escrevendo

/** Caixa de mensagem: só sai no "Enviar" (ou Ctrl+Enter). A chave do clique impede envio dobrado. */
export function Compositor({ contato, conectado, telefone }: { contato: number; conectado: boolean; telefone: string | null }) {
  const [r, setR] = useState<Rascunho>({ texto: "", preparada: null, anexar: true });
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();
  const chave = useRef("");
  const area = useRef<HTMLTextAreaElement>(null);
  const rota = useRouter();
  const mudar = (n: Rascunho) => { chave.current = ""; rascunhos.set(contato, n); setR(n); setErro(null); };
  useEffect(() => { const x = rascunhos.get(contato); if (x) setR(x); }, [contato]);
  useEffect(() => {
    const ouvir = (e: Event) => {
      const p = (e as CustomEvent<Preparada>).detail;
      if (p.contato !== contato) return;
      setArquivo(null);
      mudar({ texto: p.texto, preparada: p, anexar: true });
      setTimeout(() => { const t = area.current; if (t) { t.focus(); t.setSelectionRange(0, 0); t.scrollTop = 0; } }, 0);
    };
    window.addEventListener(EVENTO, ouvir);
    return () => window.removeEventListener(EVENTO, ouvir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contato]);
  // cresce com o texto; também quando a conversa volta a aparecer (no celular ela fica escondida atrás do "Quem é")
  useEffect(() => {
    const t = area.current, pai = t?.parentElement;
    if (!t || !pai) return;
    const medir = () => { t.style.height = "auto"; t.style.height = `${Math.min(190, t.scrollHeight + 2)}px`; };
    medir();
    let largura = pai.clientWidth;
    const o = new ResizeObserver(() => { if (pai.clientWidth !== largura) { largura = pai.clientWidth; medir(); } });
    o.observe(pai);
    return () => o.disconnect();
  }, [r.texto]);
  const comAnexo = Boolean(r.preparada?.anexo && r.anexar);
  const limite = comAnexo || arquivo ? 1024 : 4096, longo = r.texto.trim().length > limite;
  const vazio = !r.texto.trim() && !arquivo && !comAnexo;
  const enviar = () => {
    if (enviando || longo || vazio || !conectado) return;
    chave.current ||= crypto.randomUUID();
    const f = new FormData();
    f.set("id", String(contato)); f.set("texto", r.texto); f.set("chave", chave.current);
    if (r.preparada?.preparo) { f.set("preparo", JSON.stringify(r.preparada.preparo)); if (comAnexo) f.set("anexo", "sim"); }
    if (arquivo && !comAnexo) f.set("arquivo", arquivo);
    iniciar(async () => {
      const x = await enviarAcao(f).catch(() => ({ ok: false as const, erro: "A Central não respondeu. Confira na conversa se a mensagem saiu." }));
      if (x.ok) { mudar({ texto: "", preparada: null, anexar: true }); setArquivo(null); }
      else { setErro(x.erro); chave.current = ""; }
      rota.refresh();
    });
  };
  return (
    <div className="wa-esc">
      {r.preparada && <div className="wa-prep"><span>Texto preparado pela Central. Confira antes de enviar.</span>
        <button type="button" className="mini sec" disabled={enviando} onClick={() => mudar({ texto: "", preparada: null, anexar: true })}>Descartar</button></div>}
      {r.preparada?.anexo && <label className="check wa-anexo"><input type="checkbox" checked={r.anexar} disabled={enviando} onChange={(e) => mudar({ ...r, anexar: e.target.checked })} /> Anexar {r.preparada.anexo}</label>}
      {arquivo && !comAnexo && <div className="wa-anexo"><span>{arquivo.name}</span><button type="button" className="mini sec" disabled={enviando} onClick={() => { setArquivo(null); chave.current = ""; }}>Tirar</button></div>}
      {longo && <div className="aviso erro" role="status">Máximo de {limite} caracteres{limite === 1024 ? " com arquivo" : ""}. Encurte o texto.</div>}
      {erro && <div className="aviso erro" role="alert">{erro}</div>}
      {!conectado && <p className="muted wa-off">WhatsApp desconectado: seu texto fica aqui. <Link href="/whatsapp/conexao">Conectar</Link>{telefone && r.texto.trim() && <> ou <a href={`https://wa.me/${telefone}?text=${encodeURIComponent(r.texto)}`} target="_blank" rel="noopener noreferrer">abrir no WhatsApp ↗</a></>}</p>}
      <div className="wa-linha">
        <label className="btn sec wa-clipe" title="Anexar arquivo (até 5 MB)"><span aria-hidden="true">+</span><input type="file" className="so-leitor" aria-label="Anexar arquivo" disabled={enviando || !conectado}
          onChange={(e) => {
            const x = e.target.files?.[0] ?? null; e.target.value = "";
            if (x && x.size > 5 * 1024 * 1024) { setErro("Arquivo grande demais (máximo de 5 MB)."); return; }
            chave.current = ""; setErro(null); setArquivo(x);
          }} /></label>
        <textarea ref={area} rows={1} value={r.texto} placeholder="Escreva uma mensagem" aria-label="Mensagem" disabled={enviando}
          onChange={(e) => mudar({ ...r, texto: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); enviar(); } }} />
        <button type="button" onClick={enviar} disabled={enviando || longo || vazio || !conectado}>{enviando ? "Enviando…" : "Enviar"}</button>
      </div>
    </div>
  );
}

/** Troca de etapa direto no quadro de vendas. */
export function EscolherEtapa({ id, etapa, etapas, acao, nome }: { id: number; etapa: string; etapas: Record<string, string>; acao: (f: FormData) => Promise<void>; nome: string }) {
  return (
    <form action={acao}>
      <input type="hidden" name="id" value={id} />
      <select name="etapa" defaultValue={etapa} key={etapa} aria-label={`Etapa de ${nome}`} onChange={(e) => e.target.form?.requestSubmit()}>
        {Object.entries(etapas).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
      </select>
    </form>
  );
}
