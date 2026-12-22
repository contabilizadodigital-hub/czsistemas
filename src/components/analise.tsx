import Link from "next/link";
import type { carteiraPorRegime, concentracao, equilibrio, inadimplenciaPorIdade, movimento } from "@/lib/analise";
import { brl, dataBR, plural } from "@/lib/util";

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function PainelEquilibrio({ e }: { e: ReturnType<typeof equilibrio> }) {
  const largFat = e.custos ? Math.min(100, (e.faturado / Math.max(e.custos, e.faturado)) * 100) : 100;
  const largCus = e.custos ? Math.min(100, (e.custos / Math.max(e.custos, e.faturado)) * 100) : 0;
  return (
    <div className="card">
      <h2>Ponto de equilíbrio do mês</h2>
      {e.custos === 0 && e.faturado === 0 ? <p className="muted">Sem lançamentos neste mês.</p> : (
        <>
          <p style={{ marginTop: 0 }}>
            {e.falta > 0
              ? <span className="neg">Faltam <strong>{brl(e.falta)}</strong> de faturamento para cobrir os custos do mês.</span>
              : <span className="pos">O faturamento cobre os custos. Margem de <strong>{pct(e.margem)}</strong>.</span>}
          </p>
          <div style={{ display: "grid", gap: 8 }}>
            <div>
              <div className="barra" style={{ margin: "0 0 3px" }}><span>Faturado</span><span className="num">{brl(e.faturado)}</span></div>
              <div className="bar-h"><span style={{ width: `${largFat}%`, background: "var(--primary)" }} /></div>
            </div>
            <div>
              <div className="barra" style={{ margin: "0 0 3px" }}><span>Custos (despesas do mês)</span><span className="num">{brl(e.custos)}</span></div>
              <div className="bar-h"><span style={{ width: `${largCus}%`, background: "#ef4444" }} /></div>
            </div>
            <div>
              <div className="barra" style={{ margin: "0 0 3px" }}><span>Recebido × custos</span><span className="num">{pct(e.cobertura)}</span></div>
              <div className="bar-h"><span style={{ width: `${e.cobertura * 100}%`, background: "var(--ok)" }} /></div>
            </div>
          </div>
          <p className="muted" style={{ margin: "10px 0 0" }}>
            {e.diaCoberto ? `O que entrou no caixa cobriu os custos em ${dataBR(e.diaCoberto)}.` : "O caixa do mês ainda não cobriu os custos."}
          </p>
        </>
      )}
    </div>
  );
}

export function PainelAtrasos({ a }: { a: ReturnType<typeof inadimplenciaPorIdade> }) {
  const cores = ["#fbbf24", "#fb923c", "#f87171", "#dc2626"];
  return (
    <div className="card">
      <h2>Atrasos por idade</h2>
      {a.total === 0 ? <p className="muted">Nenhum honorário em atraso.</p> : (
        <>
          <div className="grid" style={{ gridTemplateColumns: "repeat(4, 1fr)", gap: 8, marginBottom: 12 }}>
            {a.faixas.map((f, i) => (
              <div key={f.id} style={{ borderTop: `3px solid ${cores[i]}`, paddingTop: 6 }}>
                <div className="muted" style={{ fontSize: 13 }}>{f.nome}</div>
                <div className="num" style={{ textAlign: "left", fontWeight: 650 }}>{brl(f.valor)}</div>
                <div className="muted" style={{ fontSize: 13 }}>{plural(f.quantidade, "fatura")}</div>
              </div>
            ))}
          </div>
          <div className="tabela"><table><tbody>
            {a.clientes.slice(0, 6).map((c) => (
              <tr key={c.cliente_id}>
                <td><Link href={`/clientes?id=${c.cliente_id}`}>{c.nome}</Link><div className="muted">{plural(c.faturas, "fatura")}, desde {dataBR(c.maisAntigo)}</div></td>
                <td className={c.dias > 30 ? "neg" : ""}>{c.dias} dias</td>
                <td className="num neg">{brl(c.valor)}</td>
              </tr>
            ))}
          </tbody></table></div>
        </>
      )}
    </div>
  );
}

export function PainelConcentracao({ c }: { c: ReturnType<typeof concentracao> }) {
  const max = c.clientes[0]?.parte ?? 1;
  return (
    <div className="card">
      <h2>Concentração da carteira</h2>
      {c.clientes.length === 0 ? <p className="muted">Sem clientes com honorário ativo.</p> : (
        <>
          {c.alerta ? <div className="aviso erro" style={{ marginBottom: 10 }}>{c.alerta}</div>
            : <p className="muted" style={{ marginTop: 0 }}>Receita bem distribuída entre os clientes.</p>}
          {c.clientes.slice(0, 6).map((x) => (
            <div key={x.id} style={{ marginBottom: 8 }}>
              <div className="barra" style={{ margin: "0 0 3px" }}>
                <Link href={`/clientes?id=${x.id}`}>{x.nome}</Link>
                <span className="num">{brl(x.mensal)} · {pct(x.parte)}</span>
              </div>
              <div className="bar-h"><span style={{ width: `${(x.parte / max) * 100}%`, background: "var(--primary)" }} /></div>
            </div>
          ))}
          <p className="muted" style={{ margin: "8px 0 0" }}>{c.clientes.length} clientes · honorário médio {brl(c.media)}/mês</p>
        </>
      )}
    </div>
  );
}

export function PainelRegime({ r, m }: { r: ReturnType<typeof carteiraPorRegime>; m: ReturnType<typeof movimento> }) {
  const total = r.reduce((t, x) => t + x.mensal, 0);
  const cores: Record<string, string> = { mei: "#16a34a", sn: "#2a6fdb", lp: "#8a5cf6", lr: "#ea580c", nd: "#94a3b8" };
  return (
    <div className="card">
      <h2>Carteira por regime</h2>
      {r.length === 0 ? <p className="muted">Sem clientes com honorário ativo.</p> : (
        <div className="tabela"><table>
          <thead><tr><th>Regime</th><th className="num">Clientes</th><th className="num">Honorários/mês</th><th className="num">Parte</th></tr></thead>
          <tbody>{r.map((x) => (
            <tr key={x.regime}>
              <td><span className="dot" style={{ background: cores[x.regime] ?? "#94a3b8" }} />{x.nome}</td>
              <td className="num">{x.clientes}</td><td className="num">{brl(x.mensal)}</td>
              <td className="num">{total ? pct(x.mensal / total) : "—"}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <h2 style={{ marginTop: 16 }}>Entradas e saídas do mês</h2>
      {m.novos.length === 0 && m.saidas.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nenhum cliente entrou ou saiu neste mês.</p> : (
        <div className="tabela"><table><tbody>
          {m.novos.map((x, i) => <tr key={`n${i}`}><td><span className="tag ok">Entrou</span> {x.nome}</td><td className="num pos">+{brl(x.mensal)}</td></tr>)}
          {m.saidas.map((x, i) => <tr key={`s${i}`}><td><span className="tag bad">Saiu</span> {x.nome}</td><td className="num neg">−{brl(x.mensal)}</td></tr>)}
        </tbody></table></div>
      )}
    </div>
  );
}
