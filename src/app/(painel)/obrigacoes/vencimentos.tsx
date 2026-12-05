import Link from "next/link";
import { BotaoConfirmar } from "@/components/acoes";
import { lerConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { hoje, dataBR } from "@/lib/util";
import { listaVencimentos, TIPOS_VENCIMENTO, type TipoVencimento, type Vencimento } from "@/lib/vencimentos";
import { incluirVencimentoAcao, removerVencimentoAcao, renovarVencimentoAcao } from "../acoes-obrigacoes";

const quando = (v: Vencimento) =>
  v.tipo === "contrato" && v.dias <= 0 ? "reajuste devido" : v.dias < 0 ? `vencido há ${-v.dias} dia(s)` : v.dias === 0 ? "vence hoje" : `em ${v.dias} dia(s)`;
const tom = (v: Vencimento) => (v.faixa === "vencido" || v.faixa === 7 ? "bad" : v.faixa === 15 ? "warn" : v.faixa === 30 ? "info" : "");

/** Obrigações › Vencimentos: uma lista por data. Abre nos próximos 30 dias (e os vencidos). */
export function AbaVencimentos({ editar, tipo, ver }: { editar: boolean; tipo?: string; ver?: string }) {
  const db = getDb();
  const t = tipo && tipo in TIPOS_VENCIMENTO ? (tipo as TipoVencimento) : undefined;
  const todos = ver === "todos";
  const lista = listaVencimentos(db, hoje(), { tipo: t, dias: todos ? undefined : 30, indicePct: lerConfig(db, "indice_reajuste_pct") });
  const clientes = db.prepare(`SELECT id, nome FROM clientes ORDER BY nome`).all() as { id: number; nome: string }[];
  const link = (k: Record<string, string | undefined>) => {
    const q = new URLSearchParams({ aba: "vencimentos", ...(t ? { tipo: t } : {}), ...(todos ? { ver: "todos" } : {}) });
    for (const [a, b] of Object.entries(k)) b ? q.set(a, b) : q.delete(a);
    return `/obrigacoes?${q}`;
  };

  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="barra" style={{ marginBottom: 8 }}>
          <div className="abas" style={{ margin: 0 }}>
            <Link className={!t ? "ativa" : ""} href={link({ tipo: undefined })}>Todos</Link>
            {(Object.keys(TIPOS_VENCIMENTO) as TipoVencimento[]).map((k) => (
              <Link key={k} className={t === k ? "ativa" : ""} href={link({ tipo: k })}>{TIPOS_VENCIMENTO[k]}</Link>
            ))}
          </div>
          <div className="abas" style={{ margin: 0 }}>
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
                {editar && <td>
                  {v.origem === "cadastro" ? (
                    <div className="acoes">
                      <form action={renovarVencimentoAcao} className="linha">
                        <input type="hidden" name="id" value={v.id!} />
                        <input type="date" name="vence_em" required aria-label={`Nova data de ${v.descricao}`} style={{ width: 150 }} />
                        <button className="mini" type="submit">Renovado</button>
                      </form>
                      <form action={removerVencimentoAcao}>
                        <input type="hidden" name="id" value={v.id!} />
                        <BotaoConfirmar rotulo="Remover" classe="mini sec" titulo="Tirar da lista" confirmar="Remover"
                          texto={`"${v.descricao}" sai da lista de vencimentos e deixa de gerar aviso.`} />
                      </form>
                    </div>
                  ) : <Link className="btn mini sec" href={v.href}>{v.tipo === "contrato" ? "Ver reajuste" : "Atualizar"}</Link>}
                </td>}
              </tr>))}
            </tbody>
          </table></div>
        )}
      </div>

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
