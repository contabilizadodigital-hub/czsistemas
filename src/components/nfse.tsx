"use client";

import { plural } from "@/lib/util";
import { EnviarWhats, type DadosEnvio } from "./envio";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  cancelarNotaAcao, emitirLoteAcao, emitirNotaAcao, previaNotaAcao, previasLoteAcao,
  type ErroTela, type PreviaTela, type ResultadoTela,
} from "@/app/(painel)/acoes-nfse";
import { MenuMais, Modal } from "./acoes";
import { confirmacaoValida, ESTADO_EMISSAO, ETAPAS_EMISSAO, estadoEmissao, etapaAtual, PALAVRA_PRODUCAO, type EstadoEmissao } from "@/lib/nfse/etapas";
import { Copiar } from "./cobranca";

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const data = (iso: string) => iso.split("-").reverse().join("/");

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

/** Régua das 5 etapas da emissão (só apresentação). */
function ReguaEmissao({ atual, estado }: { atual: number; estado: EstadoEmissao }) {
  const e = ESTADO_EMISSAO[estado];
  return (
    <div className="regua-emissao">
      <ol>{ETAPAS_EMISSAO.map((nome, i) => (
        <li key={nome} className={i < atual ? "feito" : i === atual ? "atual" : ""}><span>{i < atual ? "✓" : i + 1}</span>{nome}</li>
      ))}</ol>
      <span className={`tag ${e.tom}`} title={e.ajuda}>{e.rotulo}</span>
    </div>
  );
}

/** Conferência automática: o que a Central já verificou antes de liberar a transmissão. */
function Checagens({ p }: { p: PreviaTela }) {
  const tomador = p.problemas.filter((t) => linkDe(t) === "cliente");
  const cert = p.problemas.some((t) => /certificado/i.test(t));
  const itens: [boolean | null, string][] = [
    [!cert, cert ? "Certificado A1 não encontrado" : "Certificado A1 guardado"],
    [!tomador.length, tomador.length ? "Tomador com dados faltando" : "Tomador com CPF/CNPJ, endereço e e-mail"],
    [p.problemas.length ? null : !p.xsdErros.length, p.problemas.length ? "XML ainda não conferido com o XSD oficial (resolva o que falta)" : p.xsdErros.length ? "XML não passou no XSD oficial" : "XML conforme o XSD oficial"],
    [!p.notaExistente || ["rejeitada", "erro"].includes(p.notaExistente.status), p.notaExistente ? "Nova tentativa com o mesmo número (não duplica)" : "Sem nota anterior para esta fatura (não duplica)"],
  ];
  return (
    <ul className="checagens">
      {itens.map(([ok, t]) => <li key={t} className={ok === null ? "na" : ok ? "ok" : "bad"}>{ok === null ? "–" : ok ? "✓" : "!"} {t}</li>)}
    </ul>
  );
}

/** "Emitir NFS-e" / "Tentar novamente": prévia em etapas; só o "Transmitir" envia (em Produção, com EMITIR digitado). */
export function BotaoEmitir({ faturaId, rotulo = "Emitir NFS-e", classe = "mini" }: { faturaId: number; rotulo?: string; classe?: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [previa, setPrevia] = useState<PreviaTela | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [conferido, setConferido] = useState(false);
  const [palavra, setPalavra] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoTela | null>(null);

  async function abrir() {
    setAberto(true); setPrevia(null); setErro(null); setResultado(null); setConferido(false); setPalavra("");
    const p = await previaNotaAcao(faturaId).catch((e: Error) => ({ erro: e.message }));
    if ("erro" in p) setErro(p.erro); else setPrevia(p);
  }
  async function transmitir() {
    if (enviando) return;
    setEnviando(true);
    try { setResultado(await emitirNotaAcao(faturaId, palavra)); } catch (e) { setErro((e as Error).message); }
    setEnviando(false);
  }
  // a lista só é recarregada ao fechar, para o resultado continuar na tela
  const fechar = () => { setAberto(false); if (resultado) router.refresh(); };

  const pendencias = previa ? previa.problemas.length + previa.xsdErros.length : 0;
  const estado = estadoEmissao({ previa: !!previa, pendencias, conferido, enviando, resultado });
  const atual = etapaAtual(estado, !!previa?.problemas.some((t) => linkDe(t) === "cliente"));
  const producao = previa ? !previa.testes : false;
  const liberado = previa ? confirmacaoValida(previa.ambiente, palavra) : false;

  return (
    <>
      <button type="button" className={classe} onClick={abrir} style={{ whiteSpace: "nowrap" }}>{rotulo}</button>
      <Modal aberto={aberto} aoFechar={fechar} titulo="Emitir nota fiscal" largura={640}>
        {previa && <FaixaTestes testes={previa.testes} />}
        <ReguaEmissao atual={atual} estado={estado} />
        {!previa && !erro && <p className="muted">Montando os dados a partir da fatura…</p>}
        {erro && <div className="aviso erro">{erro}</div>}
        {previa && !resultado && !conferido && (<><ResumoPrevia p={previa} /><Checagens p={previa} /></>)}
        {previa && !resultado && conferido && (
          <>
            <dl className="previa-nota">
              <dt>Cliente</dt><dd>{previa.cliente}</dd>
              <dt>Valor</dt><dd><strong>{brl(previa.valorCentavos)}</strong></dd>
              <dt>DPS</dt><dd>série {previa.serie}, nº {previa.numero}</dd>
              <dt>Ambiente</dt><dd><span className={`tag ${producao ? "bad" : "info"}`}>{previa.nomeAmbiente}</span></dd>
            </dl>
            {producao && (
              <label style={{ marginTop: 12 }}>Para transmitir em Produção, digite {PALAVRA_PRODUCAO}
                <input value={palavra} onChange={(e) => setPalavra(e.target.value)} autoComplete="off" placeholder={PALAVRA_PRODUCAO} aria-label={`Digite ${PALAVRA_PRODUCAO}`} />
              </label>
            )}
            <p className="muted" style={{ fontSize: 13, margin: "10px 0 0" }}>A nota só aparece como Autorizada depois da resposta da Sefin Nacional.</p>
          </>
        )}
        {resultado?.ok && (
          <div className="aviso">Nota autorizada{resultado.numero ? ` (nº ${resultado.numero})` : ""}.{resultado.aviso ? ` ${resultado.aviso}` : ""}</div>
        )}
        {resultado && !resultado.ok && (
          <>
            <div className="aviso erro" style={{ marginBottom: 6 }}>{resultado.semResposta ? "A Sefin não respondeu. Nada foi reenviado; tente de novo mais tarde (a Central consulta antes)." : "A nota não foi autorizada."}</div>
            <ListaErros erros={resultado.erros} clienteId={previa?.clienteId} />
          </>
        )}
        <div className="acoes" style={{ marginTop: 14, justifyContent: "flex-end" }}>
          {resultado || !previa || !conferido
            ? <button type="button" className="sec" onClick={fechar}>{resultado ? "Fechar" : "Voltar"}</button>
            : <button type="button" className="sec" onClick={() => setConferido(false)} disabled={enviando}>Voltar</button>}
          {previa && !resultado && !conferido && (
            <button type="button" onClick={() => setConferido(true)} disabled={!podeEmitir(previa)}>Conferi, seguir</button>
          )}
          {previa && !resultado && conferido && (
            <button type="button" className={producao ? "perigo" : ""} onClick={transmitir} disabled={!liberado || enviando}>
              {enviando ? "Transmitindo…" : "Transmitir"}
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
  const [palavra, setPalavra] = useState("");

  async function abrir() {
    setPalavra("");
    const ids = [...document.querySelectorAll<HTMLInputElement>(`input[name=nota_ids][form="${form}"]:checked`)].map((i) => Number(i.value));
    setAberto(true); setResultados(null); setPrevias(null);
    if (!ids.length) { setPrevias([]); return; }
    setPrevias(await previasLoteAcao(ids));
  }
  const prontas = (previas ?? []).filter((p): p is PreviaTela => !("erro" in p) && podeEmitir(p));
  const total = prontas.reduce((t, p) => t + p.valorCentavos, 0);
  const producaoLote = prontas.some((p) => !p.testes);

  async function confirmar() {
    setEnviando(true);
    setResultados(await emitirLoteAcao(prontas.map((p) => p.faturaId), palavra));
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
                    : <><span className="tag warn">Fica de fora</span><div className="muted" style={{ fontSize: 13 }}>Falta: {[...p.problemas, ...p.xsdErros].join("; ")}</div></>}</td>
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
          {!resultados && prontas.length > 0 && producaoLote && (
            <input value={palavra} onChange={(e) => setPalavra(e.target.value)} autoComplete="off" placeholder={`Digite ${PALAVRA_PRODUCAO}`} aria-label={`Digite ${PALAVRA_PRODUCAO} para transmitir em Produção`} size={14} />
          )}
          {!resultados && prontas.length > 0 && (
            <button type="button" className={producaoLote ? "perigo" : ""} onClick={confirmar} disabled={enviando || !confirmacaoValida(producaoLote ? "1" : "2", palavra)}>
              {enviando ? "Enviando…" : `Confirmar emissão de ${plural(prontas.length, "nota")} · ${brl(total)}`}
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
export function MenuNota({ nota, mensagem, whatsapp, email, prazo, envio }: {
  nota: { id: number; chave: string | null; numero: string | null; status: string };
  mensagem: string; whatsapp: string | null; email: string | null; prazo: string; envio?: DadosEnvio | null;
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
      <MenuMais rotulo="Ações da nota">
          <a href={`/nfse/${nota.id}/danfse`} target="_blank" rel="noopener noreferrer">Baixar DANFSe (PDF)</a>
          <a href={`/nfse/${nota.id}/xml`}>Baixar XML</a>
          {nota.chave && <Copiar texto={nota.chave} rotulo="Copiar chave de acesso" />}
          {emitida && whatsapp && <a href={`https://wa.me/${whatsapp}?text=${encodeURIComponent(mensagem)}`} target="_blank" rel="noopener noreferrer">Abrir mensagem no WhatsApp ↗</a>}
          {emitida && envio && <EnviarWhats texto={mensagem} telefone={whatsapp} envio={{ ...envio, anexo: { tipo: "danfse", id: nota.id, rotulo: "o DANFSe" } }} />}
          {emitida && email && <a href={`mailto:${email}?subject=${encodeURIComponent(`Nota fiscal${nota.numero ? ` nº ${nota.numero}` : ""}`)}&body=${encodeURIComponent(mensagem)}`}>Abrir e-mail</a>}
          {emitida && <Copiar texto={mensagem} rotulo="Copiar mensagem" />}
          {emitida && <button type="button" className="mini perigo" onClick={() => { setCancelar(true); setRes(null); }}>Cancelar nota…</button>}
      </MenuMais>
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
            <p className="muted" style={{ fontSize: 13, margin: "4px 0 0" }}>{texto.trim().length}/255</p>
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
