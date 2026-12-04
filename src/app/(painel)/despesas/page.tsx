import Link from "next/link";
import { MenuMais } from "@/components/acoes";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { lerConfig } from "@/lib/config";
import { pode } from "@/lib/usuarios";
import { naArea, naAreaOuGeral } from "@/lib/financeiro";
import { brl, dataBR, hoje, mesAtual, nomeMes, somarMeses } from "@/lib/util";
import { AcaoStatus, Aviso, Kpi, SeletorMes, Tag } from "@/components/ui";
import { alternarRecorrente, lancarDespesas, novaDespesa, novaDespesaRecorrente, statusDespesa } from "../acoes";


type SP = Promise<{ competencia?: string; aba?: string; msg?: string }>;

export default async function Despesas({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("financeiro.ver");
  const editar = pode(u, "financeiro.editar");
  const CATEGORIAS = lerConfig(getDb(), "categorias_despesa");
  const sp = await searchParams;
  const comp = sp.competencia || mesAtual();
  const aba = sp.aba === "recorrentes" ? "recorrentes" : "mes";
  const db = getDb();
  const d = hoje();
  const sistemas = db.prepare(`SELECT id, nome, cor FROM sistemas WHERE area = 'escritorio' ORDER BY id`).all() as { id: number; nome: string; cor: string }[];
  const despesas = db.prepare(`
    SELECT d.*, s.nome AS sistema, s.cor FROM despesas d LEFT JOIN sistemas s ON s.id = d.sistema_id
    WHERE d.competencia = ? AND ${naAreaOuGeral("escritorio", "d.sistema_id")} ORDER BY d.vencimento`).all(comp) as Record<string, any>[];
  const recorrentes = db.prepare(`
    SELECT r.*, s.nome AS sistema, s.cor FROM despesas_recorrentes r LEFT JOIN sistemas s ON s.id = r.sistema_id
    WHERE ${naAreaOuGeral("escritorio", "r.sistema_id")}
    ORDER BY r.ativa DESC, r.categoria, r.descricao`).all() as Record<string, any>[];

  const validas = despesas.filter((x) => x.status !== "cancelada");
  const total = validas.reduce((t, x) => t + x.valor_centavos, 0);
  const porSistema = new Map<string, { cor: string; v: number }>();
  const porCategoria = new Map<string, number>();
  for (const x of validas) {
    const k = x.sistema ? x.sistema.split(" (")[0] : "Geral / empresa";
    porSistema.set(k, { cor: x.cor ?? "#94a3b8", v: (porSistema.get(k)?.v ?? 0) + x.valor_centavos });
    porCategoria.set(x.categoria, (porCategoria.get(x.categoria) ?? 0) + x.valor_centavos);
  }
  const custoMensalRec = recorrentes.filter((r) => r.ativa).reduce((t, r) => t + r.valor_centavos, 0);
  const voltar = `/despesas?competencia=${comp}`;
  const optsSistema = <>
    <option value="">Geral / empresa</option>
    {sistemas.map((s) => <option key={s.id} value={s.id}>{s.nome.split(" (")[0]}</option>)}
  </>;

  return (
    <>
      <div className="barra">
        <div><h1>Despesas</h1><p className="sub" style={{ margin: 0 }}>Custos por sistema e da empresa.</p></div>
        {aba === "mes" && (
          <div className="acoes">
            <Link className="btn sec" href={`/despesas?competencia=${somarMeses(comp, -1)}`}>← {nomeMes(somarMeses(comp, -1))}</Link>
            <SeletorMes caminho="/despesas" competencia={comp} />
            <Link className="btn sec" href={`/despesas?competencia=${somarMeses(comp, 1)}`}>{nomeMes(somarMeses(comp, 1))} →</Link>
          </div>
        )}
      </div>
      <Aviso msg={sp.msg} />
      <div className="abas">
        <Link className={aba === "mes" ? "ativa" : ""} href={`/despesas?competencia=${comp}`}>Lançamentos de {nomeMes(comp)}</Link>
        <Link className={aba === "recorrentes" ? "ativa" : ""} href="/despesas?aba=recorrentes">Recorrentes ({recorrentes.filter((r) => r.ativa).length})</Link>
      </div>

      {aba === "mes" ? (<>
        <div className="grid kpis">
          <Kpi rot="Total do mês" val={brl(total)} det={`${validas.length} lançamento(s)`} />
          <Kpi rot="Pago" val={brl(validas.filter((x) => x.status === "paga").reduce((t, x) => t + x.valor_centavos, 0))} />
          <Kpi rot="A pagar" val={brl(validas.filter((x) => x.status === "a_pagar").reduce((t, x) => t + x.valor_centavos, 0))} />
          <Kpi rot="Vencido" tom="neg" val={brl(validas.filter((x) => x.status === "a_pagar" && x.vencimento < d).reduce((t, x) => t + x.valor_centavos, 0))} />
        </div>

        <div className="grid duas" style={{ marginBottom: 16 }}>
          <div className="card">
            <h2>Por sistema</h2>
            {[...porSistema].sort((a, b) => b[1].v - a[1].v).map(([k, { cor, v }]) => (
              <div key={k} style={{ marginBottom: 10 }}>
                <div className="barra" style={{ margin: "0 0 4px" }}><span>{k}</span><span className="num">{brl(v)}</span></div>
                <div className="bar-h"><span style={{ width: `${(v / (total || 1)) * 100}%`, background: cor }} /></div>
              </div>
            ))}
            {!porSistema.size && <p className="muted">Sem lançamentos.</p>}
          </div>
          <div className="card">
            <h2>Por categoria</h2>
            {[...porCategoria].sort((a, b) => b[1] - a[1]).map(([k, v]) => (
              <div key={k} style={{ marginBottom: 10 }}>
                <div className="barra" style={{ margin: "0 0 4px" }}><span>{k}</span><span className="num">{brl(v)}</span></div>
                <div className="bar-h"><span style={{ width: `${(v / (total || 1)) * 100}%`, background: "var(--primary)" }} /></div>
              </div>
            ))}
            {!porCategoria.size && <p className="muted">Sem lançamentos.</p>}
          </div>
        </div>

        <div className="card" style={{ marginBottom: 16 }}>
          <div className="barra">
            <h2 style={{ margin: 0 }}>Lançamentos</h2>
{editar && (<>
            <form action={lancarDespesas}><input type="hidden" name="competencia" value={comp} />
              <button className="sec" type="submit">Lançar recorrentes de {nomeMes(comp)}</button></form>
</>)}
          </div>
          <div className="tabela"><table>
            <thead><tr><th>Descrição</th><th>Categoria</th><th>Sistema</th><th>Vencimento</th><th>Situação</th><th className="num">Valor</th><th></th></tr></thead>
            <tbody>
              {despesas.length === 0 && <tr><td colSpan={7} className="muted">Nenhum lançamento neste mês.</td></tr>}
              {despesas.map((x) => (
                <tr key={x.id}>
                  <td>{x.descricao}{(x.fornecedor || x.externo_id) && <div className="muted">
                    {[x.fornecedor, x.externo_id && `importada de ${x.sistema?.split(" (")[0]}`].filter(Boolean).join(" · ")}</div>}</td>
                  <td>{x.categoria}</td>
                  <td>{x.sistema ? <><span className="dot" style={{ background: x.cor }} />{x.sistema.split(" (")[0]}</> : <span className="muted">Geral</span>}</td>
                  <td className={x.status === "a_pagar" && x.vencimento < d ? "neg" : ""}>{dataBR(x.vencimento)}</td>
                  <td><Tag s={x.status} /></td>
                  <td className="num">{brl(x.valor_centavos)}</td>
                  <td>
{editar && (<>
                    <div className="acoes">
                      {x.status === "a_pagar" && <AcaoStatus action={statusDespesa} id={x.id} status="paga" rotulo="Pagar" voltar={voltar} />}
                      <MenuMais rotulo={`Mais ações: ${x.descricao}`}>
                        {x.status === "a_pagar"
                          ? <AcaoStatus action={statusDespesa} id={x.id} status="cancelada" rotulo="Cancelar despesa…" voltar={voltar} classe="mini perigo"
                              confirmar={{ titulo: "Cancelar despesa", botao: "Cancelar despesa", texto: <><strong>{x.descricao}</strong> ({brl(x.valor_centavos)}) sai das contas a pagar e do resultado do mês. Dá para reabrir depois.</> }} />
                          : <AcaoStatus action={statusDespesa} id={x.id} status="a_pagar" rotulo={x.status === "paga" ? "Desfazer pagamento…" : "Reabrir…"} voltar={voltar} classe="mini sec"
                              confirmar={{ titulo: x.status === "paga" ? "Desfazer pagamento" : "Reabrir despesa", botao: x.status === "paga" ? "Desfazer pagamento" : "Reabrir",
                                texto: <><strong>{x.descricao}</strong> volta para as contas a pagar.</> }} />}
                      </MenuMais>
                    </div>

</>)}                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>

{editar && (<>
        <div className="card">
          <h2>Nova despesa avulsa</h2>
          <form action={novaDespesa} className="linha">
            <label>Descrição<input name="descricao" required /></label>
            <label>Categoria<select name="categoria">{CATEGORIAS.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label>Sistema<select name="sistema_id">{optsSistema}</select></label>
            <label>Fornecedor<input name="fornecedor" /></label>
            <label>Valor (R$)<input name="valor" inputMode="decimal" required size={9} placeholder="0,00" /></label>
            <label>Vencimento<input type="date" name="vencimento" defaultValue={`${comp}-05`} required /></label>
            <label>Já paga?<select name="paga"><option value="0">Não</option><option value="1">Sim</option></select></label>
            <button type="submit">Registrar</button>
          </form>
        </div>
</>)}
      </>) : (<>
        <div className="grid kpis">
          <Kpi rot="Custo fixo mensal" val={brl(custoMensalRec)} det="Soma das recorrentes ativas" />
        </div>
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="tabela"><table>
            <thead><tr><th>Descrição</th><th>Categoria</th><th>Sistema</th><th>Dia</th><th>Vigência</th><th className="num">Valor/mês</th><th></th></tr></thead>
            <tbody>
              {recorrentes.length === 0 && <tr><td colSpan={7} className="muted">Cadastre servidores, licenças, salários etc.</td></tr>}
              {recorrentes.map((r) => (
                <tr key={r.id} style={{ opacity: r.ativa ? 1 : 0.5 }}>
                  <td>{r.descricao}{r.fornecedor && <div className="muted">{r.fornecedor}</div>}</td>
                  <td>{r.categoria}</td>
                  <td>{r.sistema ? <><span className="dot" style={{ background: r.cor }} />{r.sistema.split(" (")[0]}</> : <span className="muted">Geral</span>}</td>
                  <td>{r.dia_vencimento}</td>
                  <td>{dataBR(r.inicio)}{r.fim ? ` até ${dataBR(r.fim)}` : ""}</td>
                  <td className="num">{brl(r.valor_centavos)}</td>
                  <td>{editar && (<>
<form action={alternarRecorrente}><input type="hidden" name="id" value={r.id} />
                    <button className="mini sec">{r.ativa ? "Desativar" : "Ativar"}</button></form>
</>)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
{editar && (<>
        <div className="card">
          <h2>Nova despesa recorrente</h2>
          <form action={novaDespesaRecorrente} className="linha">
            <label>Descrição<input name="descricao" required placeholder="Servidor VPS, salário…" /></label>
            <label>Categoria<select name="categoria">{CATEGORIAS.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label>Sistema<select name="sistema_id">{optsSistema}</select></label>
            <label>Fornecedor<input name="fornecedor" /></label>
            <label>Valor/mês (R$)<input name="valor" inputMode="decimal" required size={9} /></label>
            <label>Dia venc.<input type="number" name="dia_vencimento" min={1} max={31} defaultValue={5} style={{ width: 70 }} /></label>
            <label>Início<input type="date" name="inicio" defaultValue={hoje()} /></label>
            <label>Fim (opcional)<input type="date" name="fim" /></label>
            <button type="submit">Cadastrar</button>
          </form>
        </div>

</>)}      </>)}
    </>
  );
}
