"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  cancelarNotaAcao, emitirLoteAcao, emitirNotaAcao, previaNotaAcao, previasLoteAcao,
  type ErroTela, type PreviaTela, type ResultadoTela,
} from "@/app/(painel)/acoes-nfse";
import { Copiar } from "./cobranca";

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const data = (iso: string) => iso.split("-").reverse().join("/");

/** Modal simples com <dialog> nativo (fecha com Esc e pelo botão). */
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

function FaixaTestes({ testes }: { testes: boolean }) {
  return testes
    ? <div className="faixa-testes">AMBIENTE DE TESTES — produção restrita, a nota não tem valor fiscal</div>
    : <div className="aviso erro" style={{ marginBottom: 10 }}>Produção: esta nota terá valor fiscal.</div>;
}

export function ListaErros({ erros, clienteId }: { erros: ErroTela[]; clienteId?: number | null }) {
  if (!erros.length) return null;
  return (
    <ul className="erros-nota">
      {erros.map((e, i) => (
        <li key={i}>
          {e.texto}
          {e.link === "cliente" && clienteId ? <> — <Link href={`/clientes?id=${clienteId}#cadastro`}>corrigir no cadastro do cliente</Link></>
            : e.link && e.link !== "cliente" ? <> — <Link href={e.link}>corrigir em Configurações › Fiscal</Link></> : null}
        </li>
      ))}
    </ul>
  );
}

function linkDe(p: string) {
  if (/cliente|CPF\/CNPJ|endereço/i.test(p)) return "cliente";
  if (/Configurações|certificado/i.test(p)) return "/configuracoes#fiscal";
  return null;
}

function ResumoPrevia({ p }: { p: PreviaTela }) {
  return (
    <>
      <dl className="previa-nota">
        <dt>Cliente</dt><dd>{p.cliente}{p.documento ? ` · ${p.documento}` : ""}</dd>
        <dt>Serviço</dt><dd>{p.descricao}</dd>
        <dt>Valor</dt><dd><strong>{brl(p.valorCentavos)}</strong>{p.issCentavos !== null && <span className="muted"> · ISS {brl(p.issCentavos)}</span>}</dd>
        <dt>Competência</dt><dd>{data(p.competencia)}</dd>
        <dt>DPS</dt><dd>série {p.serie}, nº {p.numero}{p.notaExistente ? " (nova tentativa, mesmo número)" : ""}</dd>
      </dl>
      {p.problemas.length > 0 && (
        <>
          <p style={{ margin: "10px 0 4px" }}><strong>Antes de emitir, falta:</strong></p>
          <ListaErros erros={p.problemas.map((t) => ({ texto: t, link: linkDe(t) }))} clienteId={p.clienteId} />
        </>
      )}
      {p.xsdErros.length > 0 && (
        <>
          <p style={{ margin: "10px 0 4px" }}><strong>A nota não passou na conferência do leiaute:</strong></p>
          <ListaErros erros={p.xsdErros.map((t) => ({ texto: t, link: null }))} />
        </>
      )}
    </>
  );
}

const podeEmitir = (p: PreviaTela) => !p.problemas.length && !p.xsdErros.length;

/** "Emitir NFS-e" / "Tentar novamente": abre a prévia; só o "Confirmar emissão" envia. */
export function BotaoEmitir({ faturaId, rotulo = "Emitir NFS-e", classe = "mini" }: { faturaId: number; rotulo?: string; classe?: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [previa, setPrevia] = useState<PreviaTela | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoTela | null>(null);

  async function abrir() {
    setAberto(true); setPrevia(null); setErro(null); setResultado(null);
    const p = await previaNotaAcao(faturaId).catch((e: Error) => ({ erro: e.message }));
    if ("erro" in p) setErro(p.erro); else setPrevia(p);
  }
  async function confirmar() {
    setEnviando(true);
    try { setResultado(await emitirNotaAcao(faturaId)); } catch (e) { setErro((e as Error).message); }
    setEnviando(false);
  }
  // a lista só é recarregada ao fechar, para o resultado continuar na tela
  const fechar = () => { setAberto(false); if (resultado) router.refresh(); };

  return (
    <>
      <button type="button" className={classe} onClick={abrir}>{rotulo}</button>
      <Modal aberto={aberto} aoFechar={fechar} titulo="Conferir nota fiscal">
        {previa && <FaixaTestes testes={previa.testes} />}
        {!previa && !erro && <p className="muted">Montando a prévia…</p>}
        {erro && <div className="aviso erro">{erro}</div>}
        {previa && !resultado && <ResumoPrevia p={previa} />}
        {resultado?.ok && (
          <div className="aviso">Nota emitida{resultado.numero ? ` (nº ${resultado.numero})` : ""}.{resultado.aviso ? ` ${resultado.aviso}` : ""}</div>
        )}
        {resultado && !resultado.ok && (
          <>
            <div className="aviso erro" style={{ marginBottom: 6 }}>A nota não foi emitida.</div>
            <ListaErros erros={resultado.erros} clienteId={previa?.clienteId} />
          </>
        )}
        <div className="acoes" style={{ marginTop: 14, justifyContent: "flex-end" }}>
          <button type="button" className="sec" onClick={fechar}>{resultado ? "Fechar" : "Voltar"}</button>
          {previa && !resultado && (
            <button type="button" onClick={confirmar} disabled={!podeEmitir(previa) || enviando}>
              {enviando ? "Enviando…" : "Confirmar emissão"}
            </button>
          )}
        </div>
      </Modal>
    </>
  );
}

/** "Emitir notas selecionadas": lê as faturas marcadas no formulário, mostra a lista e emite depois da confirmação. */
export function EmitirLote({ form }: { form: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [previas, setPrevias] = useState<(PreviaTela | { erro: string })[] | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resultados, setResultados] = useState<ResultadoTela[] | null>(null);

  async function abrir() {
    const ids = [...document.querySelectorAll<HTMLInputElement>(`input[name=nota_ids][form="${form}"]:checked`)].map((i) => Number(i.value));
    setAberto(true); setResultados(null); setPrevias(null);
    if (!ids.length) { setPrevias([]); return; }
    setPrevias(await previasLoteAcao(ids));
  }
  const prontas = (previas ?? []).filter((p): p is PreviaTela => !("erro" in p) && podeEmitir(p));
  const total = prontas.reduce((t, p) => t + p.valorCentavos, 0);

  async function confirmar() {
    setEnviando(true);
    setResultados(await emitirLoteAcao(prontas.map((p) => p.faturaId)));
    setEnviando(false);
  }
  const fechar = () => { setAberto(false); if (resultados) router.refresh(); };

  return (
    <>
      <button type="button" className="sec" onClick={abrir}>Emitir notas selecionadas</button>
      <Modal aberto={aberto} aoFechar={fechar} titulo="Emitir notas em lote" largura={720}>
        {previas === null && <p className="muted">Montando as prévias…</p>}
        {previas?.length === 0 && <p>Marque as faturas na coluna “Nota” primeiro.</p>}
        {previas && previas.length > 0 && <FaixaTestes testes={previas.some((p) => !("erro" in p) && p.testes)} />}
        {previas && previas.length > 0 && !resultados && (
          <div className="tabela"><table>
            <thead><tr><th>Cliente</th><th>Competência</th><th className="num">Valor</th><th>Situação</th></tr></thead>
            <tbody>{previas.map((p, i) => "erro" in p
              ? <tr key={i}><td colSpan={4} className="muted">{p.erro}</td></tr>
              : (
                <tr key={p.faturaId}>
                  <td>{p.cliente}</td><td>{data(p.competencia)}</td><td className="num">{brl(p.valorCentavos)}</td>
                  <td>{podeEmitir(p) ? <span className="tag ok">Pronta</span>
                    : <><span className="tag warn">Fica de fora</span><div className="muted" style={{ fontSize: 12 }}>Falta: {[...p.problemas, ...p.xsdErros].join("; ")}</div></>}</td>
                </tr>
              ))}</tbody>
          </table></div>
        )}
        {resultados && (
          <ul className="erros-nota">
            {resultados.map((r) => {
              const p = (previas ?? []).find((x) => !("erro" in x) && x.faturaId === r.faturaId) as PreviaTela | undefined;
              return <li key={r.faturaId}><strong>{p?.cliente ?? `Fatura ${r.faturaId}`}:</strong> {r.ok ? `emitida${r.numero ? ` (nº ${r.numero})` : ""}` : r.erros.map((e) => e.texto).join("; ")}</li>;
            })}
          </ul>
        )}
        <div className="acoes" style={{ marginTop: 14, justifyContent: "flex-end" }}>
          <button type="button" className="sec" onClick={fechar}>{resultados ? "Fechar" : "Voltar"}</button>
          {!resultados && prontas.length > 0 && (
            <button type="button" onClick={confirmar} disabled={enviando}>
              {enviando ? "Enviando…" : `Confirmar emissão de ${prontas.length} nota(s) · ${brl(total)}`}
            </button>
          )}
        </div>
      </Modal>
    </>
  );
}

/** Caixa do cabeçalho da coluna "Nota": marca/desmarca todas as faturas que podem ter nota emitida. */
export function MarcarNotas({ form }: { form: string }) {
  return (
    <input type="checkbox" aria-label="Marcar todas as faturas sem nota" title="Marcar todas" onChange={(e) => {
      document.querySelectorAll<HTMLInputElement>(`input[name=nota_ids][form="${form}"]`).forEach((c) => (c.checked = e.target.checked));
    }} />
  );
}

const MOTIVOS: [string, string][] = [["1", "Erro na emissão"], ["2", "Serviço não prestado"], ["9", "Outros"]];

/** Menu da nota emitida: DANFSe, XML, chave, mensagem e cancelar (com confirmação). */
export function MenuNota({ nota, mensagem, whatsapp, email, prazo }: {
  nota: { id: number; chave: string | null; numero: string | null; status: string };
  mensagem: string; whatsapp: string | null; email: string | null; prazo: string;
}) {
  const router = useRouter();
  const [cancelar, setCancelar] = useState(false);
  const [motivo, setMotivo] = useState("1");
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [res, setRes] = useState<{ ok: boolean; erros: ErroTela[] } | null>(null);
  const emitida = nota.status === "emitida";

  async function confirmar() {
    setEnviando(true);
    try { setRes(await cancelarNotaAcao(nota.id, motivo, texto)); } catch (e) { setRes({ ok: false, erros: [{ texto: (e as Error).message, link: null }] }); }
    setEnviando(false);
  }
  const fecharCancelar = () => { setCancelar(false); if (res) router.refresh(); };

  return (
    <>
      <details className="menu-nota">
        <summary className="btn mini sec" aria-label="Ações da nota">⋯</summary>
        <div className="menu-nota-itens">
          <a href={`/nfse/${nota.id}/danfse`} target="_blank" rel="noopener noreferrer">Baixar DANFSe (PDF)</a>
          <a href={`/nfse/${nota.id}/xml`}>Baixar XML</a>
          {nota.chave && <Copiar texto={nota.chave} rotulo="Copiar chave de acesso" />}
          {emitida && whatsapp && <a href={`https://wa.me/${whatsapp}?text=${encodeURIComponent(mensagem)}`} target="_blank" rel="noopener noreferrer">Abrir mensagem no WhatsApp ↗</a>}
          {emitida && email && <a href={`mailto:${email}?subject=${encodeURIComponent(`Nota fiscal${nota.numero ? ` nº ${nota.numero}` : ""}`)}&body=${encodeURIComponent(mensagem)}`}>Abrir e-mail</a>}
          {emitida && <Copiar texto={mensagem} rotulo="Copiar mensagem" />}
          {emitida && <button type="button" className="mini perigo" onClick={() => { setCancelar(true); setRes(null); }}>Cancelar nota…</button>}
        </div>
      </details>
      <Modal aberto={cancelar} aoFechar={fecharCancelar} titulo={`Cancelar a nota${nota.numero ? ` nº ${nota.numero}` : ""}`}>
        {!res?.ok && (
          <>
            <p className="muted" style={{ marginTop: 0 }}>{prazo}</p>
            <label className="campo">Motivo
              <select value={motivo} onChange={(e) => setMotivo(e.target.value)}>{MOTIVOS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
            </label>
            <label className="campo" style={{ marginTop: 8 }}>Explique (15 a 255 caracteres)
              <textarea rows={3} maxLength={255} value={texto} onChange={(e) => setTexto(e.target.value)} />
            </label>
            <p className="muted" style={{ fontSize: 12.5, margin: "4px 0 0" }}>{texto.trim().length}/255</p>
          </>
        )}
        {res?.ok && <div className="aviso">Nota cancelada.</div>}
        {res && !res.ok && <ListaErros erros={res.erros} />}
        <div className="acoes" style={{ marginTop: 14, justifyContent: "flex-end" }}>
          <button type="button" className="sec" onClick={fecharCancelar}>{res?.ok ? "Fechar" : "Voltar"}</button>
          {!res?.ok && (
            <button type="button" className="perigo" onClick={confirmar} disabled={enviando || texto.trim().length < 15}>
              {enviando ? "Cancelando…" : "Confirmar cancelamento"}
            </button>
          )}
        </div>
      </Modal>
    </>
  );
}
