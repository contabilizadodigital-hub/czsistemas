"use client";

import { useActionState } from "react";

export type EstadoCodigos = { erro?: string; codigos?: string[] } | null;
type Acao = (antes: EstadoCodigos, f: FormData) => Promise<EstadoCodigos>;

/** Códigos de recuperação: aparecem só uma vez, com baixar e imprimir. */
export function ListaCodigos({ codigos, escritorio, email }: { codigos: string[]; escritorio: string; email: string }) {
  const texto = [
    `Códigos de recuperação — ${escritorio}`,
    `Conta: ${email}`,
    `Gerados em ${new Date().toLocaleString("pt-BR")}`,
    "",
    "Cada código vale uma vez. Use em \"Esqueci a senha\" ou no lugar do código do celular.",
    "",
    ...codigos,
  ].join("\r\n");
  const baixar = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([texto], { type: "text/plain;charset=utf-8" }));
    a.download = "codigos-de-recuperacao.txt";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const imprimir = () => {
    const w = window.open("", "_blank", "width=480,height=640");
    if (!w) return;
    w.document.write(`<pre style="font:16px/1.8 monospace;padding:24px">${texto.replace(/[<&]/g, (c) => (c === "<" ? "&lt;" : "&amp;"))}</pre>`);
    w.document.close();
    w.print();
  };
  return (
    <div className="codigos-recuperacao">
      <div className="aviso">Guarde estes códigos fora do computador (papel ou gerenciador de senhas). Eles <strong>não aparecem de novo</strong>.</div>
      <ol className="codigos">{codigos.map((c) => <li key={c}><code>{c}</code></li>)}</ol>
      <div className="linha">
        <button type="button" onClick={baixar}>Baixar (.txt)</button>
        <button type="button" className="sec" onClick={imprimir}>Imprimir</button>
        <a className="btn sec" href="/conta">Já guardei</a>
      </div>
    </div>
  );
}

/** Formulário que, ao dar certo, mostra os códigos (ativar duas etapas ou gerar códigos novos). */
export function FormCodigos({ acao, children, botao, escritorio, email }: {
  acao: Acao; children: React.ReactNode; botao: string; escritorio: string; email: string;
}) {
  const [estado, enviar, enviando] = useActionState(acao, null);
  if (estado?.codigos) return <ListaCodigos codigos={estado.codigos} escritorio={escritorio} email={email} />;
  return (
    <form action={enviar} className="linha" style={{ flexDirection: "column", alignItems: "stretch" }}>
      {estado?.erro && <div className="aviso erro">{estado.erro}</div>}
      {children}
      <button type="submit" disabled={enviando}>{enviando ? "Conferindo…" : botao}</button>
    </form>
  );
}
