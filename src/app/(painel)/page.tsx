import Link from "next/link";
import { getDb } from "@/lib/db";
import { historico, projetar, resumoDoMes, saldoRealizado, type Sistema } from "@/lib/financeiro";
import { lerConfig } from "@/lib/config";
import { brl, dataBR, hoje, mesAtual, nomeMes } from "@/lib/util";
import { Barras, Kpi, Tag } from "@/components/ui";
import { linkAbrir } from "@/lib/sso";
import { naArea, naAreaOuGeral } from "@/lib/financeiro";
import { exigirLogin } from "@/lib/auth";
import { pode, podeAbrir, type Usuario } from "@/lib/usuarios";
import { Aviso } from "@/components/ui";

/** Início de quem não vê o financeiro (ex.: atendimento): atalhos para os sistemas liberados. */
function Inicio({ u, msg }: { u: Usuario; msg?: string }) {
  const sistemas = (getDb().prepare(`SELECT slug, nome, descricao, cor, app_url, sso FROM sistemas ORDER BY id`).all() as
    { slug: string; nome: string; descricao: string | null; cor: string; app_url: string | null; sso: number }[])
    .filter((s) => s.app_url && podeAbrir(u, s.slug));
  return (
    <>
      <h1>Olá, {u.nome.split(" ")[0]}</h1>
      <p className="sub">Escolha o sistema para trabalhar. Você entra já logado.</p>
      <Aviso msg={msg} />
      <div className="grid kpis">
        {sistemas.map((s) => (
          <a key={s.slug} className="card" href={linkAbrir(s)!} target="_blank" rel="noopener noreferrer"
             style={{ borderLeft: `4px solid ${s.cor}`, color: "var(--text)", textDecoration: "none" }}>
            <h2 style={{ marginBottom: 6 }}>{s.nome} ↗</h2>
            <p className="muted" style={{ margin: 0 }}>{s.descricao}</p>
          </a>
        ))}
        {sistemas.length === 0 && <div className="card muted">Nenhum sistema liberado para você ainda. Fale com um administrador.</div>}
      </div>
    </>
  );
}

export default async function VisaoGeral({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const u = await exigirLogin();
  const { msg } = await searchParams;
  if (!pode(u, "financeiro.ver")) return <Inicio u={u} msg={msg} />;
  const db = getDb();
  const comp = mesAtual();
  const r = resumoDoMes(db, comp);
  const hist = historico(db, comp, 6);
  const sistemas = r.sistemas as (Sistema & { mrr: number; assinaturas: number })[];
  const proj = projetar(db, { inicio: comp, meses: 6, saldoInicial: saldoRealizado(db), ...lerConfig(db, "cenarios").base });
  const d = hoje();
  const atrasadas = db.prepare(`
    SELECT f.id, f.descricao, f.valor_centavos, f.vencimento, c.nome AS cliente, c.id AS cliente_id
    FROM faturas f JOIN clientes c ON c.id = f.cliente_id
    WHERE f.status = 'pendente' AND f.vencimento < ? AND ${naArea("escritorio", "f.sistema_id")} ORDER BY f.vencimento LIMIT 6`).all(d) as Record<string, any>[];
  const contas = db.prepare(`
    SELECT id, descricao, valor_centavos, vencimento FROM despesas
    WHERE status = 'a_pagar' AND vencimento <= date(?, '+15 days') AND ${naAreaOuGeral("escritorio")} ORDER BY vencimento LIMIT 6`).all(d) as Record<string, any>[];
  const integ = db.prepare(`SELECT status, COUNT(*) q FROM eventos_integracao WHERE criado_em >= datetime('now','-1 day') AND ${naAreaOuGeral("escritorio")} GROUP BY 1`)
    .all() as { status: string; q: number }[];
  const errosInteg = integ.find((i) => i.status === "erro")?.q ?? 0;

  return (
    <>
      <h1>Visão geral</h1>
      <p className="sub">Competência {nomeMes(comp)} · Portal, Sistema Contábil e Minhas Finanças: o financeiro do escritório.</p>
      <Aviso msg={msg} />

      <div className="grid kpis">
        <Kpi rot="MRR (receita recorrente)" val={brl(r.mrr)} det={`${r.clientesAtivos} clientes ativos`} />
        <Kpi rot="Faturado no mês" val={brl(r.faturado)} det={`Recebido ${brl(r.recebido)}`} />
        <Kpi rot="Despesas do mês" val={brl(r.despesasTotal)} det={`A pagar ${brl(r.despesasAPagar)}`} />
        <Kpi rot="Resultado do mês" val={brl(r.resultado)} tom={r.resultado >= 0 ? "pos" : "neg"} det="Faturado − despesas" />
        <Kpi rot="Em atraso (total)" val={brl(r.atrasadoTotal)} tom={r.atrasadoTotal ? "neg" : undefined}
             det={`${r.faturasAtrasadas} fatura(s)`} />
        <Kpi rot="Saldo projetado em 6 meses" val={brl(proj.at(-1)!.saldo)} tom={proj.at(-1)!.saldo >= 0 ? "pos" : "neg"}
             det="Cenário base" />
      </div>

      <div className="grid duas" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>Receita por sistema × despesas (6 meses)</h2>
          <Barras
            rotulos={hist.map((h) => h.competencia)}
            series={[
              ...sistemas.map((s) => ({ nome: s.nome.split(" (")[0], cor: s.cor, valores: hist.map((h) => h.porSistema[s.id] ?? 0) })),
              { nome: "Despesas", cor: "#ef4444", valores: hist.map((h) => h.despesa) },
            ]}
            empilhar={[sistemas.map((s) => s.nome.split(" (")[0]), ["Despesas"]]}
          />
        </div>
        <div className="card">
          <h2>Sistemas</h2>
          <div className="tabela"><table>
            <thead><tr><th>Sistema</th><th>Status</th><th className="num">Assinaturas</th><th className="num">MRR</th></tr></thead>
            <tbody>
              {sistemas.map((s) => (
                <tr key={s.id}>
                  <td><span className="dot" style={{ background: s.cor }} />
                    {s.app_url ? <a href={linkAbrir(s)!} target="_blank" rel="noopener noreferrer">{s.nome} ↗</a> : s.nome}</td>
                  <td><Tag s={s.status} /></td>
                  <td className="num">{s.assinaturas}</td>
                  <td className="num">{brl(s.mrr)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <p className="muted" style={{ marginTop: 12 }}>
            Integrações nas últimas 24h: {integ.reduce((t, i) => t + i.q, 0)} evento(s)
            {errosInteg > 0 && <> · <Link href="/integracoes" className="neg">{errosInteg} com erro</Link></>}
          </p>
        </div>
      </div>

      <div className="grid duas">
        <div className="card">
          <h2>Faturas em atraso</h2>
          {atrasadas.length === 0 ? <p className="muted">Nenhuma fatura em atraso.</p> : (
            <div className="tabela"><table><tbody>
              {atrasadas.map((f) => (
                <tr key={f.id}>
                  <td><Link href={`/clientes?id=${f.cliente_id}`}>{f.cliente}</Link><div className="muted">{f.descricao}</div></td>
                  <td>{dataBR(f.vencimento)}</td>
                  <td className="num neg">{brl(f.valor_centavos)}</td>
                </tr>
              ))}
            </tbody></table></div>
          )}
        </div>
        <div className="card">
          <h2>Contas a pagar (próximos 15 dias)</h2>
          {contas.length === 0 ? <p className="muted">Nada a pagar nos próximos dias.</p> : (
            <div className="tabela"><table><tbody>
              {contas.map((c) => (
                <tr key={c.id}>
                  <td>{c.descricao}</td>
                  <td>{c.vencimento < d ? <span className="neg">{dataBR(c.vencimento)}</span> : dataBR(c.vencimento)}</td>
                  <td className="num">{brl(c.valor_centavos)}</td>
                </tr>
              ))}
            </tbody></table></div>
          )}
        </div>
      </div>
    </>
  );
}
