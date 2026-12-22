import Link from "next/link";
import { redirect } from "next/navigation";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { historico, resumoDoMes, type Sistema } from "@/lib/financeiro";
import { nomeEvento } from "@/lib/eventos";
import { linkAbrir } from "@/lib/sso";
import { pode, podeAbrir } from "@/lib/usuarios";
import { brl, dataBR, hoje, mesAtual, nomeMes, plural } from "@/lib/util";
import { Aviso, Barras, Kpi, Tag } from "@/components/ui";
import { salvarSistema, sincronizarSistema } from "../acoes";

export const dynamic = "force-dynamic";

/**
 * Dashboard ZapFlow: tudo do atendimento (WhatsApp, CRM, funil, agenda) e o financeiro próprio do ZapFlow.
 * Fica separado das telas do escritório, que não mostram nada do ZapFlow.
 */

type Resumo = {
  atualizado_em: string;
  contatos: { total: number; novos_30d: number; ativos_7d: number };
  mensagens_30d: { recebidas: number; enviadas: number; pela_ia: number };
  recebidas_por_dia: { dia: string; quantidade: number }[];
  funil: { id: string; nome: string; quantidade: number; valor_centavos: number }[];
  pedidos: { abertos: number; ultimos_30d: number; valor_30d_centavos: number };
  agenda: { titulo: string; quando: string; contato: string | null }[];
};

async function buscarResumo(s: Sistema): Promise<{ ok: true; r: Resumo } | { ok: false; erro: string }> {
  if (!s.api_url) return { ok: false, erro: "A conexão com o ZapFlow ainda não foi configurada." };
  const url = s.api_url.includes("{recurso}") ? s.api_url.replace("{recurso}", "resumo") : `${s.api_url.replace(/\/+$/, "")}/central/resumo`;
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${s.api_token ?? ""}` }, cache: "no-store", signal: AbortSignal.timeout(4000) });
    if (!res.ok) return { ok: false, erro: `O ZapFlow respondeu ${res.status}.` };
    return { ok: true, r: (await res.json()) as Resumo };
  } catch {
    return { ok: false, erro: "O ZapFlow não respondeu. Ele está aberto?" };
  }
}

function BarrasDia({ dados }: { dados: { dia: string; quantidade: number }[] }) {
  const dias: { dia: string; q: number }[] = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.parse(`${hoje()}T00:00:00Z`) - i * 86400000).toISOString().slice(0, 10);
    dias.push({ dia: d, q: dados.find((x) => x.dia === d)?.quantidade ?? 0 });
  }
  const max = Math.max(1, ...dias.map((d) => d.q));
  const W = 560, H = 150, B = 22, larg = W / dias.length;
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Mensagens recebidas por dia">
        <line x1={0} x2={W} y1={H - B} y2={H - B} stroke="var(--border)" />
        {dias.map((d, i) => {
          const h = ((H - B - 14) * d.q) / max;
          return (
            <g key={d.dia}>
              <rect x={i * larg + 4} width={larg - 8} y={H - B - h} height={h} rx="2" fill="#ea580c">
                <title>{`${dataBR(d.dia)}: ${plural(d.q, "mensagem")}`}</title>
              </rect>
              {d.q > 0 && <text x={i * larg + larg / 2} y={H - B - h - 3} textAnchor="middle" fontSize="9" fill="var(--muted)">{d.q}</text>}
              {i % 2 === 0 && <text x={i * larg + larg / 2} y={H - 7} textAnchor="middle" fontSize="9" fill="var(--muted)">{d.dia.slice(8, 10)}/{d.dia.slice(5, 7)}</text>}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default async function DashboardZapFlow({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const u = await exigirLogin();
  if (!podeAbrir(u, "zapflow")) redirect("/?msg=" + encodeURIComponent("Você não tem acesso ao ZapFlow."));
  const { msg } = await searchParams;
  const db = getDb();
  const s = db.prepare(`SELECT * FROM sistemas WHERE slug = 'zapflow'`).get() as unknown as Sistema | undefined;
  if (!s) return <p>ZapFlow não cadastrado.</p>;
  const abrir = linkAbrir(s);
  const resumo = await buscarResumo(s);
  const verFinanceiro = pode(u, "financeiro.ver");
  const admin = pode(u, "integracoes");
  const comp = mesAtual();
  const d = hoje();

  return (
    <>
      <div className="barra">
        <div>
          <h1>ZapFlow</h1>
          <p className="sub" style={{ margin: 0 }}>Atendimento por WhatsApp, CRM, funil e agenda. Fica separado do financeiro do escritório.</p>
        </div>
        {abrir && <a className="btn" href={abrir} target="_blank" rel="noopener noreferrer">Abrir ZapFlow ↗</a>}
      </div>
      <Aviso msg={msg} />

      {/* ---------------- atendimento ---------------- */}
      {!resumo.ok ? (
        <div className="aviso erro">{resumo.erro} Os números de atendimento aparecem aqui quando o ZapFlow estiver ligado.</div>
      ) : (
        <>
          <div className="grid kpis">
            <Kpi rot="Contatos" val={(resumo.r.contatos.total).toLocaleString("pt-BR")} det={`+${resumo.r.contatos.novos_30d} nos últimos 30 dias`} />
            <Kpi rot="Conversas em 7 dias" val={(resumo.r.contatos.ativos_7d).toLocaleString("pt-BR")} />
            <Kpi rot="Recebidas em 30 dias" val={(resumo.r.mensagens_30d.recebidas).toLocaleString("pt-BR")} />
            <Kpi rot="Enviadas em 30 dias" val={(resumo.r.mensagens_30d.enviadas).toLocaleString("pt-BR")}
                 det={resumo.r.mensagens_30d.enviadas ? `${Math.round((resumo.r.mensagens_30d.pela_ia / resumo.r.mensagens_30d.enviadas) * 100)}% pela IA` : undefined} />
            <Kpi rot="Pedidos em aberto" val={(resumo.r.pedidos.abertos).toLocaleString("pt-BR")} det={`${resumo.r.pedidos.ultimos_30d} nos últimos 30 dias`} />
            <Kpi rot="Vendas em 30 dias" val={brl(resumo.r.pedidos.valor_30d_centavos)} />
          </div>
          <div className="grid duas" style={{ marginBottom: 16 }}>
            <div className="card">
              <h2>Mensagens recebidas por dia</h2>
              <BarrasDia dados={resumo.r.recebidas_por_dia} />
            </div>
            <div className="card">
              <h2>Funil de vendas</h2>
              {resumo.r.funil.length === 0 && <p className="muted">Sem etapas configuradas no ZapFlow.</p>}
              {(() => {
                const max = Math.max(1, ...resumo.r.funil.map((f) => f.quantidade));
                return resumo.r.funil.map((f) => (
                  <div key={f.id} style={{ marginBottom: 10 }}>
                    <div className="barra" style={{ margin: "0 0 4px" }}>
                      <span>{f.nome}</span>
                      <span className="num">{f.quantidade.toLocaleString("pt-BR")}{f.valor_centavos ? <span className="muted"> · {brl(f.valor_centavos)}</span> : null}</span>
                    </div>
                    <div className="bar-h"><span style={{ width: `${(f.quantidade / max) * 100}%`, background: "#ea580c" }} /></div>
                  </div>
                ));
              })()}
            </div>
          </div>
          <div className="card" style={{ marginBottom: 16 }}>
            <h2>Próximos compromissos</h2>
            {resumo.r.agenda.length === 0 ? <p className="muted">Nenhum compromisso agendado.</p> : (
              <div className="tabela"><table><tbody>
                {resumo.r.agenda.map((a, i) => (
                  <tr key={i}>
                    <td style={{ whiteSpace: "nowrap" }}>{new Date(a.quando).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</td>
                    <td>{a.titulo}</td><td className="muted">{a.contato ?? ""}</td>
                  </tr>
                ))}
              </tbody></table></div>
            )}
            <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>Atualizado em {new Date(resumo.r.atualizado_em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}.</p>
          </div>
        </>
      )}

      {/* ---------------- financeiro do ZapFlow ---------------- */}
      {verFinanceiro && (() => {
        const r = resumoDoMes(db, comp, "zapflow");
        const hist = historico(db, comp, 6, "zapflow");
        const receber = db.prepare(`
          SELECT f.descricao, f.valor_centavos, f.vencimento, c.nome AS cliente FROM faturas f JOIN clientes c ON c.id = f.cliente_id
          WHERE f.status = 'pendente' AND f.sistema_id = ? ORDER BY f.vencimento LIMIT 8`).all(s.id) as Record<string, any>[];
        return (
          <>
            <h2 style={{ marginTop: 24 }}>Financeiro do ZapFlow — {nomeMes(comp)}</h2>
            <p className="sub" style={{ marginTop: -6 }}>Contas a receber e a pagar lançadas no ZapFlow. Não entram nos números do escritório.</p>
            <div className="grid kpis">
              <Kpi rot="Faturado no mês" val={brl(r.faturado)} det={`Recebido ${brl(r.recebido)}`} />
              <Kpi rot="A receber no mês" val={brl(r.aReceber)} />
              <Kpi rot="Em atraso (total)" val={brl(r.atrasadoTotal)} tom={r.atrasadoTotal ? "neg" : undefined} det={`${plural(r.faturasAtrasadas, "conta")}`} />
              <Kpi rot="Despesas do mês" val={brl(r.despesasTotal)} />
              <Kpi rot="Resultado do mês" val={brl(r.resultado)} tom={r.resultado > 0 ? "pos" : r.resultado < 0 ? "neg" : undefined} />
              <Kpi rot="Receita recorrente" val={brl(r.mrr)} det="Contratos ativos" />
            </div>
            <div className="grid duas" style={{ marginBottom: 16 }}>
              <div className="card">
                <h2>Receitas × despesas (6 meses)</h2>
                {hist.every((h) => !h.receita && !h.despesa) ? <p className="muted">Sem lançamentos nos últimos 6 meses.</p> : <Barras rotulos={hist.map((h) => h.competencia)}
                  series={[{ nome: "Receitas", cor: "#ea580c", valores: hist.map((h) => h.receita) }, { nome: "Despesas", cor: "#ef4444", valores: hist.map((h) => h.despesa) }]} />}
              </div>
              <div className="card">
                <h2>Contas a receber</h2>
                {receber.length === 0 ? <p className="muted">Nada em aberto.</p> : (
                  <div className="tabela"><table><tbody>
                    {receber.map((f, i) => (
                      <tr key={i}>
                        <td>{f.cliente}<div className="muted">{f.descricao}</div></td>
                        <td className={f.vencimento < d ? "neg" : ""}>{dataBR(f.vencimento)}</td>
                        <td className="num">{brl(f.valor_centavos)}</td>
                      </tr>
                    ))}
                  </tbody></table></div>
                )}
              </div>
            </div>
          </>
        );
      })()}

      {/* ---------------- conexão (administradores) ---------------- */}
      {admin && (() => {
        const log = db.prepare(`SELECT tipo, status, mensagem, criado_em FROM eventos_integracao WHERE sistema_id = ? ORDER BY id DESC LIMIT 8`)
          .all(s.id) as Record<string, string>[];
        return (
          <details className="card" style={{ marginTop: 8 }}>
            <summary>Conexão com o ZapFlow</summary>
            <p className="muted" style={{ marginTop: 0 }}>
              Última sincronização: {s.ultima_sync ? new Date(s.ultima_sync + "Z").toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "nunca"}.
              O programa do escritório (Central do Escritorio.exe) já configura isto sozinho.
            </p>
            <form action={sincronizarSistema} style={{ marginBottom: 12 }}>
              <input type="hidden" name="id" value={s.id} /><input type="hidden" name="voltar" value="/zapflow" />
              <button type="submit" disabled={!s.api_url}>Sincronizar agora</button>
            </form>
            <form action={salvarSistema} className="linha">
              <input type="hidden" name="id" value={s.id} /><input type="hidden" name="voltar" value="/zapflow" />
              <label style={{ flex: 1, minWidth: 220 }}>URL da API<input name="api_url" defaultValue={s.api_url ?? ""} placeholder="http://127.0.0.1:4180/api" /></label>
              <label>Token {s.api_token ? "(definido)" : ""}<input name="api_token" type="password" placeholder={s.api_token ? "•••••• manter" : "CENTRAL_TOKEN do ZapFlow"} /></label>
              <label style={{ flex: 1, minWidth: 200 }}>Endereço para abrir<input name="app_url" defaultValue={s.app_url ?? ""} placeholder="http://127.0.0.1:4180" /></label>
              <input type="hidden" name="sso" value="0" />
              <label className="check"><input type="checkbox" name="sso" value="1" defaultChecked={Boolean(s.sso)} /> Login unificado</label>
              <button className="sec" type="submit">Salvar</button>
            </form>
            <div className="tabela" style={{ marginTop: 12 }}><table>
              <thead><tr><th>Quando</th><th>Evento</th><th>Situação</th><th>Mensagem</th></tr></thead>
              <tbody>
                {log.length === 0 && <tr><td colSpan={4} className="muted">Nenhum evento ainda.</td></tr>}
                {log.map((e, i) => (
                  <tr key={i}><td>{new Date(e.criado_em + "Z").toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</td><td>{nomeEvento(e.tipo)}</td><td><Tag s={e.status} /></td><td>{e.mensagem}</td></tr>
                ))}
              </tbody>
            </table></div>
          </details>
        );
      })()}
    </>
  );
}
