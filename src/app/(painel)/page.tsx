import Link from "next/link";
import { listaReajustes } from "@/lib/reajuste";
import { avaliarRisco } from "@/lib/risco";
import { getDb } from "@/lib/db";
import { historico, projetar, resumoDoMes, saldoRealizado, type Sistema } from "@/lib/financeiro";
import { lerConfig, todasConfig } from "@/lib/config";
import { brl, dataBR, hoje, mesAtual, nomeMes } from "@/lib/util";
import { Barras, Kpi, Tag } from "@/components/ui";
import { linkAbrir } from "@/lib/sso";
import { naArea, naAreaOuGeral } from "@/lib/financeiro";
import { exigirLogin } from "@/lib/auth";
import { pode, podeAbrir, type Usuario } from "@/lib/usuarios";
import { Aviso } from "@/components/ui";
import { carteiraPorRegime, concentracao, equilibrio, inadimplenciaPorIdade, movimento, rentabilidade } from "@/lib/analise";
import { lerCache } from "@/lib/crescimento";
import { diagnosticoFinanceiro } from "@/lib/diagnostico";
import { pendenciasCadastro } from "@/lib/cadastro";
import { faltasFiscais, lerFiscal, resumoNotas } from "@/lib/nfse/servico";
import { PainelAtrasos, PainelConcentracao, PainelEquilibrio, PainelRegime } from "@/components/analise";

/** "há 4 min", "há 2 h", "em 01/12". */
function desde(iso: string) {
  const t = Date.parse(iso.includes("T") || iso.endsWith("Z") ? iso : iso.replace(" ", "T") + "Z");
  if (Number.isNaN(t)) return "";
  const min = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  if (min < 24 * 60) return `há ${Math.round(min / 60)} h`;
  return `em ${dataBR(new Date(t).toISOString().slice(0, 10))}`;
}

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
  const contas = db.prepare(`
    SELECT id, descricao, valor_centavos, vencimento FROM despesas
    WHERE status = 'a_pagar' AND vencimento <= date(?, '+15 days') AND ${naAreaOuGeral("escritorio")} ORDER BY vencimento LIMIT 6`).all(d) as Record<string, any>[];
  const integ = db.prepare(`SELECT status, COUNT(*) q FROM eventos_integracao WHERE criado_em >= datetime('now','-1 day') AND ${naAreaOuGeral("escritorio")} GROUP BY 1`)
    .all() as { status: string; q: number }[];
  const errosInteg = integ.find((i) => i.status === "erro")?.q ?? 0;
  const ultimaSync = (db.prepare(`SELECT MAX(ultima_sync) u FROM sistemas WHERE area = 'escritorio'`).get() as { u: string | null }).u;
  const atrasos = inadimplenciaPorIdade(db);
  const cfg = todasConfig(db);
  const cresc = lerCache(db, "30d");
  const cadastro = pendenciasCadastro(db, cfg.horas_padrao_regime);
  // NFS-e: só aparece depois que o CNPJ do escritório foi preenchido em Configurações › Fiscal
  const fiscalIniciado = Boolean(lerFiscal(db).cnpj);
  const faltaFiscal = fiscalIniciado ? faltasFiscais(db) : [];
  const nf = resumoNotas(db);
  const rent = rentabilidade(db, { valorHoraMeta: cfg.valor_hora_meta, indicePct: cfg.indice_reajuste_pct, horasPadrao: cfg.horas_padrao_regime });
  // "Precisa de atenção": o que pede ação hoje, do mais urgente ao menos
  const atencao: { chave: string; href: string; nome: string; motivo: string; valor: string; tom?: "neg" }[] = [
    ...atrasos.clientes.slice(0, 5).map((c) => ({ chave: `a${c.cliente_id}`, href: `/clientes?id=${c.cliente_id}`, nome: c.nome,
      motivo: `${c.dias} ${c.dias === 1 ? "dia" : "dias"} em atraso · ${c.faturas} fatura(s)`, valor: brl(c.valor), tom: "neg" as const })),
    ...contas.filter((c) => c.vencimento < d).map((c) => ({ chave: `d${c.id}`, href: "/despesas", nome: String(c.descricao),
      motivo: `conta vencida em ${dataBR(c.vencimento)}`, valor: brl(c.valor_centavos), tom: "neg" as const })),
    ...listaReajustes(db, d, cfg.indice_reajuste_pct).filter((l) => l.situacao === "reajustar").slice(0, 5).map((l) => ({ chave: `r${l.assinatura_id}`,
      href: `/reajustes?a=${l.assinatura_id}`, nome: l.cliente,
      motivo: `${l.meses} meses sem reajuste${l.avisadoEm ? " · já avisado" : ""}`, valor: l.sugerido !== l.valor ? `+${brl(l.sugerido - l.valor)}` : "—" })),
    ...avaliarRisco(db, d, null).filter((c) => c.nivel === "alto" && !c.tudoCertoAte).slice(0, 3).map((c) => ({ chave: `k${c.id}`, href: `/risco?c=${c.id}`,
      nome: c.nome, motivo: `risco de sair: ${c.sinais[0]?.texto ?? ""}`, valor: `${brl(c.mensal)}/mês`, tom: "neg" as const })),
    ...rent.linhas.filter((l) => l.abaixoDaMeta).slice(0, 5).map((l) => ({ chave: `h${l.id}`, href: "/rentabilidade", nome: l.nome,
      motivo: "hora abaixo da meta", valor: `${brl(l.porHora!)}/h` })),
    // diagnóstico (financeiro da Central + redes/site do Painel de crescimento): só o que está "para agir"
    ...[diagnosticoFinanceiro(db), ...(cresc?.dados.diagnostico ?? [])].flatMap((a) => a.itens.filter((i) => i.status === "ruim" && a.area !== "Dados")
      .map((i, k) => ({ chave: `g${a.area}${k}`, href: "/crescimento?aba=diagnostico", nome: `${a.area} · ${i.nome}`, motivo: i.acao, valor: i.valor }))),
    ...(nf.rejeitadas + nf.semResposta ? [{ chave: "nfse-rej", href: "/faturamento#fila", nome: "Notas fiscais",
      motivo: `${nf.rejeitadas + nf.semResposta} nota(s) rejeitada(s) ou sem resposta${nf.ambiente === "2" ? " · ambiente de testes" : ""}`, valor: "corrigir", tom: "neg" as const }] : []),
    ...(nf.pagasSemNota ? [{ chave: "nfse-sem", href: "/faturamento?status=paga&nota=sem", nome: "Notas fiscais",
      motivo: `${nf.pagasSemNota} fatura(s) paga(s) sem nota`, valor: "emitir" }] : []),
    ...(errosInteg ? [{ chave: "integ", href: "/integracoes", nome: "Integrações", motivo: `${errosInteg} evento(s) com erro nas últimas 24h`, valor: "ver", tom: "neg" as const }] : []),
  ];

  return (
    <>
      <div className="topo">
        <div>
          <h1>Painel do escritório</h1>
          <p className="sub">{nomeMes(comp)} · Portal, Sistema Contábil e Minhas Finanças</p>
        </div>
        <span className="pilula">{ultimaSync ? `sincronizado ${desde(ultimaSync)}` : "ainda não sincronizado"}</span>
      </div>
      <Aviso msg={msg} />

      <div className="grid kpis">
        <Kpi rot="Receita recorrente (mês)" val={brl(r.mrr)} det={`${r.clientesAtivos} clientes ativos`} />
        <Kpi rot="Faturado no mês" val={brl(r.faturado)} det={`Recebido ${brl(r.recebido)}`} />
        <Kpi rot="Despesas do mês" val={brl(r.despesasTotal)} det={`A pagar ${brl(r.despesasAPagar)}`} />
        <Kpi rot="Resultado do mês" val={brl(r.resultado)} tom={r.resultado >= 0 ? "pos" : "neg"} det="Faturado − despesas" />
        <Kpi rot="Em atraso (total)" val={brl(r.atrasadoTotal)} tom={r.atrasadoTotal ? "neg" : undefined}
             det={`${r.faturasAtrasadas} fatura(s)`} />
        <Kpi rot="Saldo projetado em 6 meses" val={brl(proj.at(-1)!.saldo)} tom={proj.at(-1)!.saldo >= 0 ? "pos" : "neg"}
             det="Cenário base" />
      </div>

      {(cadastro.length > 0 || faltaFiscal.length > 0) && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="barra" style={{ marginBottom: 6 }}>
            <h2 style={{ margin: 0 }}>Completar cadastro</h2>
            <Link className="btn mini sec" href="/clientes?falta=regime">Resolver em lote</Link>
          </div>
          <p className="muted" style={{ marginTop: 0 }}>Sem esses dados, Obrigações, Cobrança, Rentabilidade e a nota fiscal ficam vazias ou incompletas.</p>
          <ul className="lista-cadastro">
            {cadastro.map((i) => (
              <li key={i.chave}><Link href={i.href}><strong>{i.qtd}</strong> {i.qtd === 1 ? "cliente" : "clientes"} {i.rotulo} →</Link></li>
            ))}
            {faltaFiscal.length > 0 && <li><Link href="/configuracoes#fiscal">Escritório: falta {faltaFiscal.join(", ")} para emitir nota →</Link></li>}
          </ul>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>Precisa de atenção</h2>
        {atencao.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nada pendente: sem atrasos, contas vencidas ou reajustes atrasados.</p> : (
          <div className="tabela"><table><tbody>
            {atencao.slice(0, 8).map((x) => (
              <tr key={x.chave}>
                <td><Link href={x.href} style={{ color: "var(--text)" }}>{x.nome}</Link></td>
                <td className="muted">{x.motivo}</td>
                <td className={`num ${x.tom ?? ""}`}>{x.valor}</td>
              </tr>
            ))}
          </tbody></table></div>
        )}
        {atencao.length > 8 && <p className="muted" style={{ margin: "10px 0 0" }}>+ {atencao.length - 8} item(ns)</p>}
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
            <thead><tr><th>Sistema</th><th>Situação</th><th className="num">Assinaturas</th><th className="num">Receita mensal</th></tr></thead>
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

      <div className="grid duas" style={{ marginBottom: 16 }}>
        <PainelEquilibrio e={equilibrio(db, comp)} />
        <PainelAtrasos a={atrasos} />
      </div>

      <div className="grid duas" style={{ marginBottom: 16 }}>
        <PainelConcentracao c={concentracao(db)} />
        <PainelRegime r={carteiraPorRegime(db)} m={movimento(db, comp)} />
      </div>

      <div className="grid duas">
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
