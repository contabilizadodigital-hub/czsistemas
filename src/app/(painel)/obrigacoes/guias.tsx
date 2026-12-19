import Link from "next/link";
import { BotaoConfirmar, MenuMais } from "@/components/acoes";
import { Copiar } from "@/components/cobranca";
import { PedidoTexto } from "@/components/documentos";
import { EnviarGuias } from "@/components/guias";
import { Ajuda } from "@/components/ui";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { getDb } from "@/lib/db";
import { sistemaZapflow } from "@/lib/fechados";
import { guiasConfirmadas, guiasParaConferir, mensagemDaGuia, obrigacoesCandidatas, TIPOS_GUIA, type Guia } from "@/lib/guias";
import { brl, dataBR, nomeMes } from "@/lib/util";
import { enviosDasGuias } from "@/lib/fechamento";
import { envioGuiaAcao, excluirGuiaAcao, guiasLoteAcao } from "../acoes-obrigacoes";

const reais = (c: number | null) => (c ? (c / 100).toFixed(2).replace(".", ",") : "");
const nomeGuia = (g: Pick<Guia, "tipo" | "competencia">) =>
  `${TIPOS_GUIA[g.tipo ?? ""] ?? "Guia"}${g.competencia ? ` ${g.competencia.slice(5, 7)}/${g.competencia.slice(0, 4)}` : ""}`;

/**
 * Obrigações › Guias. 1) enviar os PDFs; 2) conferir o que a Central leu e confirmar em lote;
 * 3) guias do mês prontas para mandar ao cliente. Nada é enviado sozinho.
 */
export function AbaGuias({ editar, mes, g: aberta }: { editar: boolean; mes: string; g?: string }) {
  const db = getDb();
  const conferir = guiasParaConferir(db);
  const confirmadas = guiasConfirmadas(db, mes);
  const enviadas = enviosDasGuias(db);
  const clientes = db.prepare(`SELECT id, nome FROM clientes WHERE ativo = 1 ORDER BY nome`).all() as { id: number; nome: string }[];
  const sel = aberta ? confirmadas.find((x) => String(x.id) === aberta) : undefined;
  const aqui = `/obrigacoes?mes=${mes}&aba=guias`;

  return (<>
    {editar && conferir.length === 0 && (
      <div className="card" style={{ marginBottom: 16 }}>
        <h2>Enviar guias <Ajuda texto="Baixe os PDFs nos portais oficiais (PGDAS-D, Sicalc, DCTFWeb, FGTS Digital, SEFAZ, prefeitura) e arraste aqui. A Central sugere cliente, competência, valor, vencimento e código; o que não conseguir ler fica em branco para você preencher." /></h2>
        <EnviarGuias voltar={aqui} />
      </div>
    )}

    {conferir.length > 0 && (
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="barra" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Conferir {conferir.length} guia(s) <Ajuda texto="Abra o PDF e confira cada campo. Ao confirmar, a guia fica pronta para enviar e a obrigação ligada passa para “em andamento” (guia gerada)." /></h2>
        </div>
        <form action={guiasLoteAcao}>
          {conferir.map((g) => <Conferir key={g.id} g={g} clientes={clientes} />)}
          {editar && <div className="acoes">
            <button type="submit" name="acao" value="confirmar">Confirmar marcadas</button>
            <BotaoConfirmar rotulo="Descartar marcadas" classe="sec" name="acao" value="descartar" titulo="Descartar guias"
              texto="As guias marcadas e os PDFs delas serão apagados da Central. Nada foi enviado a ninguém." confirmar="Descartar" />
          </div>}
        </form>
      </div>
    )}

    {sel && (
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="barra" style={{ marginBottom: 8 }}>
          <div>
            <h2 style={{ marginBottom: 2 }}>Enviar {nomeGuia(sel)} para {sel.cliente}</h2>
            <p className="muted" style={{ margin: 0 }}>{sel.valor_centavos ? brl(sel.valor_centavos) : "—"} · vencimento {dataBR(sel.vencimento)}</p>
          </div>
          <Link className="btn sec" href={aqui}>Fechar</Link>
        </div>
        <PedidoTexto key={sel.id} inicial={mensagemDaGuia(sel, brl, dataBR)} telefone={telefoneWhatsApp(sel.telefone)}
          zap={sistemaZapflow(db) ? { origem: "guias", nome: sel.cliente ?? "", clienteId: sel.cliente_id, documento: sel.documento,
            anexo: { tipo: "guia", id: sel.id, rotulo: "a guia" } } : null} />
      </div>
    )}

    <div className="card">
      <h2>Guias com vencimento em {nomeMes(mes)}</h2>
      {confirmadas.length === 0 ? <p className="muted">Nenhuma guia confirmada com vencimento neste mês.</p> : (
        <div className="tabela"><table>
          <thead><tr><th>Vencimento</th><th>Cliente</th><th>Guia</th><th className="num">Valor</th><th>Obrigação</th><th>Envio</th><th></th></tr></thead>
          <tbody>
            {confirmadas.map((g) => (
              <tr key={g.id}>
                <td>{g.vencimento ? dataBR(g.vencimento) : "—"}</td>
                <td>{g.cliente}</td>
                <td>{nomeGuia(g)}</td>
                <td className="num">{g.valor_centavos ? brl(g.valor_centavos) : "—"}</td>
                <td>{g.obrigacao ? <span className="tag info">Guia gerada · {g.obrigacao}</span> : <span className="muted">—</span>}</td>
                <td>{enviadas.has(g.id) ? <span className="tag ok">Enviada {dataBR(enviadas.get(g.id)!.slice(0, 10)).slice(0, 5)}</span> : <span className="tag warn">A enviar</span>}</td>
                <td>
                  <div className="acoes" style={{ justifyContent: "flex-end" }}>
                    <Link className="btn mini" href={`${aqui}&g=${g.id}`}>Enviar</Link>
                    <MenuMais>
                      <a href={`/obrigacoes/guias/${g.id}`} target="_blank" rel="noopener noreferrer">Abrir PDF</a>
                      {g.linha_digitavel && <Copiar texto={g.linha_digitavel} rotulo="Copiar linha digitável" />}
                      {g.pix && <Copiar texto={g.pix} rotulo="Copiar Pix" />}
                      {editar && <form action={envioGuiaAcao}>
                        <input type="hidden" name="id" value={g.id} /><input type="hidden" name="voltar" value={aqui} />
                        {enviadas.has(g.id) && <input type="hidden" name="desfazer" value="1" />}
                        <button type="submit">{enviadas.has(g.id) ? "Desfazer “enviada”" : "Marcar como enviada"}</button>
                      </form>}
                      {editar && <form action={excluirGuiaAcao}>
                        <input type="hidden" name="id" value={g.id} /><input type="hidden" name="voltar" value={aqui} />
                        <BotaoConfirmar rotulo="Excluir guia…" titulo="Excluir guia" texto={<>A guia {nomeGuia(g)} de <strong>{g.cliente}</strong> e o PDF serão apagados da Central. A obrigação continua como está.</>} confirmar="Excluir" />
                      </form>}
                    </MenuMais>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {editar && conferir.length > 0 && <details style={{ marginTop: 12 }}><summary>Enviar mais guias</summary><EnviarGuias voltar={aqui} compacto /></details>}
    </div>
  </>);
}

function Conferir({ g, clientes }: { g: Guia; clientes: { id: number; nome: string }[] }) {
  const db = getDb();
  const cand = obrigacoesCandidatas(db, g.cliente_id, g.tipo, g.competencia);
  const completo = !!(g.cliente_id && g.tipo && g.vencimento && g.valor_centavos);
  return (
    <div className="guia-conferir">
      <div className="barra">
        <label className="check" style={{ margin: 0 }}>
          <input type="checkbox" name="sel" value={g.id} defaultChecked={completo} /> <strong>{g.arquivo_nome}</strong>
        </label>
        <span className="acoes">
          {g.pix && <span className="tag ok">Pix lido</span>}
          <a className="btn sec mini" href={`/obrigacoes/guias/${g.id}`} target="_blank" rel="noopener noreferrer">Abrir PDF ↗</a>
        </span>
      </div>
      {g.avisos.length > 0 && <ul className="guia-avisos">{g.avisos.map((a) => <li key={a}>{a}</li>)}</ul>}
      <div className="campos">
        <label className="campo">Cliente
          <select name={`cliente_${g.id}`} defaultValue={g.cliente_id ?? ""}>
            <option value="">— escolha —</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </label>
        <label className="campo">Guia
          <select name={`tipo_${g.id}`} defaultValue={g.tipo ?? ""}>
            <option value="">— escolha —</option>
            {Object.entries(TIPOS_GUIA).map(([k, r]) => <option key={k} value={k}>{r}</option>)}
          </select>
        </label>
        <label className="campo">Competência<input type="month" name={`competencia_${g.id}`} defaultValue={g.competencia ?? ""} /></label>
        <label className="campo">Valor (R$)<input name={`valor_${g.id}`} defaultValue={reais(g.valor_centavos)} inputMode="decimal" size={10} /></label>
        <label className="campo">Vencimento<input type="date" name={`vencimento_${g.id}`} defaultValue={g.vencimento ?? ""} /></label>
        {cand.length > 1 ? (
          <label className="campo">Obrigação
            <select name={`obrigacao_${g.id}`} defaultValue="">
              <option value="">nenhuma</option>
              {cand.map((o) => <option key={o.id} value={o.id}>{o.sigla} {o.competencia}</option>)}
            </select>
          </label>
        ) : <span className="campo">Obrigação<span className="muted" style={{ fontWeight: 400 }}>{cand[0] ? `${cand[0].sigla} ${cand[0].competencia}` : "nenhuma achada"}</span></span>}
        <label className="campo largo">Linha digitável (código de barras)
          <input name={`linha_${g.id}`} defaultValue={g.linha_digitavel ?? ""} placeholder="em branco se a guia só tiver Pix" />
        </label>
      </div>
    </div>
  );
}
