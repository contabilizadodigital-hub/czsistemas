import Link from "next/link";
import { CampoMes } from "@/components/campos";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { lerConfig } from "@/lib/config";
import { projetar, saldoRealizado, type ParametrosProjecao } from "@/lib/financeiro";
import { brl, mesAtual, nomeMes, paraCentavos } from "@/lib/util";
import { Barras, Kpi } from "@/components/ui";
import { Simulador } from "@/components/simulador";
import { lerCache } from "@/lib/crescimento";
import { premissasSimulador, previsaoMes } from "@/lib/diagnostico";

type SP = Promise<Record<string, string | undefined>>;

export default async function Projecao({ searchParams }: { searchParams: SP }) {
  await exigirLogin("financeiro.ver");
  const sp = await searchParams;
  const db = getDb();
  const CENARIOS = lerConfig(db, "cenarios");
  const cenario = (sp.cenario && sp.cenario in CENARIOS ? sp.cenario : "base") as keyof typeof CENARIOS;
  const base = CENARIOS[cenario];
  const num = (k: string, def: number) => (sp[k] !== undefined && sp[k] !== "" ? Number(String(sp[k]).replace(",", ".")) : def);
  const saldoReal = saldoRealizado(db);
  const p: ParametrosProjecao = {
    inicio: sp.inicio || mesAtual(),
    meses: Math.min(36, Math.max(1, num("meses", 12))),
    saldoInicial: sp.saldo ? paraCentavos(sp.saldo) : saldoReal,
    crescimento: num("crescimento", base.crescimento),
    churn: num("churn", base.churn),
    inadimplencia: num("inadimplencia", base.inadimplencia),
    reajusteDespesas: num("reajuste", base.reajusteDespesas),
  };
  const linhas = projetar(db, p);
  const sistemas = db.prepare(`SELECT id, nome, cor FROM sistemas WHERE area = 'escritorio' ORDER BY id`).all() as { id: number; nome: string; cor: string }[];
  const comparativo = (Object.keys(CENARIOS) as (keyof typeof CENARIOS)[]).map((k) => {
    const l = projetar(db, { ...p, ...CENARIOS[k] });
    return { k, saldo: l.at(-1)!.saldo, resultado: l.reduce((t, x) => t + x.resultado, 0), menor: Math.min(...l.map((x) => x.saldo)) };
  });
  const receitaTotal = linhas.reduce((t, l) => t + l.receitaLiquida, 0);
  const despesaTotal = linhas.reduce((t, l) => t + l.despesaRecorrente + l.despesaAvulsa, 0);
  const negativo = linhas.find((l) => l.saldo < 0);
  const prev = previsaoMes(db);
  const adsMes = lerCache(db, "30d")?.dados.marketing_mes?.ads_gasto ?? 0;
  const premissas = premissasSimulador(db, adsMes);

  return (
    <>
      <h1>Projeção</h1>
      <p className="sub">Fluxo de caixa projetado a partir das assinaturas ativas, despesas recorrentes e lançamentos em aberto.</p>

      <h2 style={{ margin: "0 0 10px" }}>Fechamento previsto deste mês <span className="muted" style={{ fontWeight: 500 }}>(dia {prev.dia} de {prev.dias})</span></h2>
      <div className="grid kpis">
        <Kpi rot="Honorários previstos" val={brl(prev.receitaPrev)} det={`recebido ${brl(prev.recebido)} + a receber ${brl(prev.aReceber)}`} />
        <Kpi rot="Despesas previstas" val={brl(prev.despesaPrev)} det={`já pago ${brl(prev.pago)}`} />
        <Kpi rot="Lucro previsto" val={brl(prev.lucroPrev)} tom={prev.lucroPrev >= 0 ? "pos" : "neg"}
             det={prev.base ? `despesa mínima: média de ${Math.min(3, prev.base)} mês(es)` : "sem histórico: só o mês atual"} />
        <Kpi rot="Inadimplência considerada" val={`${prev.inadimplencia.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`} det="tirada do que falta receber" />
      </div>

      <div className="abas">
        {(Object.keys(CENARIOS) as string[]).map((k) => (
          <Link key={k} className={cenario === k ? "ativa" : ""} href={`/projecao?cenario=${k}&meses=${p.meses}`}>
            {k[0].toUpperCase() + k.slice(1)}
          </Link>
        ))}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <form className="linha" action="/projecao">
          <input type="hidden" name="cenario" value={cenario} />
          <CampoMes rotulo="Início" name="inicio" defaultValue={p.inicio} />
          <label>Meses<input type="number" name="meses" min={1} max={36} defaultValue={p.meses} style={{ width: 70 }} /></label>
          <label>Saldo inicial (R$)<input name="saldo" placeholder={(saldoReal / 100).toFixed(2).replace(".", ",")} defaultValue={sp.saldo} size={10} /></label>
          <label>Crescimento %/mês<input name="crescimento" defaultValue={p.crescimento} size={4} /></label>
          <label>Cancelamentos %/mês<input name="churn" defaultValue={p.churn} size={4} /></label>
          <label>Inadimplência %<input name="inadimplencia" defaultValue={p.inadimplencia} size={4} /></label>
          <label>Reajuste despesas %/mês<input name="reajuste" defaultValue={p.reajusteDespesas} size={4} /></label>
          <button type="submit">Recalcular</button>
        </form>
        <p className="muted" style={{ margin: "10px 0 0" }}>Saldo inicial padrão = tudo recebido − tudo pago já registrado na Central ({brl(saldoReal)}).</p>
      </div>

      {negativo && <div className="aviso erro">Atenção: o caixa fica negativo em {nomeMes(negativo.competencia)} ({brl(negativo.saldo)}) neste cenário.</div>}

      <div className="grid kpis">
        <Kpi rot={`Receita líquida (${p.meses} meses)`} val={brl(receitaTotal)} />
        <Kpi rot={`Despesas (${p.meses} meses)`} val={brl(despesaTotal)} />
        <Kpi rot="Resultado acumulado" val={brl(receitaTotal - despesaTotal)} tom={receitaTotal >= despesaTotal ? "pos" : "neg"} />
        <Kpi rot={`Saldo em ${nomeMes(linhas.at(-1)!.competencia)}`} val={brl(linhas.at(-1)!.saldo)} tom={linhas.at(-1)!.saldo >= 0 ? "pos" : "neg"} />
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>Receita por sistema, despesas e saldo</h2>
        <Barras
          rotulos={linhas.map((l) => l.competencia)}
          series={[
            ...sistemas.map((s) => ({ nome: s.nome.split(" (")[0], cor: s.cor, valores: linhas.map((l) => l.receitaPorSistema[s.id] ?? 0) })),
            { nome: "Despesas", cor: "#ef4444", valores: linhas.map((l) => l.despesaRecorrente + l.despesaAvulsa) },
          ]}
          empilhar={[sistemas.map((s) => s.nome.split(" (")[0]), ["Despesas"]]}
          linha={{ nome: "Saldo acumulado", cor: "#f59e0b", valores: linhas.map((l) => l.saldo) }}
        />
      </div>

      <div className="grid duas" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>Comparativo de cenários</h2>
          <div className="tabela"><table>
            <thead><tr><th>Cenário</th><th className="num">Resultado</th><th className="num">Menor saldo</th><th className="num">Saldo final</th></tr></thead>
            <tbody>{comparativo.map((c) => (
              <tr key={c.k} style={{ fontWeight: c.k === cenario ? 650 : 400 }}>
                <td>{c.k[0].toUpperCase() + c.k.slice(1)}</td>
                <td className={`num ${c.resultado < 0 ? "neg" : ""}`}>{brl(c.resultado)}</td>
                <td className={`num ${c.menor < 0 ? "neg" : ""}`}>{brl(c.menor)}</td>
                <td className={`num ${c.saldo < 0 ? "neg" : ""}`}>{brl(c.saldo)}</td>
              </tr>))}
            </tbody>
          </table></div>
          <p className="muted">Os cenários mudam crescimento, cancelamentos, inadimplência e reajuste; os demais campos são mantidos.</p>
        </div>
        <div className="card">
          <h2>Como é calculado</h2>
          <ul className="muted" style={{ paddingLeft: 18, margin: 0 }}>
            <li>Receita recorrente: assinaturas ativas no ciclo de cobrança (mensal, trimestral, anual) × (1 + crescimento) × (1 − churn) a cada mês.</li>
            <li>Receita avulsa: faturas avulsas pendentes, no mês do vencimento (vencidas entram no 1º mês).</li>
            <li>Inadimplência reduz a receita que entra no caixa.</li>
            <li>Despesas: recorrentes ativas na vigência (com reajuste) + despesas avulsas a pagar.</li>
          </ul>
        </div>
      </div>

      <div className="card">
        <h2>Mês a mês</h2>
        <div className="tabela"><table>
          <thead><tr>
            <th>Mês</th>{sistemas.map((s) => <th key={s.id} className="num">{s.nome.split(" (")[0]}</th>)}
            <th className="num">Avulsas</th><th className="num">Receita líquida</th><th className="num">Despesas</th><th className="num">Resultado</th><th className="num">Saldo</th>
          </tr></thead>
          <tbody>{linhas.map((l) => (
            <tr key={l.competencia}>
              <td>{nomeMes(l.competencia)}</td>
              {sistemas.map((s) => <td key={s.id} className="num">{brl(l.receitaPorSistema[s.id] ?? 0)}</td>)}
              <td className="num">{brl(l.receitaAvulsa)}</td>
              <td className="num">{brl(l.receitaLiquida)}</td>
              <td className="num">{brl(l.despesaRecorrente + l.despesaAvulsa)}</td>
              <td className={`num ${l.resultado < 0 ? "neg" : "pos"}`}>{brl(l.resultado)}</td>
              <td className={`num ${l.saldo < 0 ? "neg" : ""}`}>{brl(l.saldo)}</td>
            </tr>))}
          </tbody>
        </table></div>
      </div>

      <div className="card" id="simulador" style={{ marginTop: 16 }}>
        <h2>Simulador “e se…?”</h2>
        <p className="muted" style={{ marginTop: -6 }}>
          Para fazer contas: começa com os seus números reais e nada do que você mudar aqui é salvo.
          {adsMes > 0 && " O marketing já inclui o gasto médio em anúncios do Painel de crescimento."}
        </p>
        <Simulador inicial={premissas} />
      </div>
    </>
  );
}
