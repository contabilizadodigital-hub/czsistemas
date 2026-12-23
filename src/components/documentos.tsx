"use client";

import { useState } from "react";
import { Copiar } from "./cobranca";
import { EnviarWhats, type DadosEnvio } from "./envio";

/** Pedido de documentos: o texto pronto para revisar. "Abrir no WhatsApp" só abre a conversa; quem envia é a pessoa. */
export function PedidoTexto({ inicial, telefone, envio }: { inicial: string; telefone: string | null; envio?: DadosEnvio | null }) {
  const [texto, setTexto] = useState(inicial);
  const link = telefone ? `https://wa.me/${telefone}?text=${encodeURIComponent(texto)}` : null;
  return (
    <div className="campo" style={{ gap: 8 }}>
      <label className="campo">Mensagem (pode editar antes de enviar)
        <textarea rows={10} value={texto} onChange={(e) => setTexto(e.target.value)} style={{ width: "100%", resize: "vertical" }} />
      </label>
      <div className="acoes">
        {link
          ? <a className="btn" href={link} target="_blank" rel="noopener noreferrer">Abrir no WhatsApp ↗</a>
          : <span className="muted">Sem telefone válido: cadastre o telefone na ficha do cliente para abrir no WhatsApp.</span>}
        {envio && <EnviarWhats texto={texto} telefone={telefone} envio={envio} />}
        <Copiar texto={texto} rotulo="Copiar mensagem" />
      </div>
    </div>
  );
}
