import Link from "next/link";
import { EnviarGuias } from "@/components/guias";
import { sistemaZapflow } from "@/lib/fechados";
import { indicacoesDoCliente } from "@/lib/indicacoes";
import { getDb } from "@/lib/db";
import { lerConfig, todasConfig } from "@/lib/config";
import { avaliarRisco } from "@/lib/risco";
import { rentabilidade } from "@/lib/analise";
import { contatoNoZapflow, linhaDoTempo, obrigacoesDoCliente, resumoFinanceiro, type Evento } from "@/lib/ficha";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { nomeCompetencia, REGIMES_OBRIG, STATUS_TAREFA, type StatusTarefa } from "@/lib/obrigacoes";
import { nomeCanal } from "@/lib/origem";
import { linkAbrir } from "@/lib/sso";
import { pode, temEquipe, type Usuario } from "@/lib/usuarios";
import { brl, dataBR, hoje, nomeMes } from "@/lib/util";
import { AcaoStatus, Aviso, Kpi, Tag, statusFatura } from "@/components/ui";
import { CampoDocumento, CampoTelefone, CamposEndereco } from "@/components/cadastro";
import { FALTAS, faltasDoCliente, type ClienteCadastro } from "@/lib/cadastro";
import { novaAssinatura, salvarCliente, salvarContrato, salvarDescricaoAssinatura, statusAssinatura } from "../acoes";
import { situacaoContrato, type BaseContrato } from "@/lib/contratos";
import { MenuNota } from "@/components/nfse";
import { MenuMais } from "@/components/acoes";
import { onboardingDoCliente } from "@/lib/vendas";
import { marcarOnboardingAcao } from "../acoes-vendas";
import { lerFiscal, mensagemEnvio, NOME_STATUS, notasDoCliente, TEXTO_PRAZO_CANCELAMENTO } from "@/lib/nfse/servico";
import { NOME_AMBIENTE } from "@/lib/nfse/tipos";
import { formatarDocumento } from "@/lib/formatos";
import { BotaoConfirmar } from "@/components/acoes";
import { estadoDist, infoCertificadoCliente, notasDoMes } from "@/lib/nfe-distribuicao";
import { apagarCertificadoCliente, buscarNfeAcao, enviarCertificadoCliente } from "../acoes-fiscal";
import { Copiar } from "@/components/cobranca";
import { siteConectado } from "@/lib/links-publicos";
import { docsEmpresa, portalDoCliente, TIPOS_DOC_EMPRESA } from "@/lib/portal-cliente";
import { docEmpresaAcao, publicarPortalAcao, removerDocEmpresaAcao, tirarPortalAcao, trocarLinkPortalAcao } from "../acoes-portal";

const ENTREGA: Record<string, string> = { enviando: "enviando", sent: "enviada", delivered: "entregue", read: "lida", played: "ouvida", failed: "falhou" };

export function formatarDoc(d: string | null) {
  return d ? formatarDocumento(d) : "—";
}

const ICONE: Record<Evento["tipo"], string> = { cadastro: "●", assinatura: "◆", pagamento: "$", cobranca: "✆", obrigacao: "✓", documento: "▤", indicacao: "♥", zapflow: "↗" };
const PROPOSTA: Record<string, string> = { draft: "rascunho", sent: "enviada", accepted: "aceita", rejected: "recusada" };

/**
 * Ficha única do cliente: cadastro, financeiro, cobrança, obrigações, atendimento no ZapFlow e linha do tempo.
 * Cada parte respeita a permissão de quem vê (atendimento não vê o financeiro).
 */
export async function Ficha({ id, u, msg }: { id: number; u: Usuario; msg?: string }) {
  const db = getDb();
  const c = db.prepare(`SELECT c.*, s.nome AS origem FROM clientes c LEFT JOIN sistemas s ON s.id = c.sistema_origem_id
    WHERE c.id = ? AND (c.sistema_origem_id IS NULL OR c.sistema_origem_id IN (SELECT id FROM sistemas WHERE area = 'escritorio'))`)
    .get(id) as Record<string, any> | undefined;
  if (!c) return <p>Cliente não encontrado. <Link href="/clientes">Voltar</Link></p>;

  const verFin = pode(u, "financeiro.ver");
  const editarCad = pode(u, "cadastros.editar");
  const verObr = pode(u, "obrigacoes.ver");
  const editarCert = pode(u, "integracoes");
  const d = hoje();
  const onb = onboardingDoCliente(db, id);
  const fin = verFin ? resumoFinanceiro(db, c.id, d) : null;
  const obr = verObr ? obrigacoesDoCliente(db, c.id) : null;
  const zap = await contatoNoZapflow(db, { id: c.id, documento: c.documento, telefone: c.telefone });
  const sisZap = db.prepare(`SELECT slug, app_url, sso FROM sistemas WHERE slug = 'zapflow'`).get() as { slug: string; app_url: string | null; sso: number } | undefined;
  const abrirZap = sisZap ? linkAbrir(sisZap) : null;
  const wa = telefoneWhatsApp(c.telefone);
  const horasPadrao = lerConfig(db, "horas_padrao_regime");
  const faltas = c.ativo ? faltasDoCliente({ ...c, obrigacoes: (db.prepare(`SELECT COUNT(*) n FROM obrigacoes_cliente WHERE cliente_id = ?`).get(c.id) as { n: number }).n } as ClienteCadastro, horasPadrao) : [];
  const equipe = temEquipe(db);
  const indic = indicacoesDoCliente(db, c.id);
  const eventos = linhaDoTempo(db, c.id, 25, equipe).filter((e) => verFin || (e.tipo !== "pagamento" && e.tipo !== "cobranca" && e.tipo !== "assinatura"));

  const sistemas = db.prepare(`SELECT id, nome FROM sistemas WHERE area = 'escritorio' ORDER BY id`).all() as { id: number; nome: string }[];
  const ass = verFin ? db.prepare(`SELECT a.*, s.nome AS sistema, s.cor FROM assinaturas a JOIN sistemas s ON s.id = a.sistema_id WHERE cliente_id = ? AND s.area = 'escritorio' ORDER BY a.status, a.inicio`)
    .all(c.id) as Record<string, any>[] : [];
  const fat = verFin ? db.prepare(`SELECT f.*, (SELECT MAX(k.criado_em) FROM cobranca_contatos k WHERE k.fatura_id = f.id) AS cobrado_em
    FROM faturas f JOIN sistemas s ON s.id = f.sistema_id WHERE cliente_id = ? AND s.area = 'escritorio' ORDER BY vencimento DESC LIMIT 24`)
    .all(c.id) as Record<string, any>[] : [];
  const fiscal = lerFiscal(db);
  const notas = verFin && fiscal.cnpj ? notasDoCliente(db, c.id) : [];
  // cards do topo: risco, valor da hora, último reajuste e notas fiscais (só para quem vê o financeiro)
  const topo = verFin ? (() => {
    const cfg = todasConfig(db);
    const risco = avaliarRisco(db, d, null).find((x) => x.id === c.id) ?? null; // sem a conversa do ZapFlow (só leitura local)
    const rent = rentabilidade(db, { valorHoraMeta: cfg.valor_hora_meta, indicePct: cfg.indice_reajuste_pct, horasPadrao: cfg.horas_padrao_regime })
      .linhas.find((l) => l.id === c.id) ?? null;
    const reaj = db.prepare(`SELECT r.aplicar_em, r.valor_anterior, r.valor_novo FROM reajustes r JOIN assinaturas a ON a.id = r.assinatura_id
      WHERE a.cliente_id = ? AND r.situacao = 'aplicado' ORDER BY r.aplicar_em DESC, r.id DESC LIMIT 1`).get(c.id) as
      { aplicar_em: string; valor_anterior: number; valor_novo: number } | undefined;
    return { cfg, risco, rent, reaj };
  })() : null;
  const notasEmitidas = notas.filter((n) => n.status === "emitida");
  const notasProblema = notas.filter((n) => n.status === "rejeitada" || n.status === "erro").length;
  const atrasadaMaisAntiga = fat.filter((f) => f.status === "pendente" && f.vencimento < d).sort((a, b) => a.vencimento.localeCompare(b.vencimento))[0];

  return (
    <>
      <p><Link href="/clientes">← Clientes</Link></p>
      <div className="barra">
        <div>
          <h1 style={{ marginBottom: 4 }}>{c.nome} {!c.ativo && <span className="tag">Inativo</span>}</h1>
          <p className="sub" style={{ margin: 0 }}>
            {formatarDoc(c.documento)} · {c.regime ? REGIMES_OBRIG[c.regime] ?? c.regime : "regime não informado"} · {c.email ?? "sem e-mail"}
            {c.telefone ? ` · ${c.telefone}` : ""} · origem: {c.origem ?? "manual"}{c.externo_id ? ` (#${c.externo_id})` : ""}
            {indic.indicadoPor && <> · indicado por {indic.indicadoPor.id ? <Link href={`/clientes?id=${indic.indicadoPor.id}`}>{indic.indicadoPor.nome}</Link> : indic.indicadoPor.nome}</>}
            {indic.indicou.length > 0 && <> · <Link href="/relacionamento/indicacoes">indicou {indic.indicou.length}</Link></>}
          </p>
        </div>
        <div className="acoes">
          {wa && <a className="btn sec" href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer">WhatsApp ↗</a>}
          {abrirZap && pode(u, "cadastros.ver") && <a className="btn sec" href={abrirZap} target="_blank" rel="noopener noreferrer">Abrir ZapFlow ↗</a>}
          {verFin && atrasadaMaisAntiga && <Link className="btn" href={`/cobranca?f=${atrasadaMaisAntiga.id}`}>Cobrar atraso</Link>}
        </div>
      </div>
      <Aviso msg={msg} />

      {topo && (
        <div className="grid kpis ficha-topo" style={{ marginTop: 14 }}>
          <Link href={`/relacionamento/risco?c=${c.id}`} className="card kpi">
            <div className="rot">Risco de sair</div>
            {topo.risco ? <>
              <div className={`val ${topo.risco.nivel === "alto" ? "neg" : ""}`}>{{ alto: "Alto", medio: "Atenção", baixo: "Tranquilo" }[topo.risco.nivel]}</div>
              <div className="det">{topo.risco.pontos} ponto(s){topo.risco.sinais[0] ? ` · ${topo.risco.sinais[0].texto}` : ""}{topo.risco.tudoCertoAte ? ` · tudo certo até ${dataBR(topo.risco.tudoCertoAte)}` : ""}</div>
            </> : <><div className="val">—</div><div className="det">sem assinatura ativa</div></>}
          </Link>
          <Link href="/analises/rentabilidade" className="card kpi">
            <div className="rot">Valor da hora</div>
            {topo.rent?.porHora ? <>
              <div className={`val ${topo.rent.abaixoDaMeta ? "neg" : ""}`}>{brl(topo.rent.porHora)}/h</div>
              <div className="det">{topo.rent.horasEstimadas ? `${String(topo.rent.horas).replace(".", ",")} h/mês estimadas` : `${String(topo.rent.horas).replace(".", ",")} h/mês`}
                {topo.cfg.valor_hora_meta > 0 ? ` · meta ${brl(topo.cfg.valor_hora_meta * 100)}/h` : ""}</div>
            </> : <><div className="val">—</div><div className="det">informe as horas/mês no cadastro</div></>}
          </Link>
          <Link href="/analises/reajuste" className="card kpi">
            <div className="rot">Último reajuste</div>
            {topo.reaj ? <>
              <div className="val">{nomeMes(topo.reaj.aplicar_em.slice(0, 7))}</div>
              <div className="det">{topo.reaj.aplicar_em.slice(0, 10) > d ? "vale a partir deste mês · " : ""}{brl(topo.reaj.valor_anterior)} → {brl(topo.reaj.valor_novo)}
                {topo.reaj.valor_anterior > 0 ? ` (${((topo.reaj.valor_novo / topo.reaj.valor_anterior - 1) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%)` : ""}</div>
            </> : <>
              <div className={`val ${topo.rent?.reajustar ? "neg" : ""}`}>{topo.rent?.semReajuste ? `${topo.rent.semReajuste.meses} meses` : "—"}</div>
              <div className="det">{topo.rent?.semReajuste ? `mesmo valor desde ${nomeMes(topo.rent.semReajuste.desde)}` : "nenhum reajuste registrado"}</div>
            </>}
          </Link>
          <a href={fiscal.cnpj ? "#notas" : "/configuracoes#fiscal"} className="card kpi">
            <div className="rot">Notas fiscais</div>
            {fiscal.cnpj ? <>
              <div className={`val ${notasProblema ? "neg" : ""}`}>{notasEmitidas.length}</div>
              <div className="det">{notasProblema ? `${notasProblema} com problema · ` : ""}{notasEmitidas[0] ? `última: ${nomeMes(notasEmitidas[0].competencia)}` : "nenhuma emitida"}</div>
            </> : <><div className="val">—</div><div className="det">configure em Configurações › Fiscal</div></>}
          </a>
        </div>
      )}

      <div className="grid kpis" style={{ marginTop: 14 }}>
        {fin && <>
          <Kpi rot="Honorário mensal" val={brl(fin.mensal)} det={`${fin.assinaturasAtivas} assinatura(s) ativa(s)`} />
          <Kpi rot="Em atraso" val={fin.atraso ? brl(fin.atraso) : "—"} tom={fin.atraso ? "neg" : undefined}
            det={fin.atraso ? `${fin.faturasAtrasadas} fatura(s) desde ${dataBR(fin.atrasoDesde)}` : "nada vencido"} />
          <Kpi rot="Pago em 12 meses" val={brl(fin.pago12m)} det={fin.pontualidade === null ? "sem pagamentos" : `${fin.pontualidade}% pago até o vencimento`} />
        </>}
        {obr && <Kpi rot="Obrigações em aberto" val={String(obr.abertas.length)} tom={obr.abertas.some((o) => o.prazo < d) ? "neg" : undefined}
          det={`${obr.abertas.filter((o) => o.prazo < d).length} atrasada(s)`} />}
        <Kpi rot="Cliente desde" val={fin?.clienteDesde ? dataBR(fin.clienteDesde) : dataBR(c.criado_em)} det={c.horas_mes ? `${String(c.horas_mes).replace(".", ",")} h/mês` : c.regime && horasPadrao[c.regime] ? `${String(horasPadrao[c.regime]).replace(".", ",")} h/mês (estimado pelo regime)` : "horas/mês não informadas"} />
      </div>

      <div className="grid duas" style={{ marginBottom: 16, alignItems: "start" }}>
        <div className="grid" style={{ gap: 12 }}>
          {onb.itens.length > 0 && !onb.concluido && (
            <div className="card">
              <div className="barra" style={{ marginBottom: 6 }}>
                <h2 style={{ margin: 0 }}>Boas-vindas</h2>
                <span className="muted">{onb.feitos} de {onb.itens.length}</span>
              </div>
              <ul className="lista-cadastro" style={{ listStyle: "none", paddingLeft: 0 }}>
                {onb.itens.map((i) => (
                  <li key={i.id}>
                    <form action={marcarOnboardingAcao} className="linha">
                      <input type="hidden" name="id" value={i.id} /><input type="hidden" name="feito" value={i.feito_em ? "0" : "1"} />
                      <input type="hidden" name="voltar" value={`/clientes?id=${c.id}`} />
                      <button type="submit" className={`mini ${i.feito_em ? "" : "sec"}`} aria-label={`${i.feito_em ? "Desmarcar" : "Marcar"}: ${i.item}`}>{i.feito_em ? "✓" : "○"}</button>
                      <span className={i.feito_em ? "muted" : ""} style={i.feito_em ? { textDecoration: "line-through" } : undefined}>{i.item}</span>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {obr && (
            <div className="card">
              <div className="barra" style={{ marginBottom: 6 }}>
                <h2 style={{ margin: 0 }}>Obrigações</h2>
                <Link className="btn mini sec" href={`/obrigacoes?aba=clientes#c${c.id}`}>Configurar</Link>
              </div>
              <p className="muted" style={{ marginTop: 0 }}>{obr.tipos.length ? `Tem: ${obr.tipos.join(", ")}` : "Nenhuma obrigação cadastrada para este cliente."}</p>
              {obr.abertas.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nada em aberto.</p> : (
                <div className="tabela"><table>
                  <thead><tr><th>Prazo</th><th>Obrigação</th><th>Situação</th>{equipe && <th>Responsável</th>}</tr></thead>
                  <tbody>{obr.abertas.map((o) => (
                    <tr key={o.id}>
                      <td><Link href={`/obrigacoes?mes=${o.prazo.slice(0, 7)}&t=${o.id}`}>{dataBR(o.prazo)}</Link></td>
                      <td>{o.sigla}<div className="muted">{nomeCompetencia(o.competencia)}{o.observacao ? ` · ${o.observacao}` : ""}</div></td>
                      <td><span className={`tag ${o.prazo < d ? "bad" : o.status === "andamento" ? "info" : "warn"}`}>{o.prazo < d ? "Atrasada" : STATUS_TAREFA[o.status as StatusTarefa]}</span></td>
                      {equipe && <td>{o.responsavel ?? <span className="muted">—</span>}</td>}
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
              {pode(u, "obrigacoes.editar") && (
                <details style={{ marginTop: 10 }}>
                  <summary>Enviar guias deste cliente</summary>
                  <EnviarGuias clienteId={c.id} voltar="/obrigacoes?aba=guias" compacto />
                </details>
              )}
            </div>
          )}

          <div className="card">
            <h2>Atendimento no ZapFlow</h2>
            {!zap.conectado ? <p className="muted" style={{ margin: 0 }}>ZapFlow não conectado (Integrações).</p>
              : zap.erro ? <p className="muted" style={{ margin: 0 }}>Não foi possível consultar o ZapFlow agora: {zap.erro}</p>
              : !zap.contato ? <p className="muted" style={{ margin: 0 }}>Nenhum contato no ZapFlow com este CPF/CNPJ ou telefone.</p>
              : (() => { const z = zap.contato!; return (<>
                <p style={{ marginTop: 0 }}>
                  Etapa no funil: <strong>{z.etapa_nome}</strong> · origem: {nomeCanal(z.canal)}{z.campanha ? ` (${z.campanha})` : ""}
                  {z.criado_em ? ` · contato desde ${dataBR(z.criado_em)}` : ""}
                </p>
                <p className="muted">
                  {z.mensagens} mensagem(ns), {z.recebidas} do cliente{z.ultima_mensagem_em ? ` · última em ${dataBR(z.ultima_mensagem_em)}` : ""}
                </p>
                {z.ultima_mensagem && (
                  <div className="card" style={{ padding: 10, marginBottom: 10 }}>
                    <div className="muted" style={{ fontSize: 13 }}>Última mensagem ({z.ultima_mensagem.de}) · {dataBR(z.ultima_mensagem.em)}</div>
                    <div style={{ whiteSpace: "pre-wrap" }}>{z.ultima_mensagem.texto}</div>
                    {z.ultima_entrega && (
                      <div className="muted" style={{ fontSize: 13, marginTop: 4, color: z.ultima_entrega.status === "failed" ? "var(--bad)" : undefined }}>
                        Última enviada pelo WhatsApp oficial: {ENTREGA[z.ultima_entrega.status] ?? z.ultima_entrega.status}
                        {z.ultima_entrega.erro ? ` (${z.ultima_entrega.erro})` : ""}
                      </div>
                    )}
                  </div>
                )}
                {z.agenda.length > 0 && <>
                  <div className="muted" style={{ fontSize: 13, textTransform: "uppercase", letterSpacing: 1 }}>Agenda</div>
                  <ul style={{ marginTop: 4 }}>{z.agenda.map((m, i) => <li key={i}>{dataBR(m.quando)} {m.quando.slice(11, 16)} · {m.titulo}{m.status !== "scheduled" ? ` (${m.status === "done" ? "realizada" : "cancelada"})` : ""}</li>)}</ul>
                </>}
                {z.propostas.length > 0 && <>
                  <div className="muted" style={{ fontSize: 13, textTransform: "uppercase", letterSpacing: 1 }}>Propostas</div>
                  <ul style={{ marginTop: 4, marginBottom: 0 }}>{z.propostas.map((p, i) => <li key={i}>{p.titulo} · {brl(p.valor_centavos)} · {PROPOSTA[p.status] ?? p.status}{p.em ? ` · ${dataBR(p.em)}` : ""}</li>)}</ul>
                </>}
              </>); })()}
          </div>
        </div>

        <div className="grid" style={{ gap: 12 }}>
          <div className="card">
            <h2>Linha do tempo</h2>
            {eventos.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nada registrado ainda.</p> : (
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
                {eventos.map((e, i) => (
                  <li key={i} style={{ display: "flex", gap: 10 }}>
                    <span className="muted" style={{ width: 16, textAlign: "center" }}>{ICONE[e.tipo]}</span>
                    <span><span className="muted">{dataBR(e.quando)}</span> · {e.texto}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <details className="card" id="cadastro" open={c.anotacoes || faltas.length ? true : undefined} style={{ scrollMarginTop: 16 }}>
            <summary><h2 style={{ display: "inline" }}>Cadastro e anotações</h2>
              {faltas.length > 0 && <span style={{ marginLeft: 8 }}>{faltas.map((x) => <span key={x} className="tag warn" style={{ marginRight: 4 }}>sem {FALTAS[x].curto}</span>)}</span>}</summary>
            {editarCad ? (
              <form action={salvarCliente} className="linha" style={{ marginTop: 10 }}>
                <input type="hidden" name="id" value={c.id} />
                <label>Nome<input name="nome" defaultValue={c.nome} required size={26} /></label>
                <CampoDocumento defaultValue={c.documento} />
                <label>E-mail<input name="email" type="email" defaultValue={c.email ?? ""} /></label>
                <CampoTelefone defaultValue={c.telefone} />
                <label>Regime<select name="regime" defaultValue={c.regime ?? ""}>
                  <option value="">—</option>{Object.entries(REGIMES_OBRIG).map(([k, r]) => <option key={k} value={k}>{r}</option>)}
                </select></label>
                <label>Horas/mês<input name="horas_mes" inputMode="decimal" defaultValue={c.horas_mes ? String(c.horas_mes).replace(".", ",") : ""}
                  placeholder={c.regime && horasPadrao[c.regime] ? `${horasPadrao[c.regime]} (estim.)` : ""} size={7} /></label>
                <CamposEndereco inicial={{ cep: c.cep, logradouro: c.logradouro, numero: c.numero, complemento: c.complemento, bairro: c.bairro, municipio: c.municipio, uf: c.uf, municipio_ibge: c.municipio_ibge }} />
                <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><input type="checkbox" name="ativo" value="1" defaultChecked={!!c.ativo} /> Ativo</label>
                {fiscal.cnpj && (
                  <label style={{ flexBasis: "100%" }}>Descrição do serviço na nota fiscal (opcional)
                    <textarea name="descricao_nota" rows={2} maxLength={1000} defaultValue={c.descricao_nota ?? ""} placeholder={`Vazio = usa a padrão: ${fiscal.descricao_servico}`} style={{ width: "100%" }} />
                  </label>
                )}
                <label style={{ flexBasis: "100%" }}>Anotações (só aparecem aqui)
                  <textarea name="anotacoes" rows={5} defaultValue={c.anotacoes ?? ""} placeholder="Ex.: sócio responsável, senha do portal fica no cofre, prefere contato à tarde…" style={{ width: "100%" }} />
                </label>
                <button type="submit">Salvar</button>
                {c.externo_id && <span className="muted">Nome, e-mail e CPF/CNPJ vêm de {c.origem}: a próxima sincronização pode trocar o que for editado aqui.</span>}
              </form>
            ) : <p style={{ whiteSpace: "pre-wrap" }}>{c.anotacoes || <span className="muted">Sem anotações.</span>}</p>}
          </details>

          {editarCert && <CertificadoCliente id={c.id} />}
          {editarCad && <PortalCliente id={c.id} />}
        </div>
      </div>

      {verFin && (<>
        <div className="card" id="assinaturas" style={{ marginBottom: 16 }}>
          <h2>Assinaturas</h2>
          <div className="tabela"><table>
            <thead><tr><th>Sistema</th><th>Plano</th><th>Ciclo</th><th>Dia</th><th>Início</th><th>Contrato</th><th>Situação</th><th className="num">Valor</th><th></th></tr></thead>
            <tbody>
              {ass.length === 0 && <tr><td colSpan={9} className="muted">Sem assinaturas.</td></tr>}
              {ass.map((a) => (
                <tr key={a.id}>
                  <td><span className="dot" style={{ background: a.cor }} />{a.sistema.split(" (")[0]}</td>
                  <td>{a.plano}
                    {fiscal.cnpj && editarCad && (
                      <details className="mais-whats"><summary className="muted" style={{ fontSize: 13 }}>{a.descricao_nota ? "descrição própria na nota" : "+ descrição na nota"}</summary>
                        <form action={salvarDescricaoAssinatura} className="linha" style={{ marginTop: 6 }}>
                          <input type="hidden" name="id" value={a.id} /><input type="hidden" name="cliente_id" value={c.id} />
                          <input name="descricao_nota" defaultValue={a.descricao_nota ?? ""} maxLength={1000} placeholder="Vazio = usa a do cliente ou a padrão" size={36} aria-label="Descrição do serviço na nota" />
                          <button className="mini" type="submit">Salvar</button>
                        </form>
                      </details>
                    )}
                  </td><td>{a.ciclo}</td><td>{a.dia_vencimento}</td>
                  <td>{dataBR(a.inicio)}{a.fim ? ` → ${dataBR(a.fim)}` : ""}</td>
                  <td><Contrato a={a as BaseContrato & { id: number }} hoje={d} cliente={c.id} editar={editarCad} /></td>
                  <td><Tag s={a.status} /></td>
                  <td className="num">{brl(a.valor_centavos)}</td>
                  <td>{editarCad && (
                    <div className="acoes">
                      {a.status !== "ativa" && <AcaoStatus action={statusAssinatura} id={a.id} status="ativa" rotulo="Reativar" classe="mini sec" extra={{ cliente_id: c.id }} />}
                      {a.status !== "cancelada" && (
                        <MenuMais rotulo={`Mais ações: ${a.plano}`}>
                          {a.status === "ativa" && (
                            <AcaoStatus action={statusAssinatura} id={a.id} status="suspensa" rotulo="Suspender…" classe="mini sec" extra={{ cliente_id: c.id }}
                              confirmar={{ titulo: "Suspender assinatura", botao: "Suspender", perigo: false,
                                texto: <>A assinatura <strong>{a.plano}</strong> ({brl(a.valor_centavos)}) para de gerar faturas até ser reativada.</> }} />
                          )}
                          <AcaoStatus action={statusAssinatura} id={a.id} status="cancelada" rotulo="Cancelar assinatura…" classe="mini perigo" extra={{ cliente_id: c.id }}
                            confirmar={{ titulo: "Cancelar assinatura", botao: "Cancelar assinatura",
                              texto: <>A assinatura <strong>{a.plano}</strong> ({brl(a.valor_centavos)}) é encerrada hoje e sai do faturamento mensal. As faturas já geradas continuam.</> }} />
                        </MenuMais>
                      )}
                    </div>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          {editarCad && (
            <details style={{ marginTop: 14 }}>
              <summary>Adicionar assinatura</summary>
              <form action={novaAssinatura} className="linha">
                <input type="hidden" name="cliente_id" value={c.id} />
                <label>Sistema<select name="sistema_id">{sistemas.map((s) => <option key={s.id} value={s.id}>{s.nome.split(" (")[0]}</option>)}</select></label>
                <label>Plano<input name="plano" required /></label>
                <label>Valor (R$)<input name="valor" inputMode="decimal" required size={9} /></label>
                <label>Ciclo<select name="ciclo"><option>mensal</option><option>trimestral</option><option>anual</option></select></label>
                <label>Dia venc.<input type="number" name="dia_vencimento" min={1} max={31} defaultValue={lerConfig(db, "dia_vencimento_padrao")} style={{ width: 70 }} /></label>
                <label>Início<input type="date" name="inicio" defaultValue={d} /></label>
                <label>Contrato assinado em<input type="date" name="contrato_data" defaultValue={d} /></label>
                <label>Vigência (meses)<input type="number" name="vigencia_meses" min={1} max={120} placeholder="indeterminada" style={{ width: 110 }} /></label>
                {fiscal.cnpj && <label style={{ flex: 1, minWidth: 220 }}>Descrição na nota (opcional)<input name="descricao_nota" maxLength={1000} placeholder="Vazio = usa a do cliente ou a padrão" /></label>}
                <button type="submit">Adicionar</button>
              </form>
            </details>
          )}
        </div>
        <div className="card">
          <h2>Faturas</h2>
          <div className="tabela"><table>
            <thead><tr><th>Competência</th><th>Descrição</th><th>Vencimento</th><th>Situação</th><th>Cobrança</th><th className="num">Valor</th></tr></thead>
            <tbody>
              {fat.length === 0 && <tr><td colSpan={6} className="muted">Sem faturas.</td></tr>}
              {fat.map((f) => {
                const st = statusFatura(f.status, f.vencimento, d);
                return (
                  <tr key={f.id}>
                    <td><Link href={`/faturamento?competencia=${f.competencia}`}>{nomeMes(f.competencia)}</Link></td>
                    <td>{f.descricao}</td>
                    <td>{dataBR(f.vencimento)}</td>
                    <td><Tag s={st} />{f.pago_em && <div className="muted">{dataBR(f.pago_em)}{f.forma_pagamento ? ` · ${f.forma_pagamento}` : ""}</div>}</td>
                    <td>{st === "atrasada" ? <Link href={`/cobranca?f=${f.id}`}>{f.cobrado_em ? `Cobrado em ${dataBR(f.cobrado_em)} · cobrar de novo` : "Cobrar"}</Link>
                      : f.cobrado_em ? <span className="muted">cobrado em {dataBR(f.cobrado_em)}</span> : <span className="muted">—</span>}</td>
                    <td className="num">{brl(f.valor_centavos)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        </div>
        {fiscal.cnpj && (
          <div className="card" id="notas" style={{ marginTop: 16 }}>
            <h2>Notas fiscais</h2>
            <div className="tabela"><table>
              <thead><tr><th>Competência</th><th>Número</th><th>Ambiente</th><th>Situação</th><th className="num">Valor</th><th></th></tr></thead>
              <tbody>
                {notas.length === 0 && <tr><td colSpan={6} className="muted">Nenhuma nota emitida para este cliente. Emita pelo Faturamento.</td></tr>}
                {notas.map((n) => (
                  <tr key={n.id}>
                    <td><Link href={`/faturamento?competencia=${n.competencia}`}>{nomeMes(n.competencia)}</Link></td>
                    <td>{n.numero_nfse ? `nº ${n.numero_nfse}` : <span className="muted">DPS {n.numero_dps}</span>}{n.emitida_em && <div className="muted">{dataBR(n.emitida_em.slice(0, 10))}</div>}</td>
                    <td>{n.ambiente === "2" ? <span className="tag warn">Testes</span> : NOME_AMBIENTE[n.ambiente]}</td>
                    <td><span className={`tag ${n.status === "emitida" ? "ok" : n.status === "cancelada" ? "info" : ["rejeitada", "erro"].includes(n.status) ? "bad" : "warn"}`}>{NOME_STATUS[n.status]}</span></td>
                    <td className="num">{brl(n.valor_centavos)}</td>
                    <td>{["emitida", "cancelada"].includes(n.status) && (
                      <MenuNota nota={{ id: n.id, chave: n.chave_acesso, numero: n.numero_nfse, status: n.status }}
                        mensagem={mensagemEnvio(fiscal.modelo_envio, { cliente_nome: c.nome, numero_nfse: n.numero_nfse, numero_dps: n.numero_dps, competencia: n.competencia, valor_centavos: n.valor_centavos, chave_acesso: n.chave_acesso })}
                        whatsapp={wa} email={c.email} prazo={TEXTO_PRAZO_CANCELAMENTO}
                        zap={sistemaZapflow(db) ? { origem: "nota", nome: c.nome, clienteId: c.id, documento: c.documento } : null} />
                    )}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </div>
        )}
      </>)}
    </>
  );
}

/** Certificado A1 do cliente (opcional): com ele, a Central busca as NF-e do cliente na SEFAZ, só no clique. */
function CertificadoCliente({ id }: { id: number }) {
  const db = getDb();
  const cert = infoCertificadoCliente(db, id);
  const est = cert ? estadoDist(db, id) : undefined;
  const d = new Date();
  const ref = (k: number) => { const x = new Date(Date.UTC(d.getFullYear(), d.getMonth() - k, 1)); return x.toISOString().slice(0, 7); };
  const notas = cert ? [...notasDoMes(db, ref(0), id), ...notasDoMes(db, ref(1), id)].slice(0, 10) : [];
  const dias = cert ? Math.floor((Date.parse(cert.validoAte) - Date.now()) / 86_400_000) : 0;
  const formulario = (
    <form action={enviarCertificadoCliente} className="linha" style={{ marginTop: 10 }}>
      <input type="hidden" name="cliente_id" value={id} />
      <label>Arquivo .pfx<input type="file" name="arquivo" accept=".pfx,.p12" required /></label>
      <label>Senha<input type="password" name="senha" autoComplete="off" required /></label>
      <button type="submit" className={cert ? "sec" : ""}>Guardar certificado</button>
    </form>
  );
  return (
    <details className="card" id="certificado" open={cert ? true : undefined} style={{ scrollMarginTop: 16 }}>
      <summary><h2 style={{ display: "inline" }}>Certificado A1 e NF-e</h2>
        {cert ? <span className={`tag ${dias < 0 ? "bad" : dias <= 30 ? "warn" : "ok"}`} style={{ marginLeft: 8 }}>{dias < 0 ? "vencido" : `vale até ${dataBR(cert.validoAte.slice(0, 10))}`}</span>
          : <span className="muted" style={{ marginLeft: 8, fontSize: 13 }}>opcional</span>}</summary>
      {cert ? (<>
        <div className="barra" style={{ marginTop: 10 }}>
          <span>{cert.titular}{est?.consultado_em ? <span className="muted"> · última busca {dataBR(est.consultado_em.slice(0, 10))}{est.cstat ? ` (${est.cstat})` : ""}</span> : null}</span>
          <span className="acoes">
            <form action={buscarNfeAcao}><input type="hidden" name="cliente_id" value={id} /><button type="submit">Buscar NF-e na SEFAZ</button></form>
            <MenuMais>
              <details><summary>Trocar certificado</summary>{formulario}</details>
              <form action={apagarCertificadoCliente}><input type="hidden" name="cliente_id" value={id} />
                <BotaoConfirmar rotulo="Remover certificado" titulo="Remover certificado" texto="O certificado e a senha deste cliente serão apagados da Central. As NF-e voltam a ser enviadas por ele." confirmar="Remover" />
              </form>
            </MenuMais>
          </span>
        </div>
        {notas.length > 0 && (
          <div className="tabela" style={{ marginTop: 8 }}><table>
            <thead><tr><th>Emissão</th><th>Nota</th><th>Emitente</th><th className="num">Valor</th><th>Situação</th></tr></thead>
            <tbody>{notas.map((n) => (
              <tr key={n.id}><td>{n.emitida_em ? dataBR(n.emitida_em.slice(0, 10)) : "—"}</td><td>{n.direcao === "emitida" ? "Emitida" : "Recebida"}</td>
                <td>{n.emitente_nome ?? "—"}</td><td className="num">{n.valor_centavos != null ? brl(n.valor_centavos) : "—"}</td><td>{n.situacao ?? "—"}</td></tr>))}
            </tbody>
          </table></div>
        )}
      </>) : (<>
        <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>Com o A1 do cliente, a Central baixa as NF-e dele na SEFAZ (gratuito), quando você clicar. Fica guardado criptografado e a validade aparece em Vencimentos. Sem certificado, o cliente continua mandando as notas.</p>
        {formulario}
      </>)}
    </details>
  );
}

/** Portal do cliente pelo site (só aparece com o site conectado). Publicar é sempre no clique. */
function PortalCliente({ id }: { id: number }) {
  const db = getDb();
  const site = siteConectado(db);
  if (!site) return null;
  const p = portalDoCliente(db, id);
  const docs = docsEmpresa(db, id);
  const link = p?.publicado_em ? `${site.site}/api/link.php?t=${p.token}` : null;
  return (
    <details className="card" id="portal" open={p ? true : undefined} style={{ scrollMarginTop: 16 }}>
      <summary><h2 style={{ display: "inline" }}>Portal do cliente</h2>
        {link ? <span className="tag ok" style={{ marginLeft: 8 }}>publicado {dataBR(p!.publicado_em!.slice(0, 10))}</span> : <span className="muted" style={{ marginLeft: 8, fontSize: 13 }}>não publicado</span>}</summary>
      <div className="barra" style={{ marginTop: 10 }}>
        <span className="muted" style={{ fontSize: 13 }}>O cliente vê o que precisa fazer, as guias publicadas, o andamento do mês, os documentos da empresa e o resumo do mês. O que ele enviar cai em Documentos › Arquivos recebidos.</span>
        <span className="acoes">
          <form action={publicarPortalAcao}><input type="hidden" name="cliente_id" value={id} /><button type="submit">{link ? "Atualizar Portal" : "Publicar Portal"}</button></form>
          {p && <MenuMais>
            <form action={trocarLinkPortalAcao}><input type="hidden" name="cliente_id" value={id} />
              <BotaoConfirmar rotulo="Trocar link…" titulo="Trocar o link do Portal" texto="O link atual deixa de abrir. Você precisa mandar o novo link ao cliente." confirmar="Trocar" perigo={false} classe="" /></form>
            {link && <form action={tirarPortalAcao}><input type="hidden" name="cliente_id" value={id} />
              <BotaoConfirmar rotulo="Tirar do ar…" titulo="Tirar o Portal do ar" texto="A página sai do site e o link deixa de abrir. Nada é apagado aqui." confirmar="Tirar do ar" /></form>}
          </MenuMais>}
        </span>
      </div>
      {link && <p style={{ margin: "8px 0 0" }}><Copiar texto={link} rotulo="Copiar link do Portal" /> <a href={link} target="_blank" rel="noopener noreferrer">abrir ↗</a></p>}
      <h3 style={{ margin: "16px 0 6px" }}>Documentos da empresa</h3>
      {docs.length > 0 ? (
        <ul style={{ margin: 0, paddingLeft: 18 }}>{docs.map((d) => (
          <li key={d.id}><a href={`/clientes/documento/${d.id}`} target="_blank" rel="noopener noreferrer">{TIPOS_DOC_EMPRESA[d.tipo]}</a>
            <span className="muted"> · {d.nome}{d.validade ? ` · válido até ${dataBR(d.validade)}` : ""}</span>{" "}
            <form action={removerDocEmpresaAcao} style={{ display: "inline" }}><input type="hidden" name="id" value={d.id} /><input type="hidden" name="cliente_id" value={id} />
              <BotaoConfirmar rotulo="remover" titulo="Remover documento" texto="O documento será apagado da Central." confirmar="Remover" /></form></li>))}
        </ul>
      ) : <p className="muted" style={{ margin: 0, fontSize: 13 }}>Nenhum documento. As certidões salvas em Vencimentos entram sozinhas no Portal ao publicar.</p>}
      <details style={{ marginTop: 8 }}><summary>Adicionar documento</summary>
        <form action={docEmpresaAcao} className="linha" style={{ marginTop: 8 }}>
          <input type="hidden" name="cliente_id" value={id} />
          <label>Tipo<select name="tipo" required>{Object.entries(TIPOS_DOC_EMPRESA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Arquivo (PDF, JPG, PNG)<input type="file" name="arquivo" accept=".pdf,.jpg,.jpeg,.png" required /></label>
          <label>Válido até (opcional)<input type="date" name="validade" /></label>
          <button type="submit" className="sec">Guardar</button>
        </form>
      </details>
    </details>
  );
}

/** Contrato da assinatura: situação (vigente, renova, vence, sem data) e edição em linha. */
function Contrato({ a, hoje, cliente, editar }: { a: BaseContrato & { id: number }; hoje: string; cliente: number; editar: boolean }) {
  const sc = situacaoContrato(a, hoje);
  return (
    <>
      <span className={`tag ${sc.tom}`}>{sc.rot}</span>
      <div className="muted" style={{ fontSize: 12 }}>
        {a.contrato_data ? `assinado ${dataBR(a.contrato_data)}` : "data não registrada"}
        {a.vigencia_meses ? ` · ${a.vigencia_meses} meses${a.renova_auto ? ", renova" : ""}` : ""}
        {sc.venceEm && a.status !== "cancelada" ? ` · até ${dataBR(sc.venceEm)}` : ""}
      </div>
      {editar && (
        <details className="mais-whats"><summary className="muted" style={{ fontSize: 12 }}>editar contrato</summary>
          <form action={salvarContrato} className="linha" style={{ marginTop: 6 }}>
            <input type="hidden" name="id" value={a.id} /><input type="hidden" name="cliente_id" value={cliente} />
            <label>Assinado em<input type="date" name="contrato_data" defaultValue={a.contrato_data ?? a.inicio} /></label>
            <label>Vigência (meses)<input type="number" name="vigencia_meses" min={1} max={120} defaultValue={a.vigencia_meses ?? ""} placeholder="indeterminada" style={{ width: 110 }} /></label>
            <label style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-end" }}><input type="checkbox" name="renova_auto" value="1" defaultChecked={Boolean(a.renova_auto)} /> renova sozinho</label>
            <button className="mini" type="submit">Salvar</button>
          </form>
        </details>
      )}
    </>
  );
}
