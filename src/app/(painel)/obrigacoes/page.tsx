import Link from "next/link";
import { BotaoConfirmar } from "@/components/acoes";
import { exigirLogin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { naAreaOuGeral } from "@/lib/financeiro";
import {
  atrasadasAntesDe, competenciaComPrazoEm, nomeCompetencia, REGIMES_OBRIG, STATUS_TAREFA, tarefasDoMes, tipos,
  type StatusTarefa, type Tarefa,
} from "@/lib/obrigacoes";
import { pode, temEquipe } from "@/lib/usuarios";
import { dataBR, hoje, mesAtual, nomeMes, somarMeses } from "@/lib/util";
import { Aviso, Kpi, SeletorMes } from "@/components/ui";
import { excluirTarefa, gerarTarefas, salvarObrigacoesCliente, salvarTarefa, salvarTipo, statusTarefa } from "../acoes-obrigacoes";
import { AbaVencimentos } from "./vencimentos";
import { AbaGuias } from "./guias";
import { AbaGoverno } from "./governo";
import { AbaFechamento } from "./fechamento";

type SP = Promise<{ mes?: string; aba?: string; t?: string; resp?: string; ver?: string; tipo?: string; g?: string; nova?: string; caixas?: string; msg?: string }>;

const ABAS: [string, string][] = [["", "Quadro"], ["lista", "Lista"], ["fechamento", "Fechamento"], ["guias", "Guias"], ["governo", "Governo"], ["clientes", "Obrigações por cliente"], ["tipos", "Tipos e prazos"], ["vencimentos", "Vencimentos"]];
const CLASSE: Record<StatusTarefa, string> = { pendente: "warn", andamento: "info", concluida: "ok", dispensada: "" };

function Situacao({ t }: { t: Tarefa }) {
  const cls = t.atrasada ? "bad" : CLASSE[t.status];
  const rot = t.status === "concluida" && t.entrega === "entregue" ? "Entregue"
    : t.atrasada ? "Atrasada" : t.status === "andamento" && t.entrega === "pronta" ? "Pronta para transmitir"
    : t.status === "andamento" && t.guia ? "Guia gerada" : STATUS_TAREFA[t.status];
  return <span className={`tag ${cls}`}>{rot}</span>;
}

/**
 * Quadro de obrigações por cliente. Manual: você cadastra quais obrigações cada cliente tem,
 * gera as tarefas do mês com um clique e marca o andamento. Nada é transmitido ou concluído sozinho.
 */
export default async function Obrigacoes({ searchParams }: { searchParams: SP }) {
  const u = await exigirLogin("obrigacoes.ver");
  const editar = pode(u, "obrigacoes.editar");
  const sp = await searchParams;
  const mes = /^\d{4}-\d{2}$/.test(sp.mes ?? "") ? sp.mes! : mesAtual();
  const aba = sp.aba ?? "";
  const d = hoje();
  const db = getDb();

  const todas = tarefasDoMes(db, mes, d);
  const resp = temEquipe(db) ? (sp.resp ?? "") : "";
  const ver = sp.ver ?? "abertas";
  const filtradas = todas.filter((t) =>
    (!resp || (resp === "eu" ? t.responsavel_id === u.id : resp === "ninguem" ? !t.responsavel_id : String(t.responsavel_id) === resp)) &&
    (ver === "todas" || (ver === "abertas" ? t.status === "pendente" || t.status === "andamento" : ver === "atrasadas" ? t.atrasada : t.status === ver)));
  const esquecidas = atrasadasAntesDe(db, mes);
  const semana = new Date(Date.parse(d + "T00:00:00Z") + 7 * 86400000).toISOString().slice(0, 10);
  const usuarios = db.prepare(`SELECT id, nome FROM usuarios WHERE ativo = 1 ORDER BY nome`).all() as { id: number; nome: string }[];
  const equipe = temEquipe(db);
  const sel = sp.t ? todas.find((t) => String(t.id) === sp.t) : undefined;

  const qs = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams({ mes, ...(aba ? { aba } : {}), ...(resp ? { resp } : {}), ...(ver !== "abertas" ? { ver } : {}) });
    for (const [k, v] of Object.entries(extra)) v ? p.set(k, v) : p.delete(k);
    return `/obrigacoes?${p}`;
  };
  const aqui = qs({ t: sp.t });

  const concluidas = todas.filter((t) => t.status === "concluida" || t.status === "dispensada").length;

  return (
    <>
      <div className="barra">
        <div>
          <h1>Obrigações</h1>
          <p className="sub" style={{ margin: 0 }}>{aba === "vencimentos" ? "Certificados, procurações, alvarás, certidões e contratos por data." : aba === "guias" ? "Guias em PDF: a Central lê, você confere e manda." : aba === "governo" ? "Caixas postais do e-CAC, DTE e prefeitura: você confere no portal e registra aqui." : aba === "fechamento" ? `Fechamento da competência ${nomeMes(somarMeses(mes, -1))}: onde cada cliente está.` : `Obrigações com prazo em ${nomeMes(mes)}.`}</p>
        </div>
        {aba !== "vencimentos" && aba !== "governo" && <SeletorMes caminho="/obrigacoes" competencia={mes} nome="mes" rotulo="Mês do prazo" manter={{ aba, resp: resp ? String(resp) : undefined, ver: ver !== "abertas" ? ver : undefined }} />}
      </div>
      <Aviso msg={sp.msg} />

      {aba !== "vencimentos" && aba !== "guias" && aba !== "governo" && aba !== "fechamento" && <div className="grid kpis">
        <Kpi rot="Tarefas no mês" val={String(todas.length)} det={`${concluidas} feita(s) ou dispensada(s)`} />
        <Kpi rot="Em aberto" val={String(todas.length - concluidas)} det={todas.length ? `${Math.round((concluidas / todas.length) * 100)}% concluído` : "—"} />
        <Kpi rot="Atrasadas" val={String(todas.filter((t) => t.atrasada).length)} tom={todas.some((t) => t.atrasada) ? "neg" : undefined} det="prazo passou e não foi concluída" />
        <Kpi rot="Vencem em 7 dias" val={String(todas.filter((t) => !t.atrasada && (t.status === "pendente" || t.status === "andamento") && t.prazo <= semana).length)} />
        {esquecidas > 0 && <Kpi rot="Abertas de meses anteriores" val={String(esquecidas)} tom="neg" det="volte aos meses anteriores para ver" />}
      </div>}

      <div className="abas">
        {ABAS.map(([k, r]) => <Link key={k} className={aba === k ? "ativa" : ""} href={k === "vencimentos" ? "/obrigacoes?aba=vencimentos" : k ? `/obrigacoes?mes=${mes}&aba=${k}` : `/obrigacoes?mes=${mes}`}>{r}</Link>)}
      </div>

      {(aba === "" || aba === "lista") && (<>
        {editar && (
          <div className="card" style={{ marginBottom: 16 }}>
            <form action={gerarTarefas} className="linha">
              <input type="hidden" name="mes" value={mes} />
              <span className="muted" style={{ flex: 1 }}>
                Cria as tarefas com prazo em {nomeMes(mes)} para cada cliente, conforme a aba “Obrigações por cliente”. Pode clicar de novo sem duplicar;
                não altera as tarefas que já existem.
              </span>
              <button type="submit">Gerar tarefas de {nomeMes(mes)}</button>
            </form>
          </div>
        )}

        {sel && <PainelTarefa t={sel} editar={editar} equipe={equipe} usuarios={usuarios} voltar={aqui} fechar={qs({ t: undefined })} />}

        <div className="card" style={{ marginBottom: 16 }}>
          <div className="barra" style={{ marginBottom: 8 }}>
            {equipe ? <div className="abas" style={{ margin: 0 }}>
              {[["", "Todos"], ["eu", "Minhas"], ["ninguem", "Sem responsável"], ...usuarios.filter((x) => x.id !== u.id).map((x) => [String(x.id), x.nome.split(" ")[0]])].map(([k, r]) => (
                <Link key={k} className={resp === k ? "ativa" : ""} href={qs({ resp: k || undefined, t: undefined })}>{r}</Link>
              ))}
            </div> : <span />}
            <div className="abas" style={{ margin: 0 }}>
              {[["abertas", "Em aberto"], ["atrasadas", "Atrasadas"], ["concluida", "Concluídas"], ["todas", "Todas"]].map(([k, r]) => (
                <Link key={k} className={ver === k ? "ativa" : ""} href={qs({ ver: k === "abertas" ? undefined : k, t: undefined })}>{r}</Link>
              ))}
            </div>
          </div>
          {todas.length === 0
            ? <p className="muted">Nenhuma tarefa com prazo em {nomeMes(mes)}. {editar ? "Cadastre as obrigações dos clientes na aba “Obrigações por cliente” e clique em “Gerar tarefas”." : ""}</p>
            : aba === "" ? <Quadro equipe={equipe} tarefas={filtradas} link={(id) => qs({ t: String(id) })} selecionada={sel?.id} />
              : <Lista equipe={equipe} tarefas={filtradas} editar={editar} link={(id) => qs({ t: String(id) })} voltar={aqui} />}
        </div>
      </>)}

      {aba === "clientes" && <AbaClientes editar={editar} />}
      {aba === "tipos" && <AbaTipos editar={editar} mes={mes} />}
      {aba === "governo" && <AbaGoverno editar={editar} ver={sp.ver} nova={sp.nova === "1"} todasCaixas={sp.caixas === "todas"} />}
      {aba === "fechamento" && <AbaFechamento editar={editar} mes={mes} ver={sp.ver} />}
      {aba === "guias" && <AbaGuias editar={editar} mes={mes} g={sp.g} />}
      {aba === "vencimentos" && <AbaVencimentos editar={editar} tipo={sp.tipo} ver={sp.ver} />}
    </>
  );
}

/* ------------------------------------------------------------------ */

function Quadro({ tarefas, link, selecionada, equipe }: { equipe: boolean; tarefas: Tarefa[]; link: (id: number) => string; selecionada?: number }) {
  if (tarefas.length === 0) return <p className="muted">Nada com esse filtro.</p>;
  const colunas = [...new Map(tarefas.map((t) => [t.tipo_id, t.sigla])).entries()];
  const clientes = [...new Map(tarefas.map((t) => [t.cliente_id, t.cliente])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const mapa = new Map(tarefas.map((t) => [`${t.cliente_id}:${t.tipo_id}`, t]));
  return (
    <div className="tabela"><table>
      <thead><tr><th>Cliente</th>{colunas.map(([id, s]) => <th key={id}>{s}</th>)}</tr></thead>
      <tbody>
        {clientes.map(([cid, nome]) => (
          <tr key={cid}>
            <td>{nome}</td>
            {colunas.map(([tid]) => {
              const t = mapa.get(`${cid}:${tid}`);
              if (!t) return <td key={tid} className="muted">—</td>;
              return (
                <td key={tid} style={t.id === selecionada ? { background: "var(--primary-weak)" } : undefined}>
                  <Link href={link(t.id)} title={`${t.tipo} · ${nomeCompetencia(t.competencia)}`}><Situacao t={t} /></Link>
                  <div className="muted">{dataBR(t.prazo).slice(0, 5)}{equipe && t.responsavel ? ` · ${t.responsavel.split(" ")[0]}` : ""}</div>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

function Lista({ tarefas, editar, link, voltar, equipe }: { equipe: boolean; tarefas: Tarefa[]; editar: boolean; link: (id: number) => string; voltar: string }) {
  if (tarefas.length === 0) return <p className="muted">Nada com esse filtro.</p>;
  const botao = (t: Tarefa, status: StatusTarefa, rotulo: string, classe = "mini") => (
    <form action={statusTarefa}>
      <input type="hidden" name="id" value={t.id} /><input type="hidden" name="status" value={status} /><input type="hidden" name="voltar" value={voltar} />
      <button className={classe} type="submit">{rotulo}</button>
    </form>
  );
  return (
    <div className="tabela"><table>
      <thead><tr><th>Prazo</th><th>Cliente</th><th>Obrigação</th><th>Competência</th>{equipe && <th>Responsável</th>}<th>Situação</th><th></th></tr></thead>
      <tbody>
        {tarefas.map((t) => (
          <tr key={t.id}>
            <td>{dataBR(t.prazo)}</td>
            <td>{t.cliente}</td>
            <td>{t.sigla}<div className="muted">{t.tipo}</div></td>
            <td>{nomeCompetencia(t.competencia)}</td>
            {equipe && <td>{t.responsavel ?? <span className="muted">—</span>}</td>}
            <td><Situacao t={t} />{equipe && t.status === "concluida" && t.concluida_por && <div className="muted">{t.concluida_por}</div>}
              {t.observacao && <div className="muted">{t.observacao}</div>}</td>
            <td><div className="acoes">
              {editar && t.status === "pendente" && botao(t, "andamento", "Iniciar", "mini sec")}
              {editar && (t.status === "pendente" || t.status === "andamento") && botao(t, "concluida", "Concluir")}
              {editar && (t.status === "concluida" || t.status === "dispensada") && botao(t, "pendente", "Reabrir", "mini sec")}
              <Link className="btn mini sec" href={link(t.id)}>Detalhes</Link>
            </div></td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

function PainelTarefa({ t, editar, usuarios, voltar, fechar, equipe }: {
  t: Tarefa; editar: boolean; equipe: boolean; usuarios: { id: number; nome: string }[]; voltar: string; fechar: string;
}) {
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="barra" style={{ marginBottom: 8 }}>
        <div>
          <h2 style={{ marginBottom: 2 }}>{t.sigla} · {t.cliente}</h2>
          <p className="muted" style={{ margin: 0 }}>{t.tipo} · competência {nomeCompetencia(t.competencia)} · prazo {dataBR(t.prazo)} · <Situacao t={t} />
            {t.concluida_em && ` · concluída em ${dataBR(t.concluida_em)}${equipe && t.concluida_por ? ` por ${t.concluida_por}` : ""}`}</p>
          {(t.recibo || t.arquivo) && <p className="muted" style={{ margin: "4px 0 0" }}>
            {t.arquivo && <>Arquivo gerado no Cz: {t.arquivo}</>}{t.arquivo && t.recibo && " · "}
            {t.recibo && <>Recibo {t.recibo}</>}
            {t.recibo_pdf ? <> · <a href={`/obrigacoes/recibo/${t.id}`} target="_blank" rel="noopener noreferrer">abrir recibo ↗</a></> : null}
          </p>}
        </div>
        <Link className="btn sec" href={fechar}>Fechar</Link>
      </div>
      {editar ? (
        <div className="barra" style={{ alignItems: "flex-end" }}>
          <form action={salvarTarefa} className="linha" style={{ flex: 1 }}>
            <input type="hidden" name="id" value={t.id} />
            <input type="hidden" name="voltar" value={voltar} />
            <label>Situação<select name="status" defaultValue={t.status}>
              {(Object.keys(STATUS_TAREFA) as StatusTarefa[]).map((s) => <option key={s} value={s}>{STATUS_TAREFA[s]}</option>)}
            </select></label>
            {equipe ? <label>Responsável<select name="responsavel_id" defaultValue={t.responsavel_id ?? ""}>
              <option value="">Ninguém</option>{usuarios.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select></label> : <input type="hidden" name="responsavel_id" value={t.responsavel_id ?? ""} />}
            <label>Prazo<input type="date" name="prazo" defaultValue={t.prazo} /></label>
            <label style={{ flex: 1, minWidth: 220 }}>Observação<input name="observacao" defaultValue={t.observacao ?? ""} placeholder="Ex.: aguardando extrato do cliente" /></label>
            <button type="submit">Salvar</button>
          </form>
          <form action={excluirTarefa}>
            <input type="hidden" name="id" value={t.id} /><input type="hidden" name="voltar" value={voltar} />
            <BotaoConfirmar rotulo="Excluir tarefa" titulo="Excluir tarefa" confirmar="Excluir tarefa"
              texto={<>A tarefa <strong>{t.sigla} de {t.cliente}</strong> sai do quadro deste mês, com o andamento e a observação.</>} />
          </form>
        </div>
      ) : (
        <p className="muted" style={{ margin: 0 }}>{equipe ? `Responsável: ${t.responsavel ?? "ninguém"}` : ""}{equipe && t.observacao ? " · " : ""}{t.observacao ?? ""}</p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function AbaClientes({ editar }: { editar: boolean }) {
  const db = getDb();
  const ts = tipos(db, true);
  const clientes = db.prepare(`SELECT id, nome, documento, regime FROM clientes WHERE ativo = 1 AND ${naAreaOuGeral("escritorio", "sistema_origem_id")} ORDER BY nome`)
    .all() as { id: number; nome: string; documento: string | null; regime: string | null }[];
  const tem = new Set((db.prepare(`SELECT cliente_id || ':' || tipo_id AS k FROM obrigacoes_cliente`).all() as { k: string }[]).map((r) => r.k));
  return (
    <div className="card">
      <p className="muted" style={{ marginTop: 0 }}>
        Marque o regime e as obrigações de cada cliente e clique em Salvar. “Marcar as do regime” marca as obrigações comuns daquele regime
        (veja a aba Tipos e prazos); depois é só desmarcar o que não se aplica. As mudanças valem para as próximas tarefas geradas.
      </p>
      <div className="tabela"><table>
        <thead><tr><th>Cliente</th><th>Regime</th>{ts.map((t) => <th key={t.id} title={t.nome} style={{ textAlign: "center" }}>{t.sigla}</th>)}</tr></thead>
        <tbody>
          {clientes.length === 0 && <tr><td colSpan={ts.length + 2} className="muted">Nenhum cliente ativo.</td></tr>}
          {clientes.map((c) => {
            const fid = `oc${c.id}`;
            return (
              <tr key={c.id} id={`c${c.id}`}>
                <td style={{ minWidth: 190 }}>
                  {c.nome}
                  {editar && (
                    <form id={fid} action={salvarObrigacoesCliente} className="acoes" style={{ marginTop: 6 }}>
                      <input type="hidden" name="cliente_id" value={c.id} />
                      <button className="mini" type="submit" name="acao" value="salvar">Salvar</button>
                      <button className="mini sec" type="submit" name="acao" value="sugerir" title="Substitui as marcações pelas obrigações comuns do regime escolhido">Marcar as do regime</button>
                    </form>
                  )}
                </td>
                <td>
                  <select name="regime" form={fid} defaultValue={c.regime ?? ""} disabled={!editar} aria-label="Regime">
                    <option value="">—</option>{Object.entries(REGIMES_OBRIG).map(([k, r]) => <option key={k} value={k}>{r}</option>)}
                  </select>
                </td>
                {ts.map((t) => (
                  <td key={t.id} style={{ textAlign: "center" }}>
                    <input type="checkbox" name="tipo" value={t.id} form={fid} defaultChecked={tem.has(`${c.id}:${t.id}`)} disabled={!editar} aria-label={`${t.sigla} para ${c.nome}`} />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table></div>
    </div>
  );
}

function AbaTipos({ editar, mes }: { editar: boolean; mes: string }) {
  const ts = tipos(getDb());
  const linha = (t: Partial<(typeof ts)[number]>, chave: string) => {
    const fid = `tp${chave}`;
    const dis = !editar;
    const comp = t.id ? competenciaComPrazoEm(t as (typeof ts)[number], mes) : null;
    return (
      <tr key={chave}>
        <td>
          <input name="sigla" form={fid} defaultValue={t.sigla ?? ""} placeholder="Sigla" size={9} disabled={dis} required />
          {editar && (
            <form id={fid} action={salvarTipo} style={{ marginTop: 6 }}>
              {t.id && <input type="hidden" name="id" value={t.id} />}
              <button className={t.id ? "mini sec" : "mini"} type="submit">{t.id ? "Salvar" : "Adicionar"}</button>
            </form>
          )}
        </td>
        <td><input name="nome" form={fid} defaultValue={t.nome ?? ""} placeholder="Nome" size={20} disabled={dis} /></td>
        <td><select name="periodicidade" form={fid} defaultValue={t.periodicidade ?? "mensal"} disabled={dis}>
          <option value="mensal">Mensal</option><option value="trimestral">Trimestral</option><option value="anual">Anual</option>
        </select></td>
        <td><input name="dia_prazo" type="number" min={1} max={31} form={fid} defaultValue={t.dia_prazo ?? 20} style={{ width: 58 }} disabled={dis} /></td>
        <td><input name="deslocamento" type="number" min={0} max={6} form={fid} defaultValue={t.deslocamento ?? 1} style={{ width: 52 }} disabled={dis} title="Mensal/trimestral: quantos meses depois da competência" /></td>
        <td><input name="mes_prazo" type="number" min={1} max={12} form={fid} defaultValue={t.mes_prazo ?? ""} placeholder="—" style={{ width: 52 }} disabled={dis} title="Só anual: mês do prazo (do ano seguinte)" /></td>
        <td style={{ whiteSpace: "nowrap" }}>{Object.entries(REGIMES_OBRIG).map(([k, r]) => (
          <label key={k} style={{ marginRight: 6, fontSize: 13 }} title={r}>
            <input type="checkbox" name="regimes" value={k} form={fid} defaultChecked={(t.regimes ?? "").split(",").includes(k)} disabled={dis} /> {k.toUpperCase()}
          </label>
        ))}</td>
        <td>{t.id ? <label style={{ fontSize: 13 }}><input type="checkbox" name="ativo" value="1" form={fid} defaultChecked={t.ativo === 1} disabled={dis} /> ativa</label> : null}</td>
        <td className="muted">{t.id ? (comp ? nomeCompetencia(comp) : "não vence") : ""}</td>
      </tr>
    );
  };
  return (
    <div className="card">
      <p className="muted" style={{ marginTop: 0 }}>
        Os prazos que vêm prontos são uma referência comum: <strong>confira com a legislação e ajuste ao seu escritório</strong>.
        Não consideram feriados nem antecipação por dia não útil (ajuste o prazo direto na tarefa quando precisar).
        <br />Mensal e trimestral: o prazo cai no <em>dia</em> do mês, <em>N meses</em> depois da competência (trimestral conta a partir do fim do trimestre).
        Anual: o prazo cai no <em>dia/mês</em> do ano seguinte ao ano-base. Os regimes marcados são os sugeridos em “Marcar as do regime”.
      </p>
      <div className="tabela"><table>
        <thead><tr><th>Sigla</th><th>Nome</th><th>Periodicidade</th><th>Dia</th><th>Meses depois</th><th>Mês (anual)</th><th>Regimes</th><th></th><th>Vence em {nomeMes(mes)}</th></tr></thead>
        <tbody>
          {ts.map((t) => linha(t, String(t.id)))}
          {editar && linha({}, "novo")}
        </tbody>
      </table></div>
    </div>
  );
}
