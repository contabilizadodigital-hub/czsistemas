"use client";

import { useState, useTransition } from "react";
import { enviarMensagemZapflow } from "@/app/(painel)/acoes-zapflow";
import { Modal } from "./acoes";

/** anexo: PDF que pode ir junto (o servidor busca o arquivo; a pessoa marca ou desmarca na janela). */
export type DadosZap = {
  origem: string; nome: string; clienteId?: number | null; faturaId?: number | null; documento?: string | null;
  anexo?: { tipo: "boleto" | "danfse" | "guia"; id: number; rotulo: string } | null;
};

/**
 * "Enviar pelo ZapFlow": abre uma janela com o contato e o texto final; só envia no "Enviar".
 * Uma mensagem por clique; a chave evita envio duplicado se o clique repetir.
 */
export function EnviarZapflow({ texto, telefone, zap }: { texto: string; telefone: string | null; zap: DadosZap }) {
  const [aberto, setAberto] = useState(false);
  const [chave, setChave] = useState("");
  const [anexar, setAnexar] = useState(true);
  const [resultado, setResultado] = useState<{ ok: boolean; msg: string } | null>(null);
  const [enviando, iniciar] = useTransition();
  const abrir = () => { setResultado(null); setChave(crypto.randomUUID()); setAnexar(true); setAberto(true); };
  const anexo = zap.anexo ?? null;
  const comAnexo = !!anexo && anexar;
  const longo = comAnexo && texto.trim().length > 1024;
  const fechar = () => { if (!enviando) setAberto(false); };
  if (!telefone) return null;
  return (
    <>
      <button type="button" className="sec" onClick={abrir} disabled={!texto.trim()}>Enviar pelo ZapFlow</button>
      <Modal aberto={aberto} aoFechar={fechar} titulo="Enviar pelo ZapFlow" largura={520}>
        <p style={{ marginTop: 0 }}>Para <strong>{zap.nome}</strong> · <span className="muted">+{telefone}</span></p>
        <pre className="previa-mensagem">{texto}</pre>
        {anexo && (
          <label className="check" style={{ margin: "8px 0" }}>
            <input type="checkbox" checked={anexar} disabled={enviando || !!resultado?.ok} onChange={(e) => { setAnexar(e.target.checked); setChave(crypto.randomUUID()); }} />
            Anexar {anexo.rotulo} (PDF)
          </label>
        )}
        {longo && <div className="aviso erro" role="status">Com arquivo, a mensagem vai como legenda e pode ter até 1024 caracteres. Encurte o texto ou desmarque o anexo.</div>}
        {resultado && <div className={`aviso${resultado.ok ? "" : " erro"}`} role="status">{resultado.msg}</div>}
        <div className="acoes" style={{ marginTop: 12, justifyContent: "flex-end" }}>
          {resultado?.ok
            ? <button type="button" onClick={fechar} autoFocus>Fechar</button>
            : <>
                <button type="button" className="sec" onClick={fechar} disabled={enviando} autoFocus>Voltar</button>
                <button type="button" disabled={enviando || longo} onClick={() => iniciar(async () => {
                  const { anexo: _a, ...dados } = zap;
                  const r = await enviarMensagemZapflow({ telefone, texto, chave, ...dados, anexo: comAnexo && anexo ? { tipo: anexo.tipo, id: anexo.id } : null });
                  setResultado(r.ok ? { ok: true, msg: comAnexo ? `Mensagem e ${anexo!.rotulo} enviados pelo ZapFlow.` : "Mensagem enviada pelo ZapFlow." } : { ok: false, msg: r.erro });
                })}>{enviando ? "Enviando…" : comAnexo ? "Enviar com PDF" : "Enviar"}</button>
              </>}
        </div>
      </Modal>
    </>
  );
}
