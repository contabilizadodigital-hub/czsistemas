"use client";

import { useMemo, useState } from "react";

/**
 * Simulador "e se…?" (do Painel de crescimento): tudo calculado na tela, nada é salvo.
 * Valores em reais. Começa com os números reais da Central.
 */
export type PremissasSim = {
  clientes: number; ticket: number; novos: number; churn: number; avulsos: number; fixas: number;
  imposto: number; marketing: number; meta: number; reajuste: number; meses: number;
};

const CAMPOS: [keyof PremissasSim, string, string?][] = [
  ["clientes", "Clientes hoje"], ["ticket", "Honorário médio (R$)"], ["reajuste", "Reajuste no honorário (%)"],
  ["novos", "Clientes novos por mês"], ["churn", "Saem por mês (%)"], ["avulsos", "Serviços avulsos por mês (R$)"],
  ["fixas", "Despesas fixas por mês (R$)"], ["marketing", "Marketing por mês (R$)"], ["imposto", "Imposto (%)"],
  ["meta", "Meta de lucro por mês (R$)"], ["meses", "Meses"],
];

const brl = (v: number) => (v < 0 ? "−" : "") + "R$ " + Math.abs(v).toLocaleString("pt-BR", { maximumFractionDigits: 0 });
const nf = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

export function Simulador({ inicial }: { inicial: PremissasSim }) {
  const [txt, setTxt] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(inicial).map(([k, v]) => [k, String(v).replace(".", ",")])));
  const p = useMemo(() => {
    const o = {} as PremissasSim;
    for (const [k] of CAMPOS) o[k] = Number(String(txt[k] ?? "").replace(/\./g, "").replace(",", ".")) || 0;
    o.meses = Math.min(36, Math.max(1, Math.round(o.meses)));
    return o;
  }, [txt]);

  const r = useMemo(() => {
    const tk = p.ticket * (1 + p.reajuste / 100), imp = p.imposto / 100, ch = p.churn / 100;
    let cli = p.clientes, acum = 0;
    const linhas = [];
    for (let m = 1; m <= p.meses; m++) {
      cli = cli * (1 - ch) + p.novos;
      const rec = cli * tk + p.avulsos, im = rec * imp, luc = rec - im - p.fixas - p.marketing;
      acum += luc;
      linhas.push({ m, cli, rec, im, luc, acum });
    }
    const liq = tk * (1 - imp);
    const pe = liq > 0 ? (p.fixas + p.marketing - p.avulsos * (1 - imp)) / liq : 0;
    const meta = liq > 0 ? (p.fixas + p.marketing + p.meta - p.avulsos * (1 - imp)) / liq : 0;
    const cac = p.novos > 0 ? p.marketing / p.novos : 0, ltv = ch > 0 ? liq / ch : 0;
    return { linhas, pe, meta, cac, ltv, liq, mMeta: linhas.find((x) => p.meta > 0 && x.luc >= p.meta), ult: linhas[linhas.length - 1] };
  }, [p]);

  const max = Math.max(1, ...r.linhas.map((x) => Math.max(x.rec, x.luc)));
  const min = Math.min(0, ...r.linhas.map((x) => x.luc));
  const W = 700, H = 180, y = (v: number) => 10 + (H - 20) * (1 - (v - min) / (max - min)), x = (i: number) => (i / Math.max(1, r.linhas.length - 1)) * W;
  const linha = (k: "rec" | "luc") => r.linhas.map((l, i) => `${x(i)},${y(l[k])}`).join(" ");

  return (
    <div>
      <form className="linha" onSubmit={(e) => e.preventDefault()} style={{ marginBottom: 14 }}>
        {CAMPOS.map(([k, rot]) => (
          <label key={k}>{rot}
            <input inputMode="decimal" value={txt[k] ?? ""} onChange={(e) => setTxt({ ...txt, [k]: e.target.value })} style={{ width: 120 }} />
          </label>
        ))}
        <button type="button" className="sec" onClick={() => setTxt(Object.fromEntries(Object.entries(inicial).map(([k, v]) => [k, String(v).replace(".", ",")])))}>
          Voltar aos números reais
        </button>
      </form>

      <div className="grid kpis">
        <div className="card kpi"><div className="rot">Receita no mês {p.meses}</div><div className="val">{brl(r.ult.rec)}</div><div className="det">{nf(r.ult.cli)} clientes</div></div>
        <div className="card kpi"><div className="rot">Lucro no mês {p.meses}</div><div className={`val ${r.ult.luc < 0 ? "neg" : "pos"}`}>{brl(r.ult.luc)}</div>
          <div className="det">margem {nf(r.ult.rec ? (r.ult.luc / r.ult.rec) * 100 : 0)}%</div></div>
        <div className="card kpi"><div className="rot">Lucro acumulado</div><div className="val">{brl(r.ult.acum)}</div><div className="det">em {p.meses} meses</div></div>
        <div className="card kpi"><div className="rot">Ponto de equilíbrio</div><div className="val">{Math.max(0, Math.ceil(r.pe))} clientes</div><div className="det">para lucro zero</div></div>
        <div className="card kpi"><div className="rot">Para bater a meta</div><div className="val">{p.meta > 0 ? `${Math.max(0, Math.ceil(r.meta))} clientes` : "—"}</div>
          <div className="det">{p.meta <= 0 ? "informe a meta" : r.mMeta ? `atingida no mês ${r.mMeta.m}` : `não atinge em ${p.meses} meses`}</div></div>
        <div className="card kpi"><div className="rot">CAC · LTV</div><div className="val" style={{ fontSize: 17 }}>{brl(r.cac)} · {r.ltv ? brl(r.ltv) : "∞"}</div>
          <div className="det">{r.ltv && r.cac ? `LTV/CAC ${nf(r.ltv / r.cac)}× (bom: 3× ou mais) · se paga em ${nf(r.cac / r.liq)} meses` : "informe marketing, novos e saídas"}</div></div>
      </div>

      <div className="chart" style={{ margin: "4px 0 12px" }}>
        <svg viewBox={`-4 0 ${W + 8} ${H}`} role="img" aria-label="Receita e lucro simulados mês a mês">
          <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="var(--border-2)" />
          <polyline fill="none" stroke="var(--primary)" strokeWidth="2.5" points={linha("rec")} />
          <polyline fill="none" stroke="#22c55e" strokeWidth="2.5" points={linha("luc")} />
        </svg>
        <div className="legenda"><span><span className="dot" style={{ background: "var(--primary)" }} />Receita</span><span><span className="dot" style={{ background: "#22c55e" }} />Lucro</span></div>
      </div>

      <details>
        <summary>Mês a mês</summary>
        <div className="tabela"><table>
          <thead><tr><th>Mês</th><th className="num">Clientes</th><th className="num">Receita</th><th className="num">Imposto</th><th className="num">Lucro</th><th className="num">Acumulado</th></tr></thead>
          <tbody>{r.linhas.map((l) => (
            <tr key={l.m}><td>{l.m}</td><td className="num">{nf(l.cli)}</td><td className="num">{brl(l.rec)}</td><td className="num">{brl(l.im)}</td>
              <td className={`num ${l.luc < 0 ? "neg" : ""}`}>{brl(l.luc)}</td><td className="num">{brl(l.acum)}</td></tr>
          ))}</tbody>
        </table></div>
      </details>
    </div>
  );
}
