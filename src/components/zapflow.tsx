"use client";

import { useState, useTransition } from "react";
import { enviarMensagemZapflow } from "@/app/(painel)/acoes-zapflow";
import { Modal } from "./acoes";

export type DadosZap = { origem: string; nome: string; clienteId?: number | null; faturaId?: number | null; documento?: string | null };

/**
 * "Enviar pelo ZapFlow": abre uma janela com o contato e o texto final; só envia no "Enviar".
 * Uma mensagem por clique; a chave evita envio duplicado se o clique repetir.
 */
export function EnviarZapflow({ texto, telefone, zap }: { texto: string; telefone: string | null; zap: DadosZap }) {
  const [aberto, setAberto] = useState(false);
  const [chave, setChave] = useState("");
  const [resultado, setResultado] = useState<{ ok: boolean; msg: string } | null>(null);
  const [enviando, iniciar] = useTransition();
  const abrir = () => { setResultado(null); setChave(crypto.randomUUID()); setAberto(true); };
  const fechar = () => { if (!enviando) setAberto(false); };
  if (!telefone) return null;
  return (
    <>
      <button type="button" className="sec" onClick={abrir} disabled={!texto.trim()}>Enviar pelo ZapFlow</button>
      <Modal aberto={aberto} aoFechar={fechar} titulo="Enviar pelo ZapFlow" largura={520}>
        <p style={{ marginTop: 0 }}>Para <strong>{zap.nome}</strong> · <span className="muted">+{telefone}</span></p>
        <pre className="previa-mensagem">{texto}</pre>
        {resultado && <div className={`aviso${resultado.ok ? "" : " erro"}`} role="status">{resultado.msg}</div>}
        <div className="acoes" style={{ marginTop: 12, justifyContent: "flex-end" }}>
          {resultado?.ok
            ? <button type="button" onClick={fechar} autoFocus>Fechar</button>
            : <>
                <button type="button" className="sec" onClick={fechar} disabled={enviando} autoFocus>Voltar</button>
                <button type="button" disabled={enviando} onClick={() => iniciar(async () => {
                  const r = await enviarMensagemZapflow({ telefone, texto, chave, ...zap });
                  setResultado(r.ok ? { ok: true, msg: "Mensagem enviada pelo ZapFlow." } : { ok: false, msg: r.erro });
                })}>{enviando ? "Enviando…" : "Enviar"}</button>
              </>}
        </div>
      </Modal>
    </>
  );
}
