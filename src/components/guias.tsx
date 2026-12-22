"use client";

import { plural } from "@/lib/util";
import { useRef, useState } from "react";

const MAX_TOTAL = 9 * 1024 * 1024;

/**
 * Área para arrastar (ou escolher) os PDFs das guias, um ou vários. Só envia para a Central ler:
 * nada é confirmado nem mandado ao cliente aqui.
 */
export function EnviarGuias({ clienteId, voltar, compacto = false, acao = "/obrigacoes/guias", textos }: {
  clienteId?: number; voltar: string; compacto?: boolean; acao?: string;
  textos?: { arraste: string; dica: string; botao: string; lendo: string; limite: string };
}) {
  const tx = textos ?? { arraste: "Arraste os PDFs das guias aqui", dica: "ou clique para escolher (DAS, DARF, FGTS, DAE, guia municipal)", botao: "Ler guias", lendo: "Lendo as guias…", limite: "No máximo 20 guias por vez." };
  const entrada = useRef<HTMLInputElement>(null);
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [sobre, setSobre] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const total = arquivos.reduce((s, a) => s + a.size, 0);
  const erro = arquivos.length > 20 ? tx.limite : total > MAX_TOTAL ? "Arquivos grandes demais juntos (máximo de 9 MB). Envie em partes." : null;
  const escolher = (lista: FileList | null) => {
    const pdfs = Array.from(lista ?? []).filter((f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
    if (entrada.current && lista) { const dt = new DataTransfer(); pdfs.forEach((f) => dt.items.add(f)); entrada.current.files = dt.files; }
    setArquivos(pdfs);
  };
  return (
    <form action={acao} method="post" encType="multipart/form-data" onSubmit={() => setEnviando(true)}>
      {clienteId && <input type="hidden" name="cliente_id" value={clienteId} />}
      <input type="hidden" name="voltar" value={voltar} />
      <label
        className={`soltar-arquivos${sobre ? " sobre" : ""}${compacto ? " compacto" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setSobre(true); }}
        onDragLeave={() => setSobre(false)}
        onDrop={(e) => { e.preventDefault(); setSobre(false); escolher(e.dataTransfer.files); }}
      >
        <input ref={entrada} className="so-leitor" type="file" name="arquivos" accept="application/pdf,.pdf" multiple onChange={(e) => escolher(e.target.files)} />
        <strong>{arquivos.length ? `${plural(arquivos.length, "PDF escolhido")}` : tx.arraste}</strong>
        <span className="muted">{arquivos.length ? arquivos.map((a) => a.name).join(", ").slice(0, 160) : tx.dica}</span>
      </label>
      {erro && <div className="aviso erro" role="status">{erro}</div>}
      <div className="acoes" style={{ marginTop: 8 }}>
        <button type="submit" disabled={!arquivos.length || !!erro || enviando}>{enviando ? tx.lendo : tx.botao}</button>
      </div>
    </form>
  );
}
