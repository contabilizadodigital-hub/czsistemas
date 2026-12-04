import Link from "next/link";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { pode } from "@/lib/usuarios";
import { naArea, naAreaOuGeral } from "@/lib/financeiro";
import { brl, dataBR, hoje, mesAtual, nomeMes, somarMeses } from "@/lib/util";
import { AcaoStatus, Aviso, Kpi, SeletorMes, Tag, statusFatura } from "@/components/ui";
import { gerarFaturas, novaFatura, statusFatura as acaoStatus } from "../acoes";

type SP = Promise<{ competencia?: string; sistema?: string; status?: string; msg?: string }>;

export default async function Faturamento({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("financeiro.ver");
  const editar = pode(u, "financeiro.editar");
  const sp = await searchParams;
  const comp = sp.competencia || mesAtual();
  const db = getDb();
  const d = hoje();
  const sistemas = db.prepare(`SELECT id, nome, cor FROM sistemas WHERE area = 'escritorio' ORDER BY id`).all() as { id: number; nome: string; cor: string }[];
  const clientes = db.prepare(`SELECT id, nome FROM clientes WHERE ativo = 1 AND ${naAreaOuGeral("escritorio", "sistema_origem_id")} ORDER BY nome`).all() as { id: number; nome: string }[];

  const filtros: string[] = ["f.competencia = ?", naArea("escritorio", "f.sistema_id")];
  const args: (string | number)[] = [comp];
  if (sp.sistema) { filtros.push("f.sistema_id = ?"); args.push(Number(sp.sistema)); }
  if (sp.status === "atrasada") { filtros.push("f.status = 'pendente' AND f.vencimento < ?"); args.push(d); }
  else if (sp.status) { filtros.push("f.status = ?"); args.push(sp.status); }

  const faturas = db.prepare(`
    SELECT f.*, c.nome AS cliente, s.nome AS sistema, s.cor FROM faturas f
    JOIN clientes c ON c.id = f.cliente_id JOIN sistemas s ON s.id = f.sistema_id
    WHERE ${filtros.join(" AND ")} ORDER BY f.vencimento, c.nome`).all(...args) as Record<string, any>[];

  const tot = (fn: (f: Record<string, any>) => boolean) => faturas.filter(fn).reduce((t, f) => t + f.valor_centavos, 0);
  const ativas = (f: Record<string, any>) => f.status !== "cancelada";
  const voltar = `/faturamento?competencia=${comp}${sp.sistema ? `&sistema=${sp.sistema}` : ""}${sp.status ? `&status=${sp.status}` : ""}`;
  const qs = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams({ competencia: comp, ...(sp.sistema ? { sistema: sp.sistema } : {}), ...(sp.status ? { status: sp.status } : {}) });
    for (const [k, v] of Object.entries(extra)) v ? p.set(k, v) : p.delete(k);
    return `/faturamento?${p}`;
  };

  return (
    <>
      <div className="barra">
        <div><h1>Faturamento</h1><p className="sub" style={{ margin: 0 }}>Faturas de {nomeMes(comp)} de todos os sistemas.</p></div>
        <div className="acoes">
          <Link className="btn sec" href="/cobranca">Cobrança →</Link>
          <Link className="btn sec" href={qs({ competencia: somarMeses(comp, -1) })}>← {nomeMes(somarMeses(comp, -1))}</Link>
          <SeletorMes caminho="/faturamento" competencia={comp} />
          <Link className="btn sec" href={qs({ competencia: somarMeses(comp, 1) })}>{nomeMes(somarMeses(comp, 1))} →</Link>
        </div>
      </div>
      <Aviso msg={sp.msg} />

      <div className="grid kpis">
        <Kpi rot="Faturado" val={brl(tot(ativas))} det={`${faturas.filter(ativas).length} fatura(s)`} />
        <Kpi rot="Recebido" val={brl(tot((f) => f.status === "paga"))} tom="pos" />
        <Kpi rot="A receber" val={brl(tot((f) => f.status === "pendente" && f.vencimento >= d))} />
        <Kpi rot="Em atraso" val={brl(tot((f) => f.status === "pendente" && f.vencimento < d))} tom="neg" />
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="barra" style={{ marginBottom: 8 }}>
          <div className="abas" style={{ margin: 0 }}>
            <Link className={!sp.sistema ? "ativa" : ""} href={qs({ sistema: undefined })}>Todos</Link>
            {sistemas.map((s) => (
              <Link key={s.id} className={sp.sistema === String(s.id) ? "ativa" : ""} href={qs({ sistema: String(s.id) })}>
                {s.nome.split(" (")[0]}
              </Link>
            ))}
          </div>
          <div className="abas" style={{ margin: 0 }}>
            {[["", "Todas"], ["pendente", "Pendentes"], ["atrasada", "Atrasadas"], ["paga", "Pagas"]].map(([k, r]) => (
              <Link key={k} className={(sp.status ?? "") === k ? "ativa" : ""} href={qs({ status: k || undefined })}>{r}</Link>
            ))}
          </div>
        </div>
        <div className="tabela"><table>
          <thead><tr><th>Cliente</th><th>Sistema</th><th>Descrição</th><th>Vencimento</th><th>Status</th><th className="num">Valor</th><th></th></tr></thead>
          <tbody>
            {faturas.length === 0 && <tr><td colSpan={7} className="muted">Nenhuma fatura. Use “Gerar faturas do mês” abaixo para criar as cobranças das assinaturas.</td></tr>}
            {faturas.map((f) => {
              const st = statusFatura(f.status, f.vencimento, d);
              return (
                <tr key={f.id}>
                  <td><Link href={`/clientes?id=${f.cliente_id}`}>{f.cliente}</Link></td>
                  <td><span className="dot" style={{ background: f.cor }} />{f.sistema.split(" (")[0]}</td>
                  <td>{f.descricao}{f.externo_id && <div className="muted">ext. #{f.externo_id}</div>}</td>
                  <td>{dataBR(f.vencimento)}</td>
                  <td><Tag s={st} />{f.pago_em && <div className="muted">{dataBR(f.pago_em)}{f.forma_pagamento ? ` · ${f.forma_pagamento}` : ""}</div>}</td>
                  <td className="num">{brl(f.valor_centavos)}</td>
                  <td>
{editar && (<>
                    <div className="acoes">
                      {f.status === "pendente" && <>
                        <AcaoStatus action={acaoStatus} id={f.id} status="paga" rotulo="Dar baixa" voltar={voltar}>
                          <select name="forma_pagamento" defaultValue="pix" aria-label="Forma de pagamento">
                            <option value="pix">Pix</option><option value="boleto">Boleto</option><option value="cartao">Cartão</option><option value="transferencia">Transf.</option>
                          </select>
                        </AcaoStatus>
                        <AcaoStatus action={acaoStatus} id={f.id} status="cancelada" rotulo="Cancelar" voltar={voltar} classe="mini perigo" />
                      </>}
                      {f.status !== "pendente" && <AcaoStatus action={acaoStatus} id={f.id} status="pendente" rotulo="Reabrir" voltar={voltar} classe="mini sec" />}
                    </div>

</>)}                  </td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      </div>

{editar && (<>
      <div className="grid duas">
        <div className="card">
          <h2>Gerar faturas do mês</h2>
          <p className="muted">Cria as cobranças de {nomeMes(comp)} para todas as assinaturas ativas (mensal, trimestral e anual). Pode rodar de novo sem duplicar.</p>
          <form action={gerarFaturas} className="linha">
            <input type="hidden" name="competencia" value={comp} />
            <button type="submit">Gerar faturas de {nomeMes(comp)}</button>
          </form>
        </div>
        <div className="card">
          <h2>Fatura avulsa</h2>
          <form action={novaFatura} className="linha">
            <label>Cliente<select name="cliente_id" required>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
            <label>Sistema<select name="sistema_id">{sistemas.map((s) => <option key={s.id} value={s.id}>{s.nome.split(" (")[0]}</option>)}</select></label>
            <label>Descrição<input name="descricao" placeholder="Implantação, consultoria…" required /></label>
            <label>Valor (R$)<input name="valor" inputMode="decimal" placeholder="0,00" required size={9} /></label>
            <label>Vencimento<input type="date" name="vencimento" defaultValue={`${comp}-10`} required /></label>
            <button type="submit">Criar</button>
          </form>
        </div>
      </div>
</>)}
    </>
  );
}
