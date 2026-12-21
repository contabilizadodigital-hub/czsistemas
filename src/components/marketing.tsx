"use client";

import { useState } from "react";

/** Copia a legenda para colar no Instagram. */
export function CopiarTexto({ texto, rotulo = "Copiar legenda" }: { texto: string; rotulo?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className="btn sec" onClick={async () => {
      try { await navigator.clipboard.writeText(texto); setOk(true); setTimeout(() => setOk(false), 1500); } catch { /* sem permissão */ }
    }}>{ok ? "Copiado ✓" : rotulo}</button>
  );
}

/** Baixa a arte do post em PNG 1080×1080 (desenha o SVG num canvas, no próprio navegador). */
export function BaixarArte({ svg, nome }: { svg: string; nome: string }) {
  return (
    <button type="button" className="btn sec" onClick={() => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas"); c.width = 1080; c.height = 1080;
        c.getContext("2d")!.drawImage(img, 0, 0);
        const a = document.createElement("a"); a.href = c.toDataURL("image/png"); a.download = `${nome}.png`; a.click();
      };
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    }}>Baixar imagem</button>
  );
}
