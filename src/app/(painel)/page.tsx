import { lerAnalise } from "@/lib/analise-crescimento";
import { Funil, ListaAlertas, notaTela, Saldo } from "@/components/crescimento-analise";
import Link from "next/link";
import { listaReajustes } from "@/lib/reajuste";
import { atividadeRapida, avaliarRisco } from "@/lib/risco";
import { getDb } from "@/lib/db";
import { historico, resumoDoMes, type Sistema } from "@/lib/financeiro";
import { resumoProjecao } from "@/lib/projecao";
import { itensMeuDia, resumoMeuDia } from "@/lib/meu-dia";
import { headers } from "next/headers";
import { PedidoTexto } from "@/components/documentos";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { sistemaZapflow } from "@/lib/fechados";
import { onboardingsAbertos, oportunidades, TIPOS_OPORTUNIDADE } from "@/lib/vendas";
import { diasAte } from "@/lib/vencimentos";
import { lerConfig, todasConfig } from "@/lib/config";
import { brl, dataBR, hoje, mesAtual, mesPorExtenso, nomeMes, plural, valorMensal } from "@/lib/util";
import { Icone, type NomeIcone } from "@/components/icones";
import { Barras, Kpi, Tag } from "@/components/ui";
import { situacaoSync } from "@/lib/situacao-sync";
import { linkAbrir } from "@/lib/sso";
import { naArea, naAreaOuGeral } from "@/lib/financeiro";
import { exigirLogin } from "@/lib/auth";
import { pode, podeAbrir, type Usuario } from "@/lib/usuarios";
import { Aviso } from "@/components/ui";
import { BotaoConfirmar } from "@/components/acoes";
import { previaAbrirMes } from "@/lib/abrir-mes";
import { abrirMesAcao } from "./acoes";
import { carteiraPorRegime, concentracao, equilibrio, inadimplenciaPorIdade, movimento, rentabilidade } from "@/lib/analise";
import { diagnosticoFinanceiro } from "@/lib/diagnostico";
import { pendenciasCadastro } from "@/lib/cadastro";
import { faltasFiscais, lerFiscal, resumoNotas } from "@/lib/nfse/servico";
import { resumoInter } from "@/lib/inter/servico";
import { listaPropostas } from "@/lib/propostas";
import { PainelAtrasos, PainelConcentracao, PainelEquilibrio, PainelRegime } from "@/components/analise";

function dataExtenso(iso: string) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

type ItemAtencao = {
  tipo: "operacional" | "gestao"; grupo: string; chave: string; href: string; nome: string; motivo: string;
  valor: string; /** centavos, para ordenar */ impacto: number; tom?: "neg";
  /** dias até o prazo (negativo = atrasado): o mais urgente vem primeiro */ urgencia?: number; /** botão de ação direta */ acao?: string;
};

/** Itens agrupados por assunto; grupos e itens do maior para o menor valor em R$. */
function BlocoAtencao({ titulo, sub, vazio, itens }: { titulo: string; sub: string; vazio: string; itens: ItemAtencao[] }) {
  const grupos = new Map<string, ItemAtencao[]>();
  for (const x of itens) grupos.set(x.grupo, [...(grupos.get(x.grupo) ?? []), x]);
  const ordem = [...grupos.entries()]
    .map(([nome, lista]) => ({
      nome, lista: lista.sort((p, q) => (p.urgencia ?? 0) - (q.urgencia ?? 0) || q.impacto - p.impacto),
      total: lista.reduce((t, x) => t + x.impacto, 0), urgencia: Math.min(...lista.map((x) => x.urgencia ?? 0)),
    }))
    .sort((p, q) => p.urgencia - q.urgencia || q.total - p.total);
  const POR_GRUPO = 3;
  const comAcao = itens.some((x) => x.acao);
  const verTodos: Record<string, string> = {
    "Cobrança": "/cobranca", "Contas vencidas": "/despesas", "Reajustes": "/analises/reajuste", "Risco de sair": "/relacionamento/risco",
    "Hora abaixo da meta": "/analises/rentabilidade", "Caixa": "/analises/projecao", "Obrigações": "/obrigacoes", "Documentos": "/documentos", "Vencimentos": "/obrigacoes?aba=vencimentos", "Oportunidades": "/oportunidades/sugestoes", "Propostas": "/oportunidades/propostas", "Diagnóstico": "/marketing/crescimento?aba=diagnostico",
  };
  return (
    <div className="card">
      <h2 style={{ marginBottom: 2 }}>{titulo}</h2>
      <p className="muted" style={{ marginTop: 0 }}>{sub}</p>
      {ordem.length === 0 ? <p className="muted" style={{ margin: 0 }}>{vazio}</p> : (
        <div className="tabela"><table>
          {ordem.map((g) => (
            <tbody key={g.nome} className="grupo-atencao">
              <tr className="grupo-cab">
                <th>{g.nome} <span className="muted">· {g.lista.length}</span></th>
                <th className="num">{g.total > 0 ? brl(g.total) : ""}</th>{comAcao && <th />}
              </tr>
              {g.lista.slice(0, POR_GRUPO).map((x) => (
                <tr key={x.chave} className={x.tom === "neg" ? "urgente" : undefined}>
                  <td className="at-nome"><Link href={x.href} style={{ color: "var(--text)" }}>{x.nome}</Link><div className="muted">{x.motivo}</div></td>
                  <td className={`num ${x.tom ?? ""}`} style={{ whiteSpace: "nowrap" }}>{x.valor}</td>
                  {comAcao && <td className="col-acao">{x.acao && <Link className="btn mini sec" href={x.href}>{x.acao}</Link>}</td>}
                </tr>
              ))}
              {g.lista.length > POR_GRUPO && (
                <tr><td colSpan={comAcao ? 3 : 2} className="muted"><Link href={verTodos[g.nome] ?? g.lista[0]!.href}>+ {g.lista.length - POR_GRUPO} em {g.nome.toLowerCase()} →</Link></td></tr>
              )}
            </tbody>
          ))}
        </table></div>
      )}
    </div>
  );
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
  const proj = resumoProjecao(db, "base");
  const [analiseCresc, atividade] = await Promise.all([lerAnalise(db, hoje(), "30d", { esperaMs: 2500 }), atividadeRapida(db)]);
  const d = hoje();
  const hh = await headers();
  const base = `${hh.get("x-forwarded-proto") ?? "http"}://${hh.get("x-forwarded-host") ?? hh.get("host")}`;
  const contas = db.prepare(`
    SELECT id, descricao, valor_centavos, vencimento FROM despesas
    WHERE status = 'a_pagar' AND vencimento <= date(?, '+15 days') AND ${naAreaOuGeral("escritorio")} ORDER BY vencimento LIMIT 6`).all(d) as Record<string, any>[];
  const integ = db.prepare(`SELECT status, COUNT(*) q FROM eventos_integracao WHERE criado_em >= datetime('now','-1 day') AND ${naAreaOuGeral("escritorio")} GROUP BY 1`)
    .all() as { status: string; q: number }[];
  const errosInteg = integ.find((i) => i.status === "erro")?.q ?? 0;
  const ultimaSync = (db.prepare(`SELECT MAX(ultima_sync) u FROM sistemas WHERE area = 'escritorio'`).get() as { u: string | null }).u;
  const sync = situacaoSync(ultimaSync, Number(lerConfig(db, "sync_intervalo_min")) || 0);
  const atrasos = inadimplenciaPorIdade(db);
  const cfg = todasConfig(db);
  const cadastro = pendenciasCadastro(db, cfg.horas_padrao_regime);
  // NFS-e: só aparece depois que o CNPJ do escritório foi preenchido em Configurações › Fiscal
  const fiscalIniciado = Boolean(lerFiscal(db).cnpj);
  const faltaFiscal = fiscalIniciado ? faltasFiscais(db) : [];
  const nf = resumoNotas(db);
  const partesMes = { financeiro: pode(u, "financeiro.editar"), obrigacoes: pode(u, "obrigacoes.editar") };
  const previa = partesMes.financeiro || partesMes.obrigacoes ? previaAbrirMes(db, comp, partesMes) : null;
  const rent = rentabilidade(db, { valorHoraMeta: cfg.valor_hora_meta, indicePct: cfg.indice_reajuste_pct, horasPadrao: cfg.horas_padrao_regime });
  // "Meu dia": operacional (cobrar, pagar, emitir, corrigir) separado de gestão (reajuste, risco, preço),
  // agrupado por assunto e ordenado pelo impacto em R$ (o grupo de maior valor primeiro)
  const atencao: ItemAtencao[] = [
    ...atrasos.clientes.map((c) => ({ tipo: "operacional" as const, grupo: "Cobrança", chave: `a${c.cliente_id}`, href: `/clientes?id=${c.cliente_id}`, nome: c.nome,
      motivo: `${c.dias} ${c.dias === 1 ? "dia" : "dias"} em atraso · ${plural(c.faturas, "fatura")}`, valor: brl(c.valor), impacto: c.valor, tom: "neg" as const, urgencia: -c.dias, acao: "Cobrar" })),
    ...contas.filter((c) => c.vencimento < d).map((c) => ({ tipo: "operacional" as const, grupo: "Contas vencidas", chave: `d${c.id}`, href: "/despesas", nome: String(c.descricao),
      motivo: `venceu em ${dataBR(c.vencimento)}`, valor: brl(c.valor_centavos), impacto: Number(c.valor_centavos), tom: "neg" as const,
      urgencia: diasAte(String(c.vencimento), d), acao: "Pagar" })),
    ...(nf.rejeitadas + nf.semResposta ? [{ tipo: "operacional" as const, grupo: "Notas fiscais", chave: "nfse-rej", href: "/faturamento#fila", nome: "Notas com problema",
      motivo: `${plural(nf.rejeitadas + nf.semResposta, "rejeitada")} ou sem resposta${nf.ambiente === "2" ? " · ambiente de testes" : ""}`,
      valor: brl(nf.valorProblema), impacto: nf.valorProblema, tom: "neg" as const }] : []),
    ...(nf.pagasSemNota ? [{ tipo: "operacional" as const, grupo: "Notas fiscais", chave: "nfse-sem", href: "/faturamento?status=paga&nota=sem", nome: "Pagas sem nota",
      motivo: `${plural(nf.pagasSemNota, "fatura")} para emitir`, valor: brl(nf.valorSemNota), impacto: nf.valorSemNota, acao: "Emitir" }] : []),
    ...itensMeuDia(db, d).map((x) => ({ ...x, tipo: "operacional" as const })),
    ...listaPropostas(db, d).filter((p) => p.status === "aceita" && (p.contrato_status !== "pendente" || Boolean(p.contrato_recebido_em))).map((p) => ({ tipo: "operacional" as const, grupo: "Propostas",
      chave: `prop${p.id}`, href: `/oportunidades/propostas?p=${p.id}`, nome: p.nome, motivo: p.etapa, valor: brl(p.valor_centavos), impacto: p.valor_centavos, urgencia: 1,
      acao: "Abrir" })),
    ...onboardingsAbertos(db).map((o) => ({ tipo: "operacional" as const, grupo: "Boas-vindas", chave: `onb${o.cliente_id}`, href: `/clientes?id=${o.cliente_id}`,
      nome: o.nome, motivo: `cliente novo · ${o.feitos} de ${o.total} passos feitos`, valor: `${o.total - o.feitos} faltam`, impacto: 0, urgencia: 1, acao: "Abrir" })),
    ...(() => {
      const op = oportunidades(db, d);
      const tipos = [...new Set(op.map((o) => o.tipo))];
      return tipos.map((t) => {
        const l = op.filter((o) => o.tipo === t);
        return { tipo: "gestao" as const, grupo: "Oportunidades", chave: `op-${t}`, href: `/oportunidades/sugestoes?tipo=${t}`, nome: TIPOS_OPORTUNIDADE[t],
          motivo: `${plural(l.length, "cliente")}`, valor: l[0].valor_centavos ? `${brl(l.reduce((s, o) => s + (o.valor_centavos ?? 0), 0))}` : `${l.length}`, impacto: l.reduce((s, o) => s + (o.valor_centavos ?? 0), 0) };
      });
    })(),
    ...(() => {
      const ri = resumoInter(db);
      const ok = ri.confirmados.filter((x) => !x.divergente);
      return ri.confirmados.length ? [{ tipo: "operacional" as const, grupo: "Cobrança", chave: "inter-pagos", href: "/faturamento#inter",
        nome: "Pagos no Banco Inter", motivo: `${plural(ri.confirmados.length, "pagamento confirmado")} pelo banco · dar baixa${ri.ambiente === "sandbox" ? " · sandbox" : ""}`,
        valor: brl(ok.reduce((t, x) => t + x.valor_centavos, 0)), impacto: ri.confirmados.reduce((t, x) => t + x.valor_centavos, 0) }] : [];
    })(),
    ...(() => {
      const ab = resumoInter(db).abertosSemFatura;
      return ab.length ? [{ tipo: "operacional" as const, grupo: "Cobrança", chave: "inter-abertos", href: "/faturamento#inter",
        nome: "Boleto aberto no Inter", motivo: `${plural(ab.length, "boleto")} ainda valendo de fatura já paga ou cancelada · cancelar no Inter`,
        valor: brl(ab.reduce((t, x) => t + x.valor_centavos, 0)), impacto: ab.reduce((t, x) => t + x.valor_centavos, 0), tom: "neg" as const }] : [];
    })(),
    ...sistemas.filter((s) => s.status === "homologacao" && s.assinaturas > 0).map((s) => ({ tipo: "operacional" as const, grupo: "Sistemas",
      chave: `s${s.id}`, href: "/sistemas", nome: s.nome,
      motivo: `está em Homologação, mas tem ${plural(s.assinaturas, "assinatura ativa")} · confira a situação`, valor: `${brl(s.mrr)}/mês`, impacto: s.mrr, tom: "neg" as const })),
    ...(errosInteg ? [{ tipo: "operacional" as const, grupo: "Integrações", chave: "integ", href: "/integracoes", nome: "Eventos com erro",
      motivo: `${errosInteg} nas últimas 24h`, valor: "ver", impacto: 0, tom: "neg" as const }] : []),
    ...(proj.negativo || proj.abaixoReserva ? [{ tipo: "gestao" as const, grupo: "Caixa", chave: "caixa-reserva", href: "/analises/projecao",
      nome: proj.negativo ? "Caixa negativo" : "Caixa abaixo da reserva",
      motivo: proj.negativo ? `previsto em ${nomeMes(proj.negativo.competencia)}` : `reserva ${brl(proj.reserva)} · ${nomeMes(proj.abaixoReserva!.competencia)}`,
      valor: brl((proj.negativo ?? proj.abaixoReserva)!.saldo), impacto: Math.max(1, proj.reserva - proj.menor.valor), tom: "neg" as const }] : []),
    ...listaReajustes(db, d, cfg.indice_reajuste_pct).filter((l) => l.situacao === "reajustar").map((l) => ({ tipo: "gestao" as const, grupo: "Reajustes",
      chave: `r${l.assinatura_id}`, href: `/analises/reajuste?a=${l.assinatura_id}`, nome: l.cliente,
      motivo: `${l.meses} meses sem reajuste${l.avisadoEm ? " · já avisado" : ""}`,
      valor: l.sugerido !== l.valor ? `+${brl(valorMensal({ ciclo: l.ciclo, valor_centavos: l.sugerido - l.valor }))}/mês` : "—", impacto: Math.max(0, valorMensal({ ciclo: l.ciclo, valor_centavos: l.sugerido - l.valor })) })),
    ...avaliarRisco(db, d, atividade).filter((c) => c.nivel === "alto" && !c.tudoCertoAte).map((c) => ({ tipo: "gestao" as const, grupo: "Risco de sair",
      chave: `k${c.id}`, href: `/relacionamento/risco?c=${c.id}`, nome: c.nome, motivo: c.sinais[0]?.texto ?? "", valor: `${brl(c.mensal)}/mês`, impacto: c.mensal, tom: "neg" as const })),
    ...rent.linhas.filter((l) => l.abaixoDaMeta).map((l) => ({ tipo: "gestao" as const, grupo: "Hora abaixo da meta", chave: `h${l.id}`, href: "/analises/rentabilidade", nome: l.nome,
      motivo: `${brl(l.porHora!)}/h · faltam ${brl((l.honorarioMeta ?? 0) - l.mensal)}/mês para a meta`, valor: `${brl(l.porHora!)}/h`,
      impacto: Math.max(0, (l.honorarioMeta ?? 0) - l.mensal) })),
    // diagnóstico (financeiro da Central + redes/site do Painel de crescimento): só o que está "para agir"
    // o diagnóstico do site aparece no quadro Crescimento (abaixo), não aqui
    ...[diagnosticoFinanceiro(db)].flatMap((a) => a.itens.filter((i) => i.status === "ruim" && a.area !== "Dados")
      .map((i, k) => ({ tipo: "gestao" as const, grupo: "Diagnóstico", chave: `g${a.area}${k}`, href: "/marketing/crescimento?aba=diagnostico",
        nome: `${a.area} · ${i.nome}`, motivo: i.acao, valor: i.valor, impacto: 0 }))),
  ];

  return (
    <>
      <div className="topo">
        <div>
          <h1>Painel do escritório</h1>
          <p className="sub">{dataExtenso(d)} · competência {nomeMes(comp)}</p>
        </div>
        <span className={`tag ${sync.tom}`} title={ultimaSync ? `Última sincronização: ${ultimaSync}` : undefined}>{sync.texto}</span>
      </div>
      <Aviso msg={msg} />

      <div className="grid kpis">
        <Kpi solido icone="faturamento" rot="Receita do mês" val={brl(r.mrr)} det={`${r.clientesAtivos} clientes ativos · faturado ${brl(r.faturado)}`}
             ajuda="Receita recorrente das assinaturas ativas. O faturado é a soma das faturas da competência, sem as canceladas, estornadas e dispensadas." />
        <Kpi icone="relogio" rot="A receber" val={brl(r.aReceber)} det={`recebido ${brl(r.recebido)}`}
             ajuda="Faturas pendentes da competência que ainda não venceram. Fatura sem informação de pagamento entra como pendente até você conferir." />
        <Kpi icone="alerta" rot="Em atraso" val={brl(r.atrasadoTotal)} tom={r.atrasadoTotal ? "neg" : undefined} det={`${plural(r.faturasAtrasadas, "fatura")}`}
             ajuda="Todas as faturas pendentes com vencimento passado, de qualquer mês." />
        <Kpi icone="projecao" rot="Resultado do mês" val={brl(r.resultado)} tom={r.resultado >= 0 ? "pos" : "neg"} det={`despesas ${brl(r.despesasTotal)} · a pagar ${brl(r.despesasAPagar)}`}
             ajuda="Faturado menos despesas da competência. Despesa sem informação de pagamento conta como custo. O saldo projetado em 12 meses fica em Análises › Projeção." />
      </div>

      {previa && !previa.nada && (() => {
        const mesCurto = mesPorExtenso(comp).split(" ")[0];
        const linhas = [
          previa.faturas > 0 && { href: `/faturamento?competencia=${comp}`, txt: `${plural(previa.faturas, "fatura")} a gerar${previa.notasNaFila ? ` · ${plural(previa.notasNaFila, "nota")} vão para a fila` : ""}` },
          previa.despesas > 0 && { href: `/despesas?competencia=${comp}`, txt: `${plural(previa.despesas, "despesa recorrente")} a lançar` },
          previa.tarefas > 0 && { href: `/obrigacoes?mes=${comp}`, txt: `${plural(previa.tarefas, "tarefa")} de obrigações a gerar` },
          previa.documentos > 0 && { href: `/documentos?mes=${comp}`, txt: `lista de documentos de ${plural(previa.clientesDocumentos, "cliente")}` },
        ].filter(Boolean) as { href: string; txt: string }[];
        return (
          <form action={abrirMesAcao} className="card" style={{ marginBottom: 16 }}>
            <input type="hidden" name="mes" value={comp} />
            <div className="barra" style={{ marginBottom: 6 }}>
              <h2 style={{ margin: 0 }}>Abrir {mesCurto}</h2>
              <BotaoConfirmar rotulo="Abrir o mês" classe="" perigo={false} titulo={`Abrir ${mesPorExtenso(comp)}`} confirmar="Abrir o mês"
                texto={<><p style={{ marginTop: 0 }}>A Central vai criar:</p><ul>{linhas.map((l) => <li key={l.href}>{l.txt}</li>)}</ul>
                  <p className="muted" style={{ marginBottom: 0 }}>Nada é enviado nem emitido. O que já existe não é duplicado.</p></>} />
            </div>
            <ul className="lista-cadastro">
              {linhas.map((l) => <li key={l.href}><Link href={l.href}>{l.txt} →</Link></li>)}
            </ul>
          </form>
        );
      })()}

      <div className="grid duas painel-dia">
        <BlocoAtencao titulo="Meu dia" sub="O que fazer hoje, do mais urgente para o menos."
          vazio="Nada para hoje: sem atrasos, prazos, documentos, vencimentos, notas ou erros." itens={atencao.filter((x) => x.tipo === "operacional")} />
        <div className="grid" style={{ gap: 16 }}>
        <div className="card">
          <h2>Acesso rápido</h2>
          <div className="atalhos">
            {([
              pode(u, "cadastros.ver") && ["/clientes", "clientes", "Clientes"], ["/faturamento", "faturamento", "Faturamento"], ["/cobranca", "cobranca", "Cobrança"],
              pode(u, "obrigacoes.ver") && ["/obrigacoes", "obrigacoes", "Obrigações"], pode(u, "obrigacoes.ver") && ["/documentos", "documentos", "Documentos"],
              ["/oportunidades/propostas", "fechados", "Propostas"],
            ].filter(Boolean) as [string, NomeIcone, string][]).map(([href, ic, rot]) => <Link key={href} href={href}><span><Icone n={ic} /></span>{rot}</Link>)}
          </div>
        </div>
        <BlocoAtencao titulo="Para decidir" sub="Caixa, reajuste, risco de sair, preço e oportunidades."
          vazio="Nada para decidir agora." itens={atencao.filter((x) => x.tipo === "gestao")} />
      <div className="card">
        <div className="topo" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Crescimento · {analiseCresc.periodo.toLowerCase()} {notaTela(analiseCresc).val !== "—" && <span className={`tag ${notaTela(analiseCresc).tom}`}>nota {notaTela(analiseCresc).val}{notaTela(analiseCresc).det ? " (parcial)" : ""}</span>}</h2>
          <Link className="btn sec mini" href="/marketing/analise">Ver análise completa</Link>
        </div>
        <Saldo s={analiseCresc.saldo} />
        {analiseCresc.funil.filter((e) => e.valor !== null).length > 2 && <Funil compacto etapas={analiseCresc.funil.filter((e) => e.valor !== null)} />}
        <ListaAlertas alertas={analiseCresc.alertas} max={3} />
      </div>
        </div>
      </div>


      {(cadastro.length > 0 || faltaFiscal.length > 0) && (
        <details className="card" style={{ marginBottom: 16 }}>
          <summary className="barra" style={{ marginBottom: 0 }}>
            <span><strong>Completar cadastro</strong> <span className="muted">· {plural(cadastro.length + (faltaFiscal.length ? 1 : 0), "pendência")}: sem esses dados, Obrigações, Cobrança, Rentabilidade e a nota ficam incompletas</span></span>
            <Link className="btn mini sec" href="/clientes?falta=regime">Resolver em lote</Link>
          </summary>
          <ul className="lista-cadastro" style={{ marginTop: 10 }}>
            {cadastro.map((i) => (
              <li key={i.chave}><Link href={i.href}><strong>{i.qtd}</strong> {i.qtd === 1 ? "cliente" : "clientes"} {i.rotulo} →</Link></li>
            ))}
            {faltaFiscal.length > 0 && <li><Link href="/configuracoes#fiscal">Escritório: falta {faltaFiscal.join(", ")} para emitir nota →</Link></li>}
          </ul>
        </details>
      )}

      {(() => {
        const tel = telefoneWhatsApp(lerConfig(db, "meu_whatsapp"));
        return (
          <details className="card" style={{ marginBottom: 16 }}>
            <summary>Mandar o resumo do Meu dia para o meu WhatsApp</summary>
            {tel ? (
              <PedidoTexto inicial={resumoMeuDia(atencao.filter((x) => x.tipo === "operacional"), dataBR(d), `${base}/`)} telefone={tel}
                zap={sistemaZapflow(db) ? { origem: "resumo", nome: "você" } : null} />
            ) : <p className="muted" style={{ marginBottom: 0 }}>Cadastre seu número em <Link href="/configuracoes#escritorio">Configurações › Escritório</Link>.</p>}
          </details>
        );
      })()}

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

      <details className="card mais-numeros">
        <summary>Mais números do escritório <span className="muted">· ponto de equilíbrio, atrasos por idade, concentração, regimes e sistemas</span></summary>
        <div className="grid duas">
          <PainelEquilibrio e={equilibrio(db, comp)} />
          <PainelAtrasos a={atrasos} />
          <PainelConcentracao c={concentracao(db)} />
          <PainelRegime r={carteiraPorRegime(db)} m={movimento(db, comp)} />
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
            Integrações nas últimas 24h: {plural(integ.reduce((t, i) => t + i.q, 0), "evento")}
            {errosInteg > 0 && <> · <Link href="/integracoes" className="neg">{errosInteg} com erro</Link></>}
          </p>
        </div>
        </div>
      </details>
    </>
  );
}
