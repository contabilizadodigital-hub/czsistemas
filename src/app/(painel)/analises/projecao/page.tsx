import Link from "next/link";
import { BotaoConfirmar } from "@/components/acoes";
import { exigirLogin } from "@/lib/auth";
import { todasConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { infoCredenciaisInter } from "@/lib/inter/servico";
import { lancamentosAnuais, MESES_INADIMPLENCIA, resumoProjecao, type Cenarios, type PremissasProjecao } from "@/lib/projecao";
import { pode } from "@/lib/usuarios";
import { brl, dataBR, nomeMes, paraCentavos, plural } from "@/lib/util";
import { Ajuda, Aviso, GraficoSaldo, Kpi } from "@/components/ui";
import { Simulador } from "@/components/simulador";
import { lerCache } from "@/lib/crescimento";
import { premissasSimulador } from "@/lib/diagnostico";
import { atualizarSaldoInterAcao } from "../../acoes-inter";
import { removerLancamentoAnual, salvarLancamentoAnual } from "../../acoes-projecao";

type SP = Promise<Record<string, string | undefined>>;
const NOMES: Record<keyof Cenarios, string> = { pessimista: "Pessimista", base: "Base", otimista: "Otimista" };
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const pct = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const reais = (c: number) => (c / 100).toFixed(2).replace(".", ",");

/**
 * Projeção de caixa: em 10 segundos, se o caixa aguenta os próximos 12 meses e quanto dá para retirar por mês.
 * Base no histórico real; tudo pode ser ajustado aqui (nada é salvo) ou fixado em Configurações › Financeiro.
 */
export default async function Projecao({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("financeiro.ver");
  const editar = pode(u, "financeiro.editar");
  const sp = await searchParams;
  const db = getDb();
  const cfg = todasConfig(db);
  const cenario = (sp.cenario && ["pessimista", "base", "otimista"].includes(sp.cenario) ? sp.cenario : "base") as keyof Cenarios;
  const num = (k: string) => (sp[k] !== undefined && sp[k] !== "" && Number.isFinite(Number(String(sp[k]).replace(",", "."))) ? Number(String(sp[k]).replace(",", ".")) : undefined);
  const din = (k: string) => { try { return sp[k] ? paraCentavos(sp[k]) : undefined; } catch { return undefined; } };
  const ajustes: Partial<PremissasProjecao> = Object.fromEntries(Object.entries({
    meses: num("meses"), crescimento: num("crescimento"), churn: num("churn"), inadimplencia: num("inadimplencia"),
    reajusteDespesas: num("reajuste"), imposto: num("imposto"), saldoInicial: din("saldo"), retirada: din("retirada"),
  }).filter(([, v]) => v !== undefined));
  const ajustado = Object.keys(ajustes).length > 0;
  const r = resumoProjecao(db, cenario, ajustes);
  const p = r.premissas;
  const s = r.saldo;
  const l0 = r.linhas[0];
  const interPronto = Boolean(infoCredenciaisInter(db));
  const anuais = lancamentosAnuais(db);
  const manter = (extra: Record<string, string>) => {
    const q = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string" && e[0] !== "msg" && e[0] !== "cenario"));
    for (const [k, v] of Object.entries(extra)) q.set(k, v);
    return `/analises/projecao?${q}`;
  };
  const adsMes = lerCache(db, "30d")?.dados.marketing_mes?.ads_gasto ?? 0;

  return (
    <>
      <Aviso msg={sp.msg} />

      <div className="abas" style={{ marginBottom: 12 }}>
        {(Object.keys(NOMES) as (keyof Cenarios)[]).map((k) => (
          <Link key={k} className={cenario === k ? "ativa" : ""} href={manter({ cenario: k })}>{NOMES[k]}</Link>
        ))}
        <span className="muted" style={{ alignSelf: "center", fontSize: 13 }}>
          {r.fonte.modo === "historico" ? `baseado em ${r.fonte.meses} meses reais` : r.fonte.motivo}{ajustado ? " · com ajustes seus" : ""}
        </span>
      </div>

      {l0.qtdSemFatura > 0 && (
        <div className="aviso">
          {plural(l0.qtdSemFatura, "assinatura")} sem fatura em {nomeMes(l0.competencia)}: {brl(l0.previstasSemFatura)} entram como previstas (fatura não gerada).{" "}
          <Link href="/faturamento">Gerar faturas</Link>
        </div>
      )}
      {r.retiradaDupla && (
        <div className="aviso">
          Retirada informada duas vezes: {brl(r.retiradaDupla.planejada)}/mês em Configurações e {brl(r.retiradaDupla.lancada)}/mês como despesa recorrente
          (Retirada/pró-labore). A Projeção desconta só a de Configurações. <Link href="/configuracoes#projecao">Ajustar</Link>
        </div>
      )}
      {r.negativo ? (
        <div className="aviso erro">O caixa fica negativo em {nomeMes(r.negativo.competencia)} ({brl(r.negativo.saldo)}) neste cenário.</div>
      ) : r.abaixoReserva && (
        <div className="aviso erro">O saldo fica abaixo da reserva mínima ({brl(r.reserva)}) em {nomeMes(r.abaixoReserva.competencia)}.</div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <GraficoSaldo rotulos={r.linhas.map((x) => x.competencia)} saldos={r.linhas.map((x) => x.saldo)} reserva={r.reserva} />
      </div>

      <div className="grid kpis">
        <div className="card kpi">
          <div className="rot">Saldo hoje <Ajuda texto={s.banco
            ? `Do banco (${s.banco.detalhe}, ${dataBR(s.banco.data)}). Na Central (recebido − pago registrado): ${brl(s.central)}.`
            : "Recebido − pago registrado na Central. Importe um extrato com saldo ou consulte o Inter para usar o saldo do banco."} /></div>
          <div className={`val ${s.valor < 0 ? "neg" : ""}`}>{brl(p.saldoInicial)}</div>
          <div className="det">
            {ajustes.saldoInicial !== undefined ? "informado por você"
              : s.banco ? <>banco ({s.banco.fonte === "inter" ? "Inter" : "extrato"}, {dataBR(s.banco.data)}){s.diferenca !== 0 && <><br />na Central {brl(s.central)} · diferença <span className="neg">{brl(Math.abs(s.diferenca))}</span></>}</>
              : "pela Central (sem extrato)"}
          </div>
          {interPronto && (
            <form action={atualizarSaldoInterAcao} style={{ marginTop: 6 }}>
              <input type="hidden" name="voltar" value="/analises/projecao" />
              <button className="mini sec" type="submit">Atualizar saldo do Inter</button>
            </form>
          )}
        </div>
        <Kpi rot={`Saldo em ${nomeMes(r.linhas.at(-1)!.competencia)}`} val={brl(r.final)} tom={r.final >= 0 ? "pos" : "neg"} det={`${p.meses} meses · ${NOMES[cenario].toLowerCase()}`} />
        <Kpi rot="Menor saldo do período" val={brl(r.menor.valor)} tom={r.menor.valor < 0 || (r.reserva > 0 && r.menor.valor < r.reserva) ? "neg" : undefined} det={nomeMes(r.menor.competencia)} />
        <div className="card kpi">
          <div className="rot">Retirada possível por mês <Ajuda texto={`Quanto dá para tirar todo mês sem o saldo ficar abaixo da reserva (${brl(r.reserva)} = ${plural(cfg.reserva_meses.toLocaleString("pt-BR"), "mês")} de despesa fixa de ${brl(r.despesaFixa)}) em nenhum mês do período.`} /></div>
          <div className={`val ${r.retiradaPossivel > 0 ? "pos" : "neg"}`}>{brl(r.retiradaPossivel)}</div>
          <div className="det">{p.retirada ? `planejada ${brl(p.retirada)}` : l0.retirada ? `lançada como despesa ${brl(l0.retirada)}` : "nenhuma retirada planejada"}</div>
        </div>
      </div>

      <details className="card" style={{ marginBottom: 16 }}>
        <summary>Ajustar premissas</summary>
        <form className="linha campos" action="/analises/projecao">
          <input type="hidden" name="cenario" value={cenario} />
          <label>Meses<input type="number" name="meses" min={1} max={36} defaultValue={p.meses} style={{ width: 70 }} /></label>
          <label>Saldo inicial (R$)<input name="saldo" inputMode="decimal" placeholder={reais(s.valor)} defaultValue={sp.saldo} style={{ width: 110 }} /></label>
          <label>Crescimento %/mês<input name="crescimento" inputMode="decimal" defaultValue={p.crescimento} style={{ width: 70 }} /></label>
          <label>Cancelamentos %/mês<input name="churn" inputMode="decimal" defaultValue={p.churn} style={{ width: 70 }} /></label>
          <label>Inadimplência % <Ajuda texto={`Parte do que venceu nos últimos ${MESES_INADIMPLENCIA} meses e está em aberto há mais de 5 dias. É o mesmo número do Painel. Na projeção, sai das entradas de cada mês.`} />
            <input name="inadimplencia" inputMode="decimal" defaultValue={p.inadimplencia} style={{ width: 70 }} /></label>
          <label>Reajuste despesas %/mês<input name="reajuste" inputMode="decimal" defaultValue={p.reajusteDespesas} style={{ width: 70 }} /></label>
          <label>Imposto %<input name="imposto" inputMode="decimal" defaultValue={p.imposto} style={{ width: 70 }} /></label>
          <label>Retirada/mês (R$)<input name="retirada" inputMode="decimal" defaultValue={sp.retirada ?? (p.retirada ? reais(p.retirada) : "")} placeholder="0,00" style={{ width: 110 }} /></label>
          <button type="submit">Recalcular</button>
          {ajustado && <Link className="btn sec" href={`/analises/projecao?cenario=${cenario}`}>Voltar ao calculado</Link>}
        </form>
        <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>
          {r.fonte.modo === "historico"
            ? `Base pelo histórico (${r.historico.meses} meses): crescimento ${pct(r.historico.crescimento)}, cancelamentos ${pct(r.historico.churn)}, inadimplência ${pct(r.historico.inadimplencia)}. Pessimista e otimista variam ${cfg.projecao_variacao_pct}% em torno dele.`
            : `Cenários com ${r.fonte.motivo}.`}{" "}
          O que muda aqui não é salvo; para fixar, use <Link href="/configuracoes#projecao">Configurações</Link>.
        </p>
      </details>

      <details className="card" style={{ marginBottom: 16 }}>
        <summary>Mês a mês</summary>
        <div className="tabela"><table>
          <thead><tr>
            <th>Mês</th><th className="num">Honorários</th><th className="num">(−) Inadimplência</th><th className="num">(−) Imposto</th>
            <th className="num">(−) Despesas</th><th className="num">(−) Retirada</th><th className="num">Resultado</th><th className="num">Saldo</th>
          </tr></thead>
          <tbody>{r.linhas.map((x, i) => (
            <tr key={x.competencia}>
              <td>{nomeMes(x.competencia)}</td>
              <td className="num" title={[`assinaturas ${brl(x.recorrentes)}`, x.previstasSemFatura ? `previstas sem fatura ${brl(x.previstasSemFatura)}` : "", x.avulsas ? `avulsas ${brl(x.avulsas)}` : "", x.receitasAnuais ? `anuais ${brl(x.receitasAnuais)}` : ""].filter(Boolean).join(" · ")}>
                {brl(x.honorarios)}{i === 0 && x.previstasSemFatura > 0 && <div className="muted" style={{ fontSize: 12 }}>{brl(x.previstasSemFatura)} sem fatura</div>}
              </td>
              <td className="num">{brl(x.inadimplencia)}</td>
              <td className="num">{brl(x.imposto)}</td>
              <td className="num">{brl(x.despesas)}{x.despesasAnuais > 0 && <div className="muted" style={{ fontSize: 12 }}>{brl(x.despesasAnuais)} anual</div>}</td>
              <td className="num">{brl(x.retirada)}</td>
              <td className={`num ${x.resultado < 0 ? "neg" : "pos"}`}>{brl(x.resultado)}</td>
              <td className={`num ${x.saldo < 0 ? "neg" : ""}`}>{brl(x.saldo)}</td>
            </tr>))}
          </tbody>
        </table></div>
        <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>
          {nomeMes(l0.competencia)}: faturas em aberto + assinaturas sem fatura + despesas a pagar (o que já foi pago está no saldo de hoje).
          Depois: assinaturas com crescimento e cancelamentos, despesas recorrentes com reajuste, avulsas pelo vencimento e lançamentos anuais.
          {p.imposto > 0 && " Com imposto pela alíquota, as despesas da categoria Impostos não entram de novo."}
        </p>
      </details>

      <details className="card" id="anuais" style={{ marginBottom: 16 }} open={sp.msg?.includes("anual") ? true : undefined}>
        <summary>Lançamentos anuais e sazonais ({anuais.length})</summary>
        <p className="muted" style={{ marginTop: -4, fontSize: 13 }}>Receitas e despesas que caem num mês certo do ano (13º, IPVA, anuidade, férias). Se você lançar a despesa de verdade com a mesma descrição, a prevista sai daquele mês.</p>
        {anuais.length > 0 && (
          <div className="tabela"><table>
            <thead><tr><th>Mês</th><th>Tipo</th><th>Descrição</th><th className="num">Valor</th>{editar && <th />}</tr></thead>
            <tbody>{anuais.map((a) => (
              <tr key={a.id}>
                <td>{MESES[a.mes - 1]}</td>
                <td>{a.tipo === "receita" ? "Receita" : "Despesa"}</td>
                <td>{a.descricao}{a.categoria && <span className="muted"> · {a.categoria}</span>}</td>
                <td className={`num ${a.tipo === "despesa" ? "neg" : "pos"}`}>{a.tipo === "despesa" ? "−" : "+"}{brl(a.valor_centavos)}</td>
                {editar && <td><form action={removerLancamentoAnual}><input type="hidden" name="id" value={a.id} />
                  <BotaoConfirmar rotulo="Remover" classe="mini sec" titulo="Remover lançamento anual" confirmar="Remover"
                    texto={`"${a.descricao}" sai da projeção. Nada já lançado em Despesas ou Faturamento muda.`} /></form></td>}
              </tr>))}
            </tbody>
          </table></div>
        )}
        {editar && (
          <form action={salvarLancamentoAnual} className="linha campos" style={{ marginTop: 10 }}>
            <label>Tipo<select name="tipo" defaultValue="despesa"><option value="despesa">Despesa</option><option value="receita">Receita</option></select></label>
            <label>Descrição<input name="descricao" required maxLength={80} placeholder="ex.: Anuidade do CRC" /></label>
            <label>Categoria<select name="categoria" defaultValue="">
              <option value="">—</option>{cfg.categorias_despesa.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></label>
            <label>Mês<select name="mes" defaultValue="">
              <option value="" disabled>escolha</option>{MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select></label>
            <label>Valor (R$)<input name="valor" inputMode="decimal" required placeholder="0,00" style={{ width: 110 }} /></label>
            <button type="submit">Incluir</button>
          </form>
        )}
      </details>

      <details className="card" id="simulador">
        <summary>Simulador “e se…?”</summary>
        <p className="muted" style={{ marginTop: -4, fontSize: 13 }}>
          Para fazer contas: começa com os seus números reais e nada do que você mudar aqui é salvo.
          {adsMes > 0 && " O marketing já inclui o gasto médio em anúncios do Painel de crescimento."}
        </p>
        <Simulador inicial={premissasSimulador(db, adsMes)} />
      </details>
    </>
  );
}
