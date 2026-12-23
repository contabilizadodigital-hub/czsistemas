"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { enviarMensagemAcao } from "@/app/(painel)/acoes-envio";
import type { ResultadoWa } from "@/lib/whatsapp/conexao";
import { enviarLote, type ItemLote, type LinhaLote } from "@/lib/whatsapp/lote";
import { Modal } from "./acoes";

/** anexo: PDF que pode ir junto (o servidor busca o arquivo; a pessoa marca ou desmarca na janela). */
export type DadosEnvio = {
  origem: string; nome: string; clienteId?: number | null; faturaId?: number | null;
  anexo?: { tipo: "boleto" | "danfse" | "guia"; id: number; rotulo: string } | null;
};

/** O que fazer quando a mensagem não saiu: conectar ou mandar pelo WhatsApp do próprio computador. O texto não se perde. */
function Saidas({ desconectado, telefone, texto }: { desconectado: boolean; telefone?: string | null; texto?: string }) {
  return (
    <div className="acoes" style={{ marginTop: 8 }}>
      {desconectado && <Link className="btn mini" href="/whatsapp/conexao" target="_blank">Conectar o WhatsApp</Link>}
      {telefone && texto && <a className="btn mini sec" href={`https://wa.me/${telefone}?text=${encodeURIComponent(texto)}`} target="_blank" rel="noopener noreferrer">Abrir no WhatsApp ↗</a>}
    </div>
  );
}

/**
 * "Enviar pelo WhatsApp": abre uma janela com o contato e o texto final; só envia no "Enviar".
 * Uma mensagem por clique; a chave evita envio duplicado se o clique repetir.
 */
export function EnviarWhats({ texto, telefone, envio }: { texto: string; telefone: string | null; envio: DadosEnvio }) {
  const [aberto, setAberto] = useState(false);
  const [chave, setChave] = useState("");
  const [anexar, setAnexar] = useState(true);
  const [resultado, setResultado] = useState<ResultadoWa | null>(null);
  const [enviando, iniciar] = useTransition();
  const rota = useRouter();
  const abrir = () => { setResultado(null); setChave(crypto.randomUUID()); setAnexar(true); setAberto(true); };
  const anexo = envio.anexo ?? null;
  const comAnexo = !!anexo && anexar;
  const longo = texto.trim().length > (comAnexo ? 1024 : 4096);
  const fechar = () => { if (enviando) return; setAberto(false); if (resultado?.ok) rota.refresh(); };
  if (!telefone) return null;
  return (
    <>
      <button type="button" className="sec" onClick={abrir} disabled={!texto.trim()}>Enviar pelo WhatsApp</button>
      <Modal aberto={aberto} aoFechar={fechar} titulo="Enviar pelo WhatsApp" largura={520}>
        <p style={{ marginTop: 0 }}>Para <strong>{envio.nome}</strong> · <span className="muted">+{telefone}</span></p>
        <pre className="previa-mensagem">{texto}</pre>
        {anexo && (
          <label className="check" style={{ margin: "8px 0" }}>
            <input type="checkbox" checked={anexar} disabled={enviando || !!resultado?.ok} onChange={(e) => { setAnexar(e.target.checked); setChave(crypto.randomUUID()); }} />
            Anexar {anexo.rotulo} (PDF)
          </label>
        )}
        {longo && <div className="aviso erro" role="status">{comAnexo ? "Com arquivo, a mensagem vai como legenda e pode ter até 1024 caracteres. Encurte o texto ou desmarque o anexo." : "A mensagem pode ter até 4096 caracteres. Encurte o texto."}</div>}
        {resultado && <div className={`aviso${resultado.ok ? "" : " erro"}`} role="status">
          {resultado.ok ? (comAnexo ? `Mensagem e ${anexo!.rotulo} enviados. Está na conversa do cliente.` : "Mensagem enviada. Está na conversa do cliente.") : resultado.erro}
          {!resultado.ok && <Saidas desconectado={Boolean(resultado.desconectado)} telefone={telefone} texto={texto} />}
        </div>}
        <div className="acoes" style={{ marginTop: 12, justifyContent: "flex-end" }}>
          {resultado?.ok
            ? <button type="button" onClick={fechar} autoFocus>Fechar</button>
            : <>
                <button type="button" className="sec" onClick={fechar} disabled={enviando} autoFocus>Voltar</button>
                <button type="button" disabled={enviando || longo} onClick={() => iniciar(async () => {
                  const { anexo: _a, ...dados } = envio;
                  setResultado(await enviarMensagemAcao({ telefone, texto, chave, ...dados, anexo: comAnexo && anexo ? { tipo: anexo.tipo, id: anexo.id } : null })
                    .catch(() => ({ ok: false as const, erro: "A Central não respondeu. Confira na conversa do cliente se a mensagem saiu." })));
                })}>{enviando ? "Enviando…" : resultado ? "Tentar de novo" : comAnexo ? "Enviar com PDF" : "Enviar"}</button>
              </>}
        </div>
      </Modal>
    </>
  );
}

const ROTULO: Record<LinhaLote["situacao"], [string, string]> = {
  esperando: ["na fila", ""], enviando: ["enviando…", "info"], enviada: ["enviada", "ok"], falhou: ["não enviada", "bad"], parada: ["não enviada (parou)", "warn"],
};

/**
 * Envio em lote: confirma uma vez, manda uma mensagem por vez com intervalo, mostra o resultado de cada uma e dá para parar.
 * `itens` fixos ou os marcados em caixas de seleção com o nome `marcados`.
 */
export function EnviarLote({ rotulo, titulo, explica, exemplo, itens, marcados, enviar, classe = "" }: {
  rotulo: string; titulo: string; explica: string; exemplo?: string; itens: ItemLote[]; marcados?: string; enviar: (id: number) => Promise<ResultadoWa>; classe?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [lista, setLista] = useState<ItemLote[]>(itens);
  const [linhas, setLinhas] = useState<LinhaLote[] | null>(null);
  const [rodando, setRodando] = useState(false);
  const [desconectado, setDesconectado] = useState(false);
  const parar = useRef(false);
  const acordar = useRef<(() => void) | null>(null);
  const rota = useRouter();
  useEffect(() => {
    if (!rodando) return;
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [rodando]);
  useEffect(() => () => { parar.current = true; }, []); // saiu da tela: para
  const abrir = () => {
    const ids = marcados ? new Set([...document.querySelectorAll<HTMLInputElement>(`input[name="${marcados}"]:checked`)].map((x) => Number(x.value))) : null;
    setLista(ids ? itens.filter((i) => ids.has(i.id)) : itens);
    setLinhas(null); setDesconectado(false); setAberto(true);
  };
  const comecar = async (quais: ItemLote[]) => {
    parar.current = false; setDesconectado(false); setRodando(true);
    const r = await enviarLote(quais, { enviar, mudou: setLinhas, parar: () => parar.current,
      esperar: (ms) => new Promise((ok) => { const t = setTimeout(ok, ms); acordar.current = () => { clearTimeout(t); ok(); }; }) });
    setRodando(false); setDesconectado(r.desconectado);
  };
  const fechar = () => { if (rodando) return; setAberto(false); if (linhas) rota.refresh(); };
  const feitas = linhas?.filter((l) => l.situacao === "enviada").length ?? 0;
  const faltam = linhas?.filter((l) => l.situacao !== "enviada") ?? [];
  return (
    <>
      <button type="button" className={classe} onClick={abrir}>{rotulo}</button>
      <Modal aberto={aberto} aoFechar={fechar} titulo={titulo} largura={560}>
        {!linhas ? (lista.length === 0 ? <p style={{ marginTop: 0 }}>Marque pelo menos um cliente.</p> : <>
          <p style={{ marginTop: 0 }}>{explica}</p>
          {exemplo && <pre className="previa-mensagem">{exemplo}</pre>}
          <p className="muted">Vai uma por vez, com 8 a 15 segundos entre elas. Deixe esta janela aberta até o fim.</p>
          <ul className="lote-lista">{lista.map((l) => <li key={l.id}><span>{l.rotulo}</span></li>)}</ul>
        </>) : <>
          <p style={{ marginTop: 0 }} role="status"><strong>{feitas} de {linhas.length}</strong> {feitas === 1 ? "enviada" : "enviadas"}{rodando ? "…" : faltam.length ? `. ${faltam.length} não ${faltam.length === 1 ? "saiu" : "saíram"}.` : "."}</p>
          {desconectado && <div className="aviso erro">O WhatsApp está desconectado. O que faltou não foi enviado.<Saidas desconectado /></div>}
          <ul className="lote-lista">{linhas.map((l) => <li key={l.id}><span>{l.rotulo}{l.erro && <small>{l.erro}</small>}</span><span className={`tag ${ROTULO[l.situacao][1]}`}>{ROTULO[l.situacao][0]}</span></li>)}</ul>
        </>}
        <div className="acoes" style={{ marginTop: 12, justifyContent: "flex-end" }}>
          {rodando ? <button type="button" className="sec" onClick={() => { parar.current = true; acordar.current?.(); }}>Parar</button> : <>
            <button type="button" className={linhas && !faltam.length ? "" : "sec"} onClick={fechar}>{linhas ? "Fechar" : "Voltar"}</button>
            {!linhas && lista.length > 0 && <button type="button" onClick={() => void comecar(lista)}>{`Enviar ${lista.length}`}</button>}
            {linhas && faltam.length > 0 && <button type="button" onClick={() => void comecar(faltam.map(({ id, rotulo }) => ({ id, rotulo })))}>{`Tentar as ${faltam.length} que faltaram`}</button>}
          </>}
        </div>
      </Modal>
    </>
  );
}
