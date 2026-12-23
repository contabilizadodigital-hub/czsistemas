"use client";

import { useState } from "react";
import { EnviarWhats, type DadosEnvio } from "./envio";

/** Botão que copia um texto. Não envia nada. */
export function Copiar({ texto, rotulo = "Copiar" }: { texto: string; rotulo?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className="mini sec" onClick={async () => {
      try { await navigator.clipboard.writeText(texto); } catch {
        const t = document.createElement("textarea"); t.value = texto; document.body.appendChild(t); t.select();
        document.execCommand("copy"); t.remove();
      }
      setOk(true); setTimeout(() => setOk(false), 1800);
    }}>{ok ? "Copiado ✓" : rotulo}</button>
  );
}

type Modelo = "lembrete" | "hoje" | "atraso";
const NOMES: Record<Modelo, string> = { lembrete: "Lembrete (antes do vencimento)", hoje: "Vence hoje", atraso: "Em atraso" };

/**
 * A mensagem pronta para revisar. "Abrir no WhatsApp" só abre a conversa com o texto escrito:
 * quem aperta enviar é a pessoa, dentro do WhatsApp.
 */
export function Mensagem({ textos, inicial, telefone, envio }: { textos: Record<Modelo, string>; inicial: Modelo; telefone: string | null; envio?: DadosEnvio | null }) {
  const [modelo, setModelo] = useState<Modelo>(inicial);
  const [texto, setTexto] = useState(textos[inicial]);
  const link = telefone ? `https://wa.me/${telefone}?text=${encodeURIComponent(texto)}` : null;
  return (
    <div className="campo" style={{ gap: 8 }}>
      <label className="campo">Modelo
        <select value={modelo} onChange={(e) => { const m = e.target.value as Modelo; setModelo(m); setTexto(textos[m]); }}>
          {(Object.keys(NOMES) as Modelo[]).map((m) => <option key={m} value={m}>{NOMES[m]}</option>)}
        </select>
      </label>
      <label className="campo">Mensagem (pode editar antes de enviar)
        <textarea rows={9} value={texto} onChange={(e) => setTexto(e.target.value)} style={{ width: "100%", resize: "vertical" }} />
      </label>
      <div className="acoes">
        {link
          ? <a className="btn" href={link} target="_blank" rel="noopener noreferrer">Abrir no WhatsApp ↗</a>
          : <span className="muted">Sem telefone válido: cadastre o telefone para abrir no WhatsApp.</span>}
        {envio && <EnviarWhats texto={texto} telefone={telefone} envio={envio} />}
        <Copiar texto={texto} rotulo="Copiar mensagem" />
      </div>
    </div>
  );
}
