import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { sistemaZapflow } from "@/lib/fechados";
import { buscarOrigens, leituras, montarRelatorio, nomeCanal, type LinhaOrigem } from "@/lib/origem";
import { brl, hoje, somarMeses } from "@/lib/util";
import { Kpi } from "@/components/ui";

const PERIODOS: [string, string, number | null][] = [["3m", "Últimos 3 meses", 3], ["6m", "Últimos 6 meses", 6], ["12m", "Últimos 12 meses", 12], ["tudo", "Desde o início", null]];
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

function Linhas({ linhas, campanha }: { linhas: LinhaOrigem[]; campanha?: boolean }) {
  return (<>
    {linhas.map((c) => (
      <tr key={c.chave}>
        <td>{campanha ? <>{c.campanha}<div className="muted">{nomeCanal(c.canal)}</div></> : nomeCanal(c.canal)}</td>
        <td className="num">{c.leads}</td>
        <td className="num">{c.avancaram}<div className="muted">{pct(c.avancaram, c.leads)}</div></td>
        <td className="num">{c.fechados}<div className="muted">{pct(c.fechados, c.leads)}</div></td>
        <td className="num">{c.perdidos}</td>
        <td className="num">{brl(c.receitaMensal)}{c.receitaEstimada > 0 && <div className="muted">+ {brl(c.receitaEstimada)} estim.</div>}</td>
        <td className="num">{c.fechados ? brl(Math.round((c.receitaMensal + c.receitaEstimada) / c.fechados)) : "—"}</td>
        {!campanha && <td className="num">{c.gasto ? brl(c.gasto) : "—"}</td>}
        {!campanha && <td className="num">{c.gasto && c.fechados ? brl(Math.round(c.gasto / c.fechados)) : "—"}</td>}
        <td className="num">{c.diasAteFechar ?? "—"}</td>
      </tr>
    ))}
  </>);
}

/**
 * Origem dos clientes: qual canal traz lead que vira cliente, e quanto de receita mensal cada um trouxe.
 * Só leitura (ZapFlow + clientes cadastrados aqui).
 */
export default async function Origem({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  await exigirLogin("financeiro.ver");
  const { p } = await searchParams;
  const periodo = PERIODOS.find(([k]) => k === p) ?? PERIODOS[1];
  const de = periodo[2] ? `${somarMeses(hoje().slice(0, 7), -periodo[2])}${hoje().slice(7)}` : null;
  const db = getDb();
  const conectado = !!sistemaZapflow(db);
  let erro: string | null = null;
  let r: ReturnType<typeof montarRelatorio> | null = null;
  if (conectado) {
    try { r = montarRelatorio(db, await buscarOrigens(db, de)); } catch (e) { erro = (e as Error).message; }
  }

  return (
    <>
      <h1>Origem dos clientes</h1>
      <p className="sub">
        De qual canal vêm os contatos que viram cliente e quanto de receita mensal cada canal trouxe. A origem é o primeiro toque registrado
        no ZapFlow (link rastreado, UTM, anúncio ou indicação); a receita é a das assinaturas ativas dos clientes cadastrados em “Fechados no ZapFlow”.
      </p>

      <div className="abas">
        {PERIODOS.map(([k, rot]) => <Link key={k} className={periodo[0] === k ? "ativa" : ""} href={`/origem?p=${k}`}>{rot}</Link>)}
      </div>

      {!conectado && (
        <div className="card"><p style={{ margin: 0 }}>O ZapFlow ainda não está conectado. Em <Link href="/integracoes">Integrações → ZapFlow</Link>, informe a URL da API e o token.</p></div>
      )}
      {erro && <div className="aviso erro">Não foi possível buscar no ZapFlow: {erro}</div>}

      {r && (<>
        <div className="grid kpis">
          <Kpi rot="Contatos no período" val={String(r.total.leads)} det={`${r.total.avancaram} chegaram a reunião ou proposta`} />
          <Kpi rot="Viraram cliente" val={String(r.total.fechados)} det={`conversão de ${pct(r.total.fechados, r.total.leads)}`} tom="pos" />
          <Kpi rot="Receita mensal trazida" val={brl(r.total.receitaMensal)} det={r.total.receitaEstimada ? `+ ${brl(r.total.receitaEstimada)} estimada (ainda não cadastrada)` : "assinaturas ativas"} />
          <Kpi rot="Gasto com anúncios" val={brl(r.total.gasto)} det={r.total.gasto && r.total.fechados ? `${brl(Math.round(r.total.gasto / r.total.fechados))} por cliente` : "lançado no Rastreamento do ZapFlow"} />
        </div>

        {leituras(r).length > 0 && (
          <div className="card" style={{ marginBottom: 16 }}>
            <h2>O que os números mostram</h2>
            <ul style={{ margin: 0, paddingLeft: 18 }}>{leituras(r).map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        )}

        <div className="card" style={{ marginBottom: 16 }}>
          <h2>Por canal</h2>
          {r.canais.length === 0 ? <p className="muted">Nenhum contato no período.</p> : (
            <div className="tabela"><table>
              <thead><tr>
                <th>Canal</th><th className="num">Contatos</th><th className="num">Reunião / proposta</th><th className="num">Viraram cliente</th><th className="num">Perdidos</th>
                <th className="num">Receita mensal</th><th className="num">Valor médio</th><th className="num">Gasto</th><th className="num">Custo por cliente</th><th className="num">Dias até fechar</th>
              </tr></thead>
              <tbody><Linhas linhas={r.canais} /></tbody>
            </table></div>
          )}
        </div>

        {r.campanhas.length > 0 && (
          <div className="card" style={{ marginBottom: 16 }}>
            <h2>Por campanha</h2>
            <div className="tabela"><table>
              <thead><tr>
                <th>Campanha</th><th className="num">Contatos</th><th className="num">Reunião / proposta</th><th className="num">Viraram cliente</th><th className="num">Perdidos</th>
                <th className="num">Receita mensal</th><th className="num">Valor médio</th><th className="num">Dias até fechar</th>
              </tr></thead>
              <tbody><Linhas linhas={r.campanhas.slice(0, 20)} campanha /></tbody>
            </table></div>
          </div>
        )}

        <p className="muted">
          Como ler: “Viraram cliente” conta os contatos na etapa Fechado do ZapFlow e os já cadastrados aqui. “Receita mensal” soma as assinaturas
          ativas desses clientes (anual e trimestral divididas por mês); quando o fechado ainda não foi cadastrado, o valor do negócio no ZapFlow aparece
          como estimativa. O gasto vem das métricas de campanha lançadas ou importadas no Rastreamento do ZapFlow. Clientes cadastrados direto na Central,
          sem passar pelo ZapFlow, não entram neste relatório.
        </p>
      </>)}
    </>
  );
}
