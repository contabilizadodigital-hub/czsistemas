import Link from "next/link";
import { indicacoesDoCliente } from "@/lib/indicacoes";
import { getDb } from "@/lib/db";
import { lerConfig } from "@/lib/config";
import { contatoNoZapflow, linhaDoTempo, obrigacoesDoCliente, resumoFinanceiro, type Evento } from "@/lib/ficha";
import { telefoneWhatsApp } from "@/lib/cobranca";
import { nomeCompetencia, REGIMES_OBRIG, STATUS_TAREFA, type StatusTarefa } from "@/lib/obrigacoes";
import { nomeCanal } from "@/lib/origem";
import { linkAbrir } from "@/lib/sso";
import { pode, temEquipe, type Usuario } from "@/lib/usuarios";
import { brl, dataBR, hoje } from "@/lib/util";
import { AcaoStatus, Aviso, Kpi, Tag, statusFatura } from "@/components/ui";
import { CampoDocumento, CampoTelefone, CamposEndereco } from "@/components/cadastro";
import { FALTAS, faltasDoCliente, type ClienteCadastro } from "@/lib/cadastro";
import { novaAssinatura, salvarCliente, statusAssinatura } from "../acoes";

export function formatarDoc(d: string | null) {
  if (!d) return "—";
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return d;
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
  const d = hoje();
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
            {indic.indicou.length > 0 && <> · <Link href="/indicacoes">indicou {indic.indicou.length}</Link></>}
          </p>
        </div>
        <div className="acoes">
          {wa && <a className="btn sec" href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer">WhatsApp ↗</a>}
          {abrirZap && pode(u, "cadastros.ver") && <a className="btn sec" href={abrirZap} target="_blank" rel="noopener noreferrer">Abrir ZapFlow ↗</a>}
          {verFin && atrasadaMaisAntiga && <Link className="btn" href={`/cobranca?f=${atrasadaMaisAntiga.id}`}>Cobrar atraso</Link>}
        </div>
      </div>
      <Aviso msg={msg} />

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
                    <div className="muted" style={{ fontSize: 11 }}>Última mensagem ({z.ultima_mensagem.de}) · {dataBR(z.ultima_mensagem.em)}</div>
                    <div style={{ whiteSpace: "pre-wrap" }}>{z.ultima_mensagem.texto}</div>
                  </div>
                )}
                {z.agenda.length > 0 && <>
                  <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 1 }}>Agenda</div>
                  <ul style={{ marginTop: 4 }}>{z.agenda.map((m, i) => <li key={i}>{dataBR(m.quando)} {m.quando.slice(11, 16)} · {m.titulo}{m.status !== "scheduled" ? ` (${m.status === "done" ? "realizada" : "cancelada"})` : ""}</li>)}</ul>
                </>}
                {z.propostas.length > 0 && <>
                  <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 1 }}>Propostas</div>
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
                <label style={{ flexBasis: "100%" }}>Anotações (só aparecem aqui)
                  <textarea name="anotacoes" rows={5} defaultValue={c.anotacoes ?? ""} placeholder="Ex.: sócio responsável, senha do portal fica no cofre, prefere contato à tarde…" style={{ width: "100%" }} />
                </label>
                <button type="submit">Salvar</button>
                {c.externo_id && <span className="muted">Nome, e-mail e CPF/CNPJ vêm de {c.origem}: a próxima sincronização pode trocar o que for editado aqui.</span>}
              </form>
            ) : <p style={{ whiteSpace: "pre-wrap" }}>{c.anotacoes || <span className="muted">Sem anotações.</span>}</p>}
          </details>
        </div>
      </div>

      {verFin && (<>
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>Assinaturas</h2>
          <div className="tabela"><table>
            <thead><tr><th>Sistema</th><th>Plano</th><th>Ciclo</th><th>Dia</th><th>Início</th><th>Status</th><th className="num">Valor</th><th></th></tr></thead>
            <tbody>
              {ass.length === 0 && <tr><td colSpan={8} className="muted">Sem assinaturas.</td></tr>}
              {ass.map((a) => (
                <tr key={a.id}>
                  <td><span className="dot" style={{ background: a.cor }} />{a.sistema.split(" (")[0]}</td>
                  <td>{a.plano}</td><td>{a.ciclo}</td><td>{a.dia_vencimento}</td>
                  <td>{dataBR(a.inicio)}{a.fim ? ` → ${dataBR(a.fim)}` : ""}</td>
                  <td><Tag s={a.status} /></td>
                  <td className="num">{brl(a.valor_centavos)}</td>
                  <td>{editarCad && (
                    <div className="acoes">
                      {a.status === "ativa" && <>
                        <AcaoStatus action={statusAssinatura} id={a.id} status="suspensa" rotulo="Suspender" classe="mini sec" extra={{ cliente_id: c.id }} />
                        <AcaoStatus action={statusAssinatura} id={a.id} status="cancelada" rotulo="Cancelar" classe="mini perigo" extra={{ cliente_id: c.id }} /></>}
                      {a.status !== "ativa" && <AcaoStatus action={statusAssinatura} id={a.id} status="ativa" rotulo="Reativar" classe="mini sec" extra={{ cliente_id: c.id }} />}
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
                <button type="submit">Adicionar</button>
              </form>
            </details>
          )}
        </div>
        <div className="card">
          <h2>Faturas</h2>
          <div className="tabela"><table>
            <thead><tr><th>Competência</th><th>Descrição</th><th>Vencimento</th><th>Status</th><th>Cobrança</th><th className="num">Valor</th></tr></thead>
            <tbody>
              {fat.length === 0 && <tr><td colSpan={6} className="muted">Sem faturas.</td></tr>}
              {fat.map((f) => {
                const st = statusFatura(f.status, f.vencimento, d);
                return (
                  <tr key={f.id}>
                    <td><Link href={`/faturamento?competencia=${f.competencia}`}>{f.competencia}</Link></td>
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
      </>)}
    </>
  );
}
