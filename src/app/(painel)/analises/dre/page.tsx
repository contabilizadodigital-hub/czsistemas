import { Fragment } from "react";
import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { dreComparativo, type BaseDre, type MesDre } from "@/lib/projecao";
import { brl, mesAtual, nomeMes, somarMeses } from "@/lib/util";
import { Ajuda, SeletorMes } from "@/components/ui";

type SP = Promise<{ competencia?: string; base?: string }>;

/** DRE simples do escritório: receitas, despesas por categoria e resultado, contra o mês anterior e a média de 3 meses. */
export default async function Dre({ searchParams }: { searchParams: SP }) {
  await exigirLogin("financeiro.ver");
  const sp = await searchParams;
  const c = sp.competencia && /^\d{4}-\d{2}$/.test(sp.competencia) ? sp.competencia : mesAtual();
  const base: BaseDre = sp.base === "competencia" ? "competencia" : "caixa";
  const d = dreComparativo(getDb(), c, base);
  const col = (m: MesDre, f: (m: MesDre) => number) => f(m);
  const linha = (rot: React.ReactNode, f: (m: MesDre) => number, opt: { forte?: boolean; menos?: boolean; resultado?: boolean } = {}) => {
    const atual = f(d.atual), media = f(d.media);
    const varia = media ? Math.round(((atual - media) / Math.abs(media)) * 100) : null;
    const bom = varia === null || c >= mesAtual() ? undefined : opt.menos ? varia <= 0 : varia >= 0;
    return (
      <tr style={opt.forte ? { fontWeight: 650 } : undefined}>
        <td style={opt.menos ? { paddingLeft: 22 } : undefined}>{rot}</td>
        {[d.atual, d.anterior, d.media].map((m, i) => {
          const v = col(m, f);
          return <td key={i} className={`num ${opt.resultado ? (v < 0 ? "neg" : "pos") : ""}`}>{opt.menos && v ? `−${brl(v)}` : brl(v)}</td>;
        })}
        <td className={`num ${bom === undefined ? "muted" : bom ? "pos" : "neg"}`}>{varia === null ? "—" : `${varia > 0 ? "+" : ""}${varia}%`}</td>
      </tr>
    );
  };

  return (
    <>
      <div className="linha" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
        <SeletorMes caminho="/analises/dre" competencia={c} manter={{ base: sp.base }} />
        <div className="linha" style={{ alignItems: "center", gap: 6 }}><div className="alternar">
          <Link className={base === "caixa" ? "ativa" : ""} href={`/analises/dre?competencia=${c}`}>Caixa</Link>
          <Link className={base === "competencia" ? "ativa" : ""} href={`/analises/dre?competencia=${c}&base=competencia`}>Competência</Link></div>
          <Ajuda texto="Caixa: pelo dia em que o dinheiro entrou ou saiu (só o que foi pago). Competência: pelo mês de referência da fatura ou despesa, pago ou não." />
        </div>
      </div>

      <div className="card">
        <div className="tabela"><table>
          <thead><tr>
            <th>{base === "caixa" ? "Regime de caixa" : "Regime de competência"}</th>
            <th className="num">{nomeMes(c)}</th><th className="num">{nomeMes(somarMeses(c, -1))}</th>
            <th className="num">Média {nomeMes(somarMeses(c, -3))}–{nomeMes(somarMeses(c, -1))}</th><th className="num">vs. média</th>
          </tr></thead>
          <tbody>
            {linha("Honorários (mensalidades)", (m) => m.honorarios)}
            {linha("Serviços avulsos", (m) => m.avulsos)}
            {linha("Receita", (m) => m.receita, { forte: true })}
            {d.categorias.map((k) => <Fragment key={k}>{linha(k, (m) => m.categorias[k] ?? 0, { menos: true })}</Fragment>)}
            {linha("Despesas", (m) => m.despesas, { forte: true })}
            {linha(<>Resultado operacional <Ajuda texto="Receita menos as despesas do escritório, sem a retirada do dono." /></>, (m) => m.resultado, { forte: true, resultado: true })}
            {linha("Retirada/pró-labore", (m) => m.retirada, { menos: true })}
            {linha("Resultado após retirada", (m) => m.aposRetirada, { forte: true, resultado: true })}
          </tbody>
        </table></div>
        <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>
          A retirada vem das despesas lançadas na categoria Retirada/pró-labore (fica fora das despesas e conta uma vez só). {c >= mesAtual() ? "Mês em andamento: a comparação com a média só fecha no fim do mês." : ""}
        </p>
      </div>
    </>
  );
}
