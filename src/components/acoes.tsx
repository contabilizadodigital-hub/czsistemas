"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/** Janela com <dialog> nativo (fecha com Esc, pelo ✕ ou pelo Voltar). */
export function Modal({ aberto, aoFechar, titulo, children, largura = 560 }: {
  aberto: boolean; aoFechar: () => void; titulo: string; children: React.ReactNode; largura?: number;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (aberto && !d.open) d.showModal();
    if (!aberto && d.open) d.close();
  }, [aberto]);
  return (
    <dialog ref={ref} className="modal" onClose={aoFechar} style={{ maxWidth: largura }} aria-label={titulo}>
      <div className="barra" style={{ marginBottom: 10 }}>
        <h2 style={{ margin: 0 }}>{titulo}</h2>
        <button type="button" className="mini sec" onClick={aoFechar} aria-label="Fechar">✕</button>
      </div>
      {children}
    </dialog>
  );
}

/** Botão que abre um formulário numa janela. Fecha ao enviar. */
export function BotaoJanela({ rotulo, titulo, children, classe = "mini sec", largura, aberta = false }: {
  rotulo: string; titulo: string; children: React.ReactNode; classe?: string; largura?: number;
  /** já começa aberta (links com ?nova=1) */ aberta?: boolean;
}) {
  const [aberto, setAberto] = useState(aberta);
  return (
    <>
      <button type="button" className={classe} onClick={() => setAberto(true)}>{rotulo}</button>
      <Modal aberto={aberto} aoFechar={() => setAberto(false)} titulo={titulo} largura={largura}>
        <div className="janela-form" onSubmit={() => setTimeout(() => setAberto(false), 0)}>{aberto && children}</div>
      </Modal>
    </>
  );
}

/**
 * Botão de ação que apaga, cancela ou desfaz algo: dentro de um <form>, abre uma janela de confirmação
 * e só envia o formulário depois do "Confirmar". `name`/`value` seguem junto, como num botão comum.
 */
export function BotaoConfirmar({ rotulo, titulo, texto, confirmar, classe = "mini perigo", name, value, perigo = true }: {
  rotulo: string; titulo: string; texto: React.ReactNode; confirmar?: string; classe?: string;
  name?: string; value?: string | number; perigo?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const envio = useRef<HTMLButtonElement>(null);
  // ao fechar a janela, fecha também o menu ⋯ de onde ela foi aberta
  const fechar = () => { setAberto(false); envio.current?.closest("details")?.removeAttribute("open"); };
  return (
    <>
      <button type="button" className={classe} onClick={() => setAberto(true)}>{rotulo}</button>
      <button type="submit" ref={envio} name={name} value={value} hidden tabIndex={-1} aria-hidden="true" />
      <Modal aberto={aberto} aoFechar={fechar} titulo={titulo} largura={460}>
        <div style={{ fontSize: 14 }}>{texto}</div>
        <div className="acoes" style={{ marginTop: 16, justifyContent: "flex-end" }}>
          <button type="button" className="sec" onClick={fechar} autoFocus>Voltar</button>
          <button type="button" className={perigo ? "perigo" : ""} onClick={() => {
            setAberto(false);
            const b = envio.current;
            b?.form?.requestSubmit(b);
          }}>{confirmar ?? rotulo}</button>
        </div>
      </Modal>
    </>
  );
}

/** Menu "⋯": guarda ações secundárias e destrutivas fora da linha. Fecha ao clicar fora ou com Esc. */
export function MenuMais({ children, rotulo = "Mais ações" }: { children: React.ReactNode; rotulo?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const fora = (e: MouseEvent) => {
      const d = ref.current;
      if (d?.open && !d.contains(e.target as Node)) d.open = false;
    };
    const esc = (e: KeyboardEvent) => {
      const d = ref.current;
      if (e.key === "Escape" && d?.open && !document.querySelector("dialog[open]")) d.open = false;
    };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", fora); document.removeEventListener("keydown", esc); };
  }, []);
  return (
    <details ref={ref} className="menu-mais">
      <summary className="btn mini sec" aria-label={rotulo} title={rotulo}>⋯</summary>
      <div className="menu-mais-itens">{children}</div>
    </details>
  );
}

/** Menu do usuário no topo: conta, usuários e o "Sair" (neutro, no fim). */
export function MenuUsuario({ nome, papel, links, sair }: {
  nome: string; papel: string; links: { href: string; rotulo: string }[]; sair: () => Promise<void>;
}) {
  const iniciais = nome.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
  return (
    <MenuUsuarioCaixa rotulo={`${nome} — menu da conta`} resumo={<><span className="avatar" aria-hidden="true">{iniciais || "?"}</span><span className="u-nome">{nome}</span></>}>
      <div className="u-cab"><strong>{nome}</strong><small>{papel}</small></div>
      {links.map((l) => <Link key={l.href} href={l.href}>{l.rotulo}</Link>)}
      <hr />
      <form action={sair}><button type="submit" className="u-sair">Sair</button></form>
    </MenuUsuarioCaixa>
  );
}

function MenuUsuarioCaixa({ rotulo, resumo, children }: { rotulo: string; resumo: React.ReactNode; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const fora = (e: MouseEvent) => { const d = ref.current; if (d?.open && !d.contains(e.target as Node)) d.open = false; };
    const esc = (e: KeyboardEvent) => { const d = ref.current; if (e.key === "Escape" && d?.open) d.open = false; };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", fora); document.removeEventListener("keydown", esc); };
  }, []);
  return (
    <details ref={ref} className="menu-usuario">
      <summary aria-label={rotulo}>{resumo}<span aria-hidden="true">▾</span></summary>
      <div className="menu-mais-itens">{children}</div>
    </details>
  );
}

/** Aviso do primeiro acesso: aparece até a pessoa clicar em "Entendi" (lembrado no navegador). */
export function AvisoPrimeiroAcesso() {
  const CHAVE = "aviso:primeiro-acesso";
  const [ver, setVer] = useState(false);
  useEffect(() => {
    try { setVer(localStorage.getItem(CHAVE) !== "1"); } catch { setVer(true); }
  }, []);
  if (!ver) return null;
  return (
    <div className="aviso-inicio" role="note">
      <span><strong>Como a Central funciona:</strong> ela sugere e prepara; você confere e clica. Nada é enviado, emitido, aplicado ou cancelado sozinho.</span>
      <button type="button" className="mini sec" onClick={() => { setVer(false); try { localStorage.setItem(CHAVE, "1"); } catch { /* navegador sem armazenamento */ } }}>Entendi</button>
    </div>
  );
}
