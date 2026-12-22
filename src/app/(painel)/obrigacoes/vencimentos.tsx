import Link from "next/link";
import { BotaoConfirmar, BotaoJanela, MenuMais } from "@/components/acoes";
import { EnviarGuias } from "@/components/guias";
import { Ajuda } from "@/components/ui";
import { certidoesParaConferir, pdfsDosVencimentos, TIPOS_CERTIDAO, type Certidao } from "@/lib/certidoes";
import { lerConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { hoje, dataBR, plural } from "@/lib/util";
import { listaVencimentos, TIPOS_VENCIMENTO, type TipoVencimento, type Vencimento } from "@/lib/vencimentos";
import { certidoesLoteAcao, incluirVencimentoAcao, removerVencimentoAcao, renovarVencimentoAcao } from "../acoes-obrigacoes";

const quando = (v: Vencimento) =>
  v.tipo === "contrato" && v.dias <= 0 ? "reajuste devido" : v.dias < 0 ? `vencido há ${plural(-v.dias, "dia")}` : v.dias === 0 ? "vence hoje" : `em ${plural(v.dias, "dia")}`;
const tom = (v: Vencimento) => (v.faixa === "vencido" || v.faixa === 7 ? "bad" : v.faixa === 15 ? "warn" : v.faixa === 30 ? "info" : "");

/** Obrigações › Vencimentos: uma lista por data. Abre nos próximos 30 dias (e os vencidos). */
export function AbaVencimentos({ editar, tipo, ver }: { editar: boolean; tipo?: string; ver?: string }) {
  const db = getDb();
  const t = tipo && tipo in TIPOS_VENCIMENTO ? (tipo as TipoVencimento) : undefined;
  const todos = ver === "todos";
  const lista = listaVencimentos(db, hoje(), { tipo: t, dias: todos ? undefined : 30, indicePct: lerConfig(db, "indice_reajuste_pct") });
  const clientes = db.prepare(`SELECT id, nome FROM clientes ORDER BY nome`).all() as { id: number; nome: string }[];
  const conferir = editar ? certidoesParaConferir(db) : [];
  const pdfs = pdfsDosVencimentos(db);
  const link = (k: Record<string, string | undefined>) => {
    const q = new URLSearchParams({ aba: "vencimentos", ...(t ? { tipo: t } : {}), ...(todos ? { ver: "todos" } : {}) });
    for (const [a, b] of Object.entries(k)) b ? q.set(a, b) : q.delete(a);
    return `/obrigacoes?${q}`;
  };

  return (
    <>
      {conferir.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>Conferir {plural(conferir.length, "certidão")} <Ajuda texto="Abra o PDF e confira o cliente, a certidão e a validade. Ao salvar, entra em Vencimentos e a Central avisa com 30, 15 e 7 dias. Se o cliente já tinha a mesma certidão na lista, vale como renovação." /></h2>
          <form action={certidoesLoteAcao}>
            {conferir.map((c) => <ConferirCertidao key={c.id} c={c} clientes={clientes} />)}
            <div className="acoes">
              <button type="submit" name="acao" value="salvar">Salvar em Vencimentos</button>
              <BotaoConfirmar rotulo="Descartar marcadas" classe="sec" name="acao" value="descartar" titulo="Descartar certidões"
                texto="As certidões marcadas e os PDFs delas serão apagados da Central." confirmar="Descartar" />
            </div>
          </form>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="barra" style={{ marginBottom: 8 }}>
          <div className="abas" style={{ margin: 0 }}>
            <Link className={!t ? "ativa" : ""} href={link({ tipo: undefined })}>Todos</Link>
            {(Object.keys(TIPOS_VENCIMENTO) as TipoVencimento[]).map((k) => (
              <Link key={k} className={t === k ? "ativa" : ""} href={link({ tipo: k })}>{TIPOS_VENCIMENTO[k]}</Link>
            ))}
          </div>
          <div className="alternar">
            <Link className={!todos ? "ativa" : ""} href={link({ ver: undefined })}>Próximos 30 dias</Link>
            <Link className={todos ? "ativa" : ""} href={link({ ver: "todos" })}>Ver todos</Link>
          </div>
        </div>
        {lista.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nada vencendo{todos ? "" : " nos próximos 30 dias"}.</p> : (
          <div className="tabela"><table>
            <thead><tr><th>Vence</th><th>Tipo</th><th>De quem</th><th>O quê</th>{editar && <th />}</tr></thead>
            <tbody>{lista.map((v) => (
              <tr key={v.chave}>
                <td>{dataBR(v.vence_em)}<div><span className={`tag ${tom(v)}`}>{quando(v)}</span></div></td>
                <td>{TIPOS_VENCIMENTO[v.tipo]}</td>
                <td>{v.cliente_id ? <Link href={`/clientes?id=${v.cliente_id}`}>{v.cliente}</Link> : <span className="muted">Escritório</span>}</td>
                <td>{v.descricao}{v.orgao && <span className="muted"> · {v.orgao}</span>}{v.observacao && <div className="muted" style={{ fontSize: 13 }}>{v.observacao}</div>}</td>
                {editar && <td className="col-acao">
                  {v.origem === "cadastro" ? (
                    <div className="acoes">
                      {pdfs.has(v.id!) && <a className="btn mini sec" href={`/obrigacoes/certidoes/${pdfs.get(v.id!)}`} target="_blank" rel="noopener noreferrer">PDF ↗</a>}
                      <BotaoJanela rotulo="Renovar" titulo={`Renovar: ${v.descricao}`} largura={420}>
                        <form action={renovarVencimentoAcao}>
                          <input type="hidden" name="id" value={v.id!} />
                          <label className="campo">Nova data de vencimento<input type="date" name="vence_em" required /></label>
                          <div className="acoes janela-pe"><button type="submit">Salvar nova data</button></div>
                        </form>
                      </BotaoJanela>
                      <MenuMais>
                        <form action={removerVencimentoAcao}>
                          <input type="hidden" name="id" value={v.id!} />
                          <BotaoConfirmar rotulo="Remover" classe="mini sec" titulo="Tirar da lista" confirmar="Remover"
                            texto={`"${v.descricao}" sai da lista de vencimentos e deixa de gerar aviso.`} />
                        </form>
                      </MenuMais>
                    </div>
                  ) : <Link className="btn mini sec" href={v.href}>{v.tipo === "contrato" ? "Ver reajuste" : "Atualizar"}</Link>}
                </td>}
              </tr>))}
            </tbody>
          </table></div>
        )}
      </div>

      {editar && (
        <details className="card" style={{ marginBottom: 16 }} open={t === "certidao" && conferir.length === 0 ? true : undefined}>
          <summary>Enviar certidões (CND, CRF, CNDT, situação fiscal)</summary>
          <EnviarGuias voltar="/obrigacoes?aba=vencimentos&tipo=certidao" acao="/obrigacoes/certidoes" compacto textos={{
            arraste: "Arraste os PDFs das certidões aqui", dica: "ou clique para escolher (CND federal, estadual, municipal, CRF do FGTS, CNDT, relatório de situação fiscal)",
            botao: "Ler certidões", lendo: "Lendo as certidões…", limite: "No máximo 20 certidões por vez." }} />
          <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>A Central lê o cliente e a validade; você confere e salva. O que não conseguir ler fica em branco.</p>
        </details>
      )}

      {editar && (
        <details className="card">
          <summary>Incluir vencimento</summary>
          <form action={incluirVencimentoAcao} className="linha campos">
            {todos && <input type="hidden" name="ver" value="todos" />}
            <label>De quem<select name="cliente_id" defaultValue="0">
              <option value="0">Escritório</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select></label>
            <label>Tipo<select name="tipo" defaultValue={t ?? "certificado"}>
              {(Object.keys(TIPOS_VENCIMENTO) as TipoVencimento[]).map((k) => <option key={k} value={k}>{TIPOS_VENCIMENTO[k]}</option>)}
            </select></label>
            <label>Descrição<input name="descricao" required maxLength={120} placeholder="ex.: Procuração e-CAC" /></label>
            <label>Órgão<input name="orgao" maxLength={60} placeholder="ex.: Receita Federal" style={{ width: 160 }} /></label>
            <label>Vence em<input type="date" name="vence_em" required /></label>
            <button type="submit">Incluir</button>
          </form>
          <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>Os certificados do escritório (nota fiscal e Inter) e os reajustes entram sozinhos. A Central avisa no Painel com 30, 15 e 7 dias.</p>
        </details>
      )}
    </>
  );
}

function ConferirCertidao({ c, clientes }: { c: Certidao; clientes: { id: number; nome: string }[] }) {
  const completo = !!(c.cliente_id && c.tipo && c.validade && c.situacao !== "positiva");
  return (
    <div className="guia-conferir">
      <div className="barra">
        <label className="check" style={{ margin: 0 }}>
          <input type="checkbox" name="sel" value={c.id} defaultChecked={completo} /> <strong>{c.arquivo_nome}</strong>
        </label>
        <span className="acoes">
          {c.situacao === "positiva_efeito_negativa" && <span className="tag warn">Positiva com efeitos de negativa</span>}
          {c.situacao === "positiva" && <span className="tag bad">Positiva</span>}
          <a className="btn sec mini" href={`/obrigacoes/certidoes/${c.id}`} target="_blank" rel="noopener noreferrer">Abrir PDF ↗</a>
        </span>
      </div>
      {c.avisos.length > 0 && <ul className="guia-avisos">{c.avisos.map((a) => <li key={a}>{a}</li>)}</ul>}
      <div className="campos">
        <label className="campo">Cliente
          <select name={`cliente_${c.id}`} defaultValue={c.cliente_id ?? ""}>
            <option value="">— escolha —</option>
            {clientes.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
        </label>
        <label className="campo">Certidão
          <select name={`tipo_${c.id}`} defaultValue={c.tipo ?? ""}>
            <option value="">— escolha —</option>
            {Object.entries(TIPOS_CERTIDAO).map(([k, r]) => <option key={k} value={k}>{r.nome}</option>)}
          </select>
        </label>
        {c.emitida_em && <span className="campo">Emitida em<span className="muted" style={{ fontWeight: 400 }}>{dataBR(c.emitida_em)}</span></span>}
        <label className="campo">{c.tipo === "situacao" ? "Consultar de novo em" : "Válida até"}<input type="date" name={`validade_${c.id}`} defaultValue={c.validade ?? ""} /></label>
      </div>
    </div>
  );
}
