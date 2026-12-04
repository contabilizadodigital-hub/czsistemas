import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { rentabilidade } from "@/lib/analise";
import { todasConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { pode } from "@/lib/usuarios";
import { brl } from "@/lib/util";
import { Aviso, Kpi } from "@/components/ui";
import { salvarHorasCliente, salvarMetas } from "../acoes";
import { CampoHoras } from "@/components/cadastro";

/**
 * Rentabilidade por cliente para quem trabalha sozinho: o custo de cada cliente é o seu tempo.
 * Honorário ÷ horas por mês = quanto rende a sua hora em cada cliente. Mais o reajuste atrasado.
 */
export default async function Rentabilidade({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const u = await exigirLogin("financeiro.ver");
  const editar = pode(u, "financeiro.editar");
  const { msg } = await searchParams;
  const db = getDb();
  const cfg = todasConfig(db);
  const r = rentabilidade(db, { valorHoraMeta: cfg.valor_hora_meta, indicePct: cfg.indice_reajuste_pct, horasPadrao: cfg.horas_padrao_regime });
  const semHoras = r.linhas.filter((l) => !l.horas).length;
  const estimadas = r.linhas.filter((l) => l.horasEstimadas).length;
  const abaixo = r.linhas.filter((l) => l.abaixoDaMeta).length;

  return (
    <>
      <h1>Rentabilidade por cliente</h1>
      <p className="sub">Quanto rende a sua hora em cada cliente e quem está sem reajuste. Informe as horas que cada cliente toma por mês (salva ao sair do campo). Sem horas próprias, vale a estimativa do regime de Configurações › Financeiro.</p>
      <Aviso msg={msg} />

      <div className="grid kpis">
        <Kpi rot="Honorários por mês" val={brl(r.total)} det={`${r.linhas.length} clientes`} />
        <Kpi rot="Horas por mês" val={r.horasTotal ? `${r.horasTotal.toLocaleString("pt-BR")} h` : "—"} det={[semHoras ? `${semHoras} sem horas` : "", estimadas ? `${estimadas} estimada(s) pelo regime` : ""].filter(Boolean).join(" · ") || "todos informados"} />
        <Kpi rot="Sua hora, em média" val={r.porHoraMedio ? brl(r.porHoraMedio) : "—"}
             det={cfg.valor_hora_meta ? `meta ${brl(cfg.valor_hora_meta * 100)}/h` : "defina uma meta abaixo"}
             tom={r.porHoraMedio && cfg.valor_hora_meta ? (r.porHoraMedio >= cfg.valor_hora_meta * 100 ? "pos" : "neg") : undefined} />
        <Kpi rot="Abaixo da meta" val={String(abaixo)} tom={abaixo ? "neg" : undefined} det="clientes" />
        <Kpi rot="Sem reajuste há 12+ meses" val={String(r.paraReajustar)} tom={r.paraReajustar ? "neg" : undefined}
             det={r.ganhoReajuste ? `+${brl(r.ganhoReajuste)}/mês se reajustar pelo ${cfg.indice_reajuste_nome}` : undefined} />
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="tabela"><table>
          <thead><tr>
            <th>Cliente</th><th>Regime</th><th className="num">Honorário/mês</th><th className="num">Parte</th>
            <th className="num" title="Digite e saia do campo (ou Enter) para salvar. Vazio = usa a estimativa do regime.">Horas/mês</th><th className="num">Sua hora</th><th>Reajuste</th>
          </tr></thead>
          <tbody>
            {r.linhas.length === 0 && <tr><td colSpan={7} className="muted">Nenhum cliente com honorário ativo. Sincronize o site em Configurações.</td></tr>}
            {r.linhas.map((l) => (
              <tr key={l.id}>
                <td><Link href={`/clientes?id=${l.id}`}>{l.nome}</Link>
                  {l.mesesDeCasa !== null && <div className="muted">{l.mesesDeCasa} meses de casa</div>}</td>
                <td>{l.regime ?? <span className="muted">—</span>}</td>
                <td className="num">{brl(l.mensal)}</td>
                <td className="num">{Math.round(l.parte * 100)}%</td>
                <td className="num">
                  {editar
                    ? <CampoHoras id={l.id} valor={l.horasProprias} estimado={l.horasPadrao} nome={l.nome} salvar={salvarHorasCliente} />
                    : (l.horas ?? "—")}
                  {l.horasEstimadas && <div className="muted" style={{ fontSize: 13 }}>estimado pelo regime</div>}
                </td>
                <td className={`num ${l.abaixoDaMeta ? "neg" : ""}`}>
                  {l.porHora ? brl(l.porHora) : <span className="muted">—</span>}
                  {l.abaixoDaMeta && l.honorarioMeta && <div className="muted" style={{ fontSize: 13 }}>meta pede {brl(l.honorarioMeta)}</div>}
                </td>
                <td>
                  {l.semReajuste === null ? <span className="muted">sem histórico</span>
                    : l.reajustar ? <><span className="tag bad">{l.semReajuste.meses} meses sem</span>
                        {l.sugerido && <div className="muted" style={{ fontSize: 13 }}>sugerido {brl(l.sugerido)} ({cfg.indice_reajuste_nome})</div>}</>
                    : <span className="muted">{l.semReajuste.meses === 0 ? "este mês" : `há ${l.semReajuste.meses} ${l.semReajuste.meses === 1 ? "mês" : "meses"}`}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
        <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>
          “Sem reajuste” olha o histórico das mensalidades: conta os meses desde a última vez que o valor mudou.
          Para avisar e aplicar o reajuste, use a tela <Link href="/reajustes">Reajuste anual</Link>.
        </p>
      </div>

      {editar && (
        <div className="card">
          <h2>Meta e índice</h2>
          <form action={salvarMetas} className="linha">
            <label>Quanto você quer ganhar por hora (R$)<input name="meta" defaultValue={cfg.valor_hora_meta || ""} inputMode="decimal" placeholder="ex.: 150" style={{ width: 140 }} /></label>
            <label>Índice de reajuste<input name="indice_nome" defaultValue={cfg.indice_reajuste_nome} style={{ width: 120 }} /></label>
            <label>Acumulado 12 meses (%)<input name="indice_pct" defaultValue={cfg.indice_reajuste_pct || ""} inputMode="decimal" placeholder="ex.: 4,5" style={{ width: 120 }} /></label>
            <button type="submit">Salvar</button>
          </form>
          <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>Dica para a meta: (quanto quer tirar por mês + custos fixos) ÷ horas que quer trabalhar no mês.</p>
        </div>
      )}
    </>
  );
}
