import { BotaoConfirmar } from "@/components/acoes";
import { Ajuda } from "@/components/ui";
import { arquivosConfirmados, arquivosParaConferir, itensPendentes, TIPOS_ARQUIVO, type ArquivoRecebido } from "@/lib/arquivos-recebidos";
import { getDb } from "@/lib/db";
import { sistemaZapflow } from "@/lib/fechados";
import { dataBR } from "@/lib/util";
import { arquivosLoteAcao, buscarArquivosAcao } from "../acoes-documentos";

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const ORIGEM: Record<string, string> = { zapflow: "WhatsApp", portal: "Portal" };

/**
 * Documentos › Arquivos recebidos: o que os clientes mandaram pelo WhatsApp (ZapFlow) e pelo Portal.
 * A Central sugere cliente, tipo e o item do checklist; você confere e confirma em lote. Guias seguem para Obrigações › Guias.
 */
export function AbaArquivos({ editar, mes }: { editar: boolean; mes: string }) {
  const db = getDb();
  const fila = arquivosParaConferir(db);
  const feitos = arquivosConfirmados(db, 20);
  const clientes = db.prepare(`SELECT id, nome FROM clientes WHERE ativo = 1 ORDER BY nome`).all() as { id: number; nome: string }[];
  const zap = !!sistemaZapflow(db);

  return (<>
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="barra" style={{ marginBottom: fila.length ? 8 : 0 }}>
        <h2 style={{ margin: 0 }}>{fila.length ? `Conferir ${fila.length} arquivo(s)` : "Nada para conferir"} <Ajuda texto="Arquivos que os clientes mandaram pelo WhatsApp (ZapFlow) ou pelo Portal. A Central sugere o cliente (pelo CNPJ ou telefone), o tipo e o item do checklist do mês. Ao confirmar, o item fica recebido; guia vai para Obrigações › Guias (para conferir); extrato fica disponível para a conciliação do Cz." /></h2>
        {editar && zap && <form action={buscarArquivosAcao}><button type="submit" className={fila.length ? "sec" : ""}>Buscar no WhatsApp</button></form>}
      </div>
      {fila.length > 0 && (
        <form action={arquivosLoteAcao}>
          {fila.map((a) => <Conferir key={a.id} a={a} clientes={clientes} mes={mes} />)}
          {editar && <div className="acoes">
            <button type="submit" name="acao" value="confirmar">Confirmar marcados</button>
            <BotaoConfirmar rotulo="Descartar marcados" classe="sec" name="acao" value="descartar" titulo="Descartar arquivos"
              texto="Os arquivos marcados serão apagados da Central. Nada é avisado ao cliente." confirmar="Descartar" />
          </div>}
        </form>
      )}
      {!zap && <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>Conecte o ZapFlow em Integrações para buscar os arquivos do WhatsApp.</p>}
    </div>

    {feitos.length > 0 && (
      <details className="card">
        <summary>Confirmados recentemente ({feitos.length})</summary>
        <div className="tabela"><table>
          <thead><tr><th>Recebido</th><th>Cliente</th><th>Arquivo</th><th>Tipo</th><th>De onde</th></tr></thead>
          <tbody>{feitos.map((a) => (
            <tr key={a.id}>
              <td>{dataBR(a.recebido_em.slice(0, 10))}</td>
              <td>{a.cliente}</td>
              <td><a href={`/documentos/arquivos/${a.id}`} target="_blank" rel="noopener noreferrer">{a.nome}</a></td>
              <td>{TIPOS_ARQUIVO[a.tipo ?? "outro"]}{a.guia_id ? <span className="muted"> · foi para Guias</span> : null}</td>
              <td>{ORIGEM[a.origem]}</td>
            </tr>))}
          </tbody>
        </table></div>
      </details>
    )}
  </>);
}

function Conferir({ a, clientes, mes }: { a: ArquivoRecebido; clientes: { id: number; nome: string }[]; mes: string }) {
  const itens = a.cliente_id ? itensPendentes(getDb(), a.cliente_id, mes) : [];
  return (
    <div className="guia-conferir">
      <div className="barra">
        <label className="check" style={{ margin: 0 }}>
          <input type="checkbox" name="sel" value={a.id} defaultChecked={!!(a.cliente_id && a.tipo && a.tipo !== "outro")} /> <strong>{a.nome}</strong>
        </label>
        <span className="acoes">
          <span className="muted" style={{ fontSize: 13 }}>{ORIGEM[a.origem]} · {dataBR(a.recebido_em.slice(0, 10))} · {kb(a.tamanho)}</span>
          <a className="btn sec mini" href={`/documentos/arquivos/${a.id}`} target="_blank" rel="noopener noreferrer">Abrir ↗</a>
        </span>
      </div>
      {a.legenda && <p className="muted" style={{ margin: "4px 0 0" }}>“{a.legenda}”</p>}
      {!a.cliente_id && <ul className="guia-avisos"><li>{a.telefone ? `o telefone ${a.telefone} não bate com um cliente só` : "não sei de quem é"}: escolha o cliente</li></ul>}
      <div className="campos">
        <label className="campo">Cliente
          <select name={`cliente_${a.id}`} defaultValue={a.cliente_id ?? ""}>
            <option value="">— escolha —</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </label>
        <label className="campo">Tipo
          <select name={`tipo_${a.id}`} defaultValue={a.tipo ?? ""}>
            {Object.entries(TIPOS_ARQUIVO).map(([k, r]) => <option key={k} value={k}>{r}</option>)}
          </select>
        </label>
        {itens.length > 0 ? (
          <label className="campo">Marca no checklist
            <select name={`item_${a.id}`} defaultValue={a.item_id ?? ""}>
              <option value="">nenhum</option>
              {itens.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}
            </select>
          </label>
        ) : <span className="campo">Marca no checklist<span className="muted" style={{ fontWeight: 400 }}>{a.cliente_id ? "nada pendente" : "—"}</span></span>}
      </div>
    </div>
  );
}
